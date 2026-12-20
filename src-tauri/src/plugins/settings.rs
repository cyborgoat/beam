use super::*;
use rusqlite::{params, Connection};
use std::collections::HashMap;

#[derive(Serialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Control {
    Toggle,
    Select { options: Vec<String> },
    Number { min: u8, max: u8 },
    Text,
    Endpoint,
    Proxy,
    Profiles {
        options: Vec<profiles::ProfileSummary>,
        id: String,
        api_key_label: String,
        summary_preference: String,
        endpoint_suffix: String,
    },
}
#[derive(Serialize, Type)]
pub struct Field {
    pub group: String,
    pub key: String,
    pub label: String,
    pub control: Control,
    pub value: String,
}
impl Field {
    pub fn new(group: &str, key: &str, label: &str, control: Control, default: &str) -> Self {
        Self {
            group: group.into(),
            key: key.into(),
            label: label.into(),
            control,
            value: default.into(),
        }
    }
    pub fn toggle(group: &str, key: &str, label: &str, default: bool) -> Self {
        Self::new(group, key, label, Control::Toggle, &default.to_string())
    }
    pub fn select(group: &str, key: &str, label: &str, options: &[&str]) -> Self {
        Self::new(
            group,
            key,
            label,
            Control::Select {
                options: options.iter().map(|s| s.to_string()).collect(),
            },
            options[0],
        )
    }
    fn validate(&self, value: &str) -> Result<(), String> {
        let valid = match &self.control {
            Control::Toggle => matches!(value, "true" | "false"),
            Control::Select { options } => options.iter().any(|s| s == value),
            Control::Number { min, max } => value
                .parse::<u8>()
                .is_ok_and(|n| (*min..=*max).contains(&n)),
            Control::Endpoint => return dynamic::configured_url(value).map(|_| ()),
            Control::Proxy => return dynamic::proxy_url(value).map(|_| ()),
            Control::Profiles { .. } => false,
            Control::Text => !value.is_empty() && value.len() <= 64,
        };
        valid
            .then_some(())
            .ok_or_else(|| format!("Invalid value for {}", self.label))
    }
}

#[derive(Clone, Serialize, Deserialize, Type)]
pub struct CommandOptions {
    pub alias: String,
    pub enabled: bool,
}
impl Default for CommandOptions {
    fn default() -> Self {
        Self {
            alias: String::new(),
            enabled: true,
        }
    }
}
impl CommandOptions {
    pub fn argument<'a>(&self, query: &'a str) -> Option<&'a str> {
        let token = query.split_whitespace().next()?;
        (!self.alias.is_empty() && self.alias.eq_ignore_ascii_case(token))
            .then(|| query[token.len()..].trim())
    }
    // Favorites reopen by title, which can itself start with the command alias.
    pub fn named_argument<'a>(&self, query: &'a str, title: &str) -> Option<&'a str> {
        self.argument(query)
            .filter(|arg| arg.is_empty() || !query.eq_ignore_ascii_case(title))
    }

    pub fn validate_alias(alias: &str) -> Result<(), String> {
        if !alias.is_empty()
            && (alias.len() > 32
                || !alias.starts_with(|c: char| c.is_ascii_alphabetic())
                || !alias
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b)))
        {
            return Err("Start the alias with a letter and use up to 32 letters, digits, underscores or hyphens.".into());
        }
        Ok(())
    }
    pub fn save(&self, db: &Connection, id: &str) -> Result<(), String> {
        let alias = self.alias.trim().to_ascii_lowercase();
        Self::validate_alias(&alias)?;
        db.execute(
            "INSERT OR REPLACE INTO command_preferences(id,alias,enabled) VALUES(?1,?2,?3)",
            params![id, alias, self.enabled],
        )
        .map_err(crate::error_message)?;
        Ok(())
    }
}

#[derive(Serialize, Type)]
pub struct CommandSetting {
    pub id: String,
    pub name: String,
    pub options: CommandOptions,
}

#[derive(Default)]
pub struct Options {
    pub(super) values: HashMap<String, HashMap<String, String>>,
    pub(super) profiles: HashMap<String, Vec<profiles::Profile>>,
    pub commands: HashMap<String, CommandOptions>,
}
impl Options {
    pub fn load<'a>(
        db: &Connection,
        modules: impl IntoIterator<Item = &'a dyn Plugin>,
        groups: &HashMap<String, dynamic::AliasGroup>,
    ) -> rusqlite::Result<Self> {
        let mut options = Self::default();
        for module in modules {
            let mut fields = HashMap::new();
            for field in module.fields() {
                if matches!(field.control, Control::Endpoint) {
                    let profiles = if field.value.is_empty() {
                        Vec::new()
                    } else {
                        vec![profiles::Profile::default()]
                    };
                    options.profiles.insert(module.id().into(), profiles);
                }
                fields.insert(field.key, field.value);
            }
            options.values.insert(module.id().into(), fields);
            if groups.contains_key(module.id()) {
                continue;
            }
            for command in module.commands() {
                options.commands.insert(command.id, command.options);
            }
        }
        options.read_fields(db)?;
        let mut stmt = db.prepare("SELECT id,alias,enabled FROM command_preferences")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let id: String = row.get(0)?;
            let alias = row.get(1)?;
            // Declared commands inherit availability from their plugin.
            // Saved Quicklinks keep their own enabled preference.
            if let Some(command) = options.commands.get_mut(&id) {
                command.alias = alias;
                continue;
            }
            if !id.starts_with("beam.quicklinks/") {
                continue;
            }
            options.commands.insert(
                id,
                CommandOptions {
                    alias,
                    enabled: row.get(2)?,
                },
            );
        }
        Ok(options)
    }
    pub fn get(&self, module: &str, key: &str) -> &str {
        self.values
            .get(module)
            .and_then(|fields| fields.get(key))
            .map(String::as_str)
            .unwrap_or("")
    }
    pub fn values_for(&self, module: &str) -> Option<&HashMap<String, String>> {
        self.values.get(module)
    }
}
impl ModuleInfo {
    // Reserve a module's aliases together so a rejected plugin never claims a partial set.
    fn claim_aliases(
        &self,
        links: &[Quicklink],
        used: &mut HashMap<String, String>,
    ) -> Result<(), String> {
        if !self.enabled {
            return Ok(());
        }
        let mut claims = HashMap::new();
        let mut claim = |alias: &str, owner: String| -> Result<(), String> {
            if alias.is_empty() {
                return Ok(());
            }
            let key = alias.to_ascii_lowercase();
            if let Some(other) = used.get(&key).or_else(|| claims.get(&key)) {
                return Err(format!("Alias “{alias}” conflicts between “{other}” and “{owner}”. Edit one of these aliases to continue."));
            }
            claims.insert(key, owner);
            Ok(())
        };
        if let Some(group) = &self.alias_group {
            group.validate_tokens()?;
            claim(&group.alias, self.name.clone())?;
        } else {
            for cmd in self.commands.iter().filter(|c| c.options.enabled) {
                claim(&cmd.options.alias, format!("{} / {}", self.name, cmd.name))?;
            }
        }
        if self.id == "quicklinks" {
            for link in links.iter().filter(|l| l.options.enabled) {
                claim(&link.options.alias, format!("Quicklinks / {}", link.name))?;
            }
        }
        used.extend(claims);
        Ok(())
    }
}

impl PluginSettings {
    pub(super) fn alias_owners(&self) -> Result<HashMap<String, String>, String> {
        let mut owners = HashMap::new();
        for module in &self.modules {
            module.claim_aliases(&self.links, &mut owners)?;
        }
        Ok(owners)
    }
}

impl Registry {
    // Manual disk changes bypass the install transaction. Keep existing owners first
    // and leave conflicting plugins installed, disabled and editable across restarts.
    pub(super) fn check_discovery(
        &self,
        db: &Connection,
        next: &mut Config,
        previous: &[DynamicPlugin],
    ) -> rusqlite::Result<()> {
        let mut settings = self.settings(next);
        settings.modules.sort_by_key(|m| {
            m.source != PluginSource::Builtin
                && !previous.iter().any(|p| {
                    p.id() == m.id && p.source == m.source && p.fingerprint == m.plugin_revision
                })
        });
        let mut owners = HashMap::new();
        for module in settings.modules {
            if let Err(message) = module.claim_aliases(&settings.links, &mut owners) {
                eprintln!("Disabling {}: {message}", module.id);
                db.execute(
                    "INSERT OR IGNORE INTO disabled_plugins VALUES (?1)",
                    [&module.id],
                )?;
                next.disabled.push(module.id);
            }
        }
        Ok(())
    }
}

pub fn set_field(
    db: &Connection,
    module: &dyn Plugin,
    profile: Option<&profiles::Profile>,
    key: &str,
    value: &str,
) -> Result<(), String> {
    let field = module
        .fields()
        .into_iter()
        .find(|f| f.key == key)
        .ok_or("Unknown setting")?;
    field.validate(value)?;
    module.validate(key, value)?;
    db.execute(
        "INSERT OR REPLACE INTO plugin_preferences(module,key,value) VALUES(?1,?2,?3)",
        params![
            module.id(),
            profile.map(|p| p.prefix()).unwrap_or_default() + key,
            value
        ],
    )
    .map_err(crate::error_message)?;
    Ok(())
}
