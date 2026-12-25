use super::*;

#[derive(Clone, Debug, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AliasGroup {
    pub alias: String,
    pub subcommands: HashMap<String, Vec<String>>,
}

impl AliasGroup {
    pub(super) fn validate_manifest(&self, commands: &[PluginCommandSpec]) -> Result<(), String> {
        if self.alias.is_empty() {
            return Err("The alias group needs a search prefix.".into());
        }
        CommandOptions::validate_alias(&self.alias)?;
        if commands.iter().any(|cmd| !cmd.alias.is_empty()) {
            return Err("Grouped plugins use subcommands instead of command aliases.".into());
        }
        if self.subcommands.is_empty()
            || self
                .subcommands
                .iter()
                .any(|(id, tokens)| tokens.is_empty() || !commands.iter().any(|cmd| &cmd.id == id))
        {
            return Err("Provide subcommands for declared command IDs.".into());
        }
        self.validate_tokens()
    }

    pub(crate) fn validate_tokens(&self) -> Result<(), String> {
        let mut used = HashSet::new();
        for token in self.subcommands.values().flatten() {
            if token.is_empty() {
                return Err("Enter a subcommand after each comma.".into());
            }
            CommandOptions::validate_alias(token)?;
            if !used.insert(token.to_ascii_lowercase()) {
                return Err(format!(
                    "Subcommand “{token}” is already assigned in this group."
                ));
            }
        }
        Ok(())
    }

    pub(crate) fn load(
        db: &rusqlite::Connection,
        plugins: &[DynamicPlugin],
    ) -> rusqlite::Result<HashMap<String, Self>> {
        let mut groups: HashMap<_, _> = plugins
            .iter()
            .filter_map(|plugin| {
                Some((plugin.id().to_owned(), plugin.manifest.alias_group.clone()?))
            })
            .collect();
        let mut stmt = db.prepare("SELECT plugin, command, aliases FROM command_subaliases")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let plugin: String = row.get(0)?;
            let command: String = row.get(1)?;
            let Some(group) = groups.get_mut(&plugin) else {
                continue;
            };
            // The empty key belongs to the plugin. Manifest command IDs cannot be empty.
            if command.is_empty() {
                group.alias = row.get(2)?;
            } else if let Some(tokens) = group.subcommands.get_mut(&command) {
                let saved: String = row.get(2)?;
                *tokens = saved.split_whitespace().map(String::from).collect();
            }
        }
        Ok(groups)
    }

    pub(super) fn shortcuts(&self, command: &str) -> Vec<String> {
        if self.alias.is_empty() {
            return Vec::new();
        }
        self.subcommands
            .get(command)
            .into_iter()
            .flatten()
            .map(|token| format!("{} {token}", self.alias))
            .collect()
    }

    fn match_query<'a>(&'a self, query: &'a str) -> Option<GroupMatch<'a>> {
        let query = query.trim();
        let prefix = query.split_whitespace().next()?;
        if !self.alias.eq_ignore_ascii_case(prefix) {
            return None;
        }
        let input = query[prefix.len()..].trim_start();
        let token = input.split_whitespace().next().unwrap_or("");
        let target = self
            .subcommands
            .iter()
            .find(|(_, tokens)| tokens.iter().any(|alias| alias.eq_ignore_ascii_case(token)))
            .map(|(id, _)| id.as_str());
        Some(GroupMatch {
            group: self,
            target,
            input,
            argument: input[token.len()..].trim_start(),
        })
    }
}

pub(super) struct GroupMatch<'a> {
    group: &'a AliasGroup,
    pub target: Option<&'a str>,
    pub argument: &'a str,
    input: &'a str,
}

impl GroupMatch<'_> {
    pub fn hint(&self, command: &str) -> Option<String> {
        let matches = match self.target {
            Some(id) => id == command,
            None => self.group.subcommands.get(command)?.iter().any(|token| {
                token
                    .get(..self.input.len())
                    .is_some_and(|start| start.eq_ignore_ascii_case(self.input))
            }),
        };
        matches.then(|| self.group.shortcuts(command).join(" · "))
    }
}

impl DynamicPlugin {
    pub(super) fn group_match<'a>(
        &self,
        config: &'a Config,
        query: &'a str,
    ) -> Option<GroupMatch<'a>> {
        config.alias_groups.get(self.id())?.match_query(query)
    }

    pub(super) fn preferred_alias(
        &self,
        config: &Config,
        cmd: &PluginCommandSpec,
    ) -> Option<String> {
        if let Some(group) = config.alias_groups.get(self.id()) {
            return Some(
                group
                    .shortcuts(&cmd.id)
                    .into_iter()
                    .next()
                    .unwrap_or_default(),
            );
        }
        Some(config.options.commands.get(&cmd.full_id)?.alias.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        core::search::SearchResponse,
        db::Database,
        plugins::{apply_change, PluginChange},
    };

    #[test]
    fn grouped_shortcuts_route_once_and_keep_user_overrides() {
        let dir = tempfile::tempdir().unwrap();
        let paths = PluginPaths {
            builtin_dir: dir.path().join("resources"),
            user_dir: dir.path().join("user"),
            data_dir: dir.path().join("data"),
        };
        let path = paths.user_dir.join("fixture");
        fs::create_dir_all(path.join("dist")).unwrap();
        fs::write(path.join("dist/index.js"), "// fixture").unwrap();
        fs::write(
            path.join("manifest.json"),
            r#"{
          "apiVersion":1,"id":"fixture","name":"Records","version":"1","entry":"dist/index.js",
          "primaryCommand":"list","alternateNames":["Record","Ledger"],
          "commands":[{"id":"list","name":"Browse records"},{"id":"add","name":"Rec Entry"}],
          "searchExample":{"commandId":"add","argument":"Sample","description":"Example"},
          "aliasGroup":{"alias":"rec","subcommands":{"add":["new"],"list":["list","show"]}}
        }"#,
        )
        .unwrap();
        let mut db = Database::open(&dir.path().join("test.sqlite")).unwrap();
        // A grouped command cannot have a second, direct route.
        let direct = CommandOptions {
            alias: "browse".into(),
            enabled: true,
        };
        direct.save(&db.0, "beam.fixture/list").unwrap();
        let registry = Registry::with_paths(&db, paths.clone()).unwrap();
        let matches = |registry: &Registry, input: &str| {
            registry
                .search(
                    input,
                    SearchScope::All,
                    SearchResponse {
                        query_id: 1,
                        items: vec![],
                    },
                )
                .commands
                .into_iter()
                .filter(|row| row.plugin == "fixture")
                .collect::<Vec<_>>()
        };
        let open = |registry: &Registry, input: &str, index: usize, id: &str, arg: Option<&str>| {
            let row = &matches(registry, input)[index];
            let result = registry
                .resolve(&Invocation {
                    registration: None,
                    id: row.id.clone(),
                    query: input.into(),
                    action: "run".into(),
                    version: row.version,
                    scope: SearchScope::All,
                    argument: None,
                })
                .unwrap();
            assert!(
                matches!(result, Effect::OpenView { command_id, argument, .. }
                if command_id == id && argument.as_deref() == arg),
                "{input}"
            );
        };
        for query in ["records", "RECORD", "Ledger"] {
            let rows = matches(&registry, query);
            assert_eq!(rows.len(), 2);
            assert_eq!(rows[0].name, "Browse records");
            assert_eq!(rows[0].group, "Records");
            assert!(rows[0].plugin_match == Some(PluginMatch::Entry));
            assert!(rows[1].plugin_match == Some(PluginMatch::Command));
            open(&registry, query, 0, "list", None);
            open(&registry, query, 1, "add", None);
        }
        for query in ["reco", "Browse records", "rec", "rec list"] {
            let rows = matches(&registry, query);
            assert!(!rows.is_empty());
            assert!(rows
                .iter()
                .all(|r| r.plugin_match == Some(PluginMatch::Command)));
        }
        open(&registry, "Browse records", 0, "list", None);
        let pins = registry.favorites(&["beam.fixture/list".into()], vec![]);
        assert_eq!(pins.commands[0].name, "Browse records");
        let rows = matches(&registry, "rec");
        assert_eq!(rows.len(), 2);
        assert!(rows.iter().all(|row| !row.exact));
        assert_eq!(rows[0].alias_hint.as_deref(), Some("rec list · rec show"));
        assert_eq!(rows[1].alias_hint.as_deref(), Some("rec new"));
        assert_eq!(matches(&registry, "rec l").len(), 1);
        assert!(matches(&registry, "rec buy milk").is_empty());
        assert!(!matches(&registry, "browse Test")
            .iter()
            .any(|row| row.exact));
        assert!(apply_change(
            &registry,
            &mut db,
            PluginChange::Command {
                id: "beam.fixture/list".into(),
                options: direct,
            }
        )
        .is_err());
        // Selecting a suggested command opens only that command without an argument.
        open(&registry, "rec l", 0, "list", None);
        open(&registry, "rec n", 0, "add", None);
        open(
            &registry,
            "REC   ShOw  Open  Items",
            0,
            "list",
            Some("Open  Items"),
        );
        open(&registry, "rec list", 0, "list", None);
        open(&registry, "rec new", 0, "add", None);
        open(
            &registry,
            "rec new list items",
            0,
            "add",
            Some("list items"),
        );
        assert!(matches(&registry, "rec listless").is_empty());
        open(&registry, "Rec Entry", 0, "add", None);
        let change = |token: &str| PluginChange::Subcommands {
            id: "fixture".into(),
            command: "list".into(),
            aliases: vec![token.into()],
        };
        let prefix = |alias: &str| PluginChange::GroupAlias {
            id: "fixture".into(),
            alias: alias.into(),
        };
        for bad in ["9bad", "two words", "a!"] {
            assert!(apply_change(&registry, &mut db, prefix(bad)).is_err());
        }
        apply_change(&registry, &mut db, change("find")).unwrap();
        for bad in ["NEW", "find!", "two words", ""] {
            assert!(apply_change(&registry, &mut db, change(bad)).is_err());
        }
        let updated = apply_change(&registry, &mut db, prefix("log")).unwrap();
        let info = updated.modules.iter().find(|m| m.id == "fixture").unwrap();
        assert_eq!(
            info.search_example.as_ref().unwrap().input,
            "log new Sample"
        );
        assert!(info.commands.iter().all(|cmd| cmd.options.alias.is_empty()));
        let registry = Registry::with_paths(&db, paths).unwrap();
        open(&registry, "log find Test", 0, "list", Some("Test"));
        assert!(matches(&registry, "log list").is_empty());
        apply_change(&registry, &mut db, prefix("")).unwrap();
        assert!(!matches(&registry, "log find").iter().any(|row| row.exact));
        assert!(matches(&registry, "log")
            .iter()
            .all(|row| row.alias_hint.is_none()));
        apply_change(&registry, &mut db, prefix("log")).unwrap();
        open(&registry, "log find", 0, "list", None);
        apply_change(
            &registry,
            &mut db,
            PluginChange::Reset {
                id: "fixture".into(),
            },
        )
        .unwrap();
        open(&registry, "rec show", 0, "list", None);

        // A manual installation cannot take an active prefix, even if it sorts first.
        let contender = path.with_file_name("another");
        fs::create_dir_all(contender.join("dist")).unwrap();
        fs::write(contender.join("dist/index.js"), "// fixture").unwrap();
        let manifest = fs::read_to_string(path.join("manifest.json")).unwrap();
        fs::write(
            contender.join("manifest.json"),
            manifest
                .replace("fixture", "another")
                .replace("Records", "Other"),
        )
        .unwrap();
        let settings = registry.reload_plugins(&db).unwrap();
        assert!(
            !settings
                .modules
                .iter()
                .find(|m| m.id == "another")
                .unwrap()
                .enabled
        );
        let enable = || PluginChange::Toggle {
            id: "another".into(),
            enabled: true,
        };
        let issue = apply_change(&registry, &mut db, enable()).err().unwrap();
        assert!(issue.contains("Records") && issue.contains("Other"));
        apply_change(
            &registry,
            &mut db,
            PluginChange::GroupAlias {
                id: "another".into(),
                alias: "records".into(),
            },
        )
        .unwrap();
        apply_change(&registry, &mut db, enable()).unwrap();
        open(&registry, "rec show", 0, "list", None);
    }
}
