use super::{CommandRow, PluginMatch, RowKind, SearchCandidates};
use crate::core::search::{FileCategory, MatchTier, SearchItem};
use serde::Serialize;
use specta::Type;
use std::collections::HashMap;

#[derive(Serialize, Type)]
pub struct LauncherResponse {
    query_id: u32,
    rows: Vec<LauncherRow>,
    web: Option<CommandRow>,
}

#[derive(Serialize, Type)]
struct LauncherRow {
    heading: Option<&'static str>,
    item: LauncherItem,
}

#[derive(Serialize, Type)]
#[serde(untagged)]
enum LauncherItem {
    Command(CommandRow),
    Indexed(SearchItem),
}

impl LauncherResponse {
    pub fn empty(query_id: u32) -> Self {
        Self {
            query_id,
            rows: Vec::new(),
            web: None,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Group {
    Plugins,
    Applications,
    Commands,
    Folders,
    Files,
}

impl Group {
    fn label(self) -> &'static str {
        match self {
            Self::Plugins => "Plugins",
            Self::Applications => "Applications",
            Self::Commands => "Commands",
            Self::Folders => "Folders",
            Self::Files => "Files",
        }
    }
}

impl LauncherItem {
    fn id(&self) -> &str {
        match self {
            Self::Command(row) => &row.id,
            Self::Indexed(item) => &item.path,
        }
    }

    fn rank(&self) -> (bool, Group) {
        let (tier, group) = match self {
            Self::Command(row) if row.plugin_match == Some(PluginMatch::Entry) => {
                (MatchTier::Exact, Group::Plugins)
            }
            Self::Command(row) => (row.match_tier, Group::Commands),
            Self::Indexed(item) => (
                item.match_tier,
                match item.category {
                    FileCategory::App => Group::Applications,
                    FileCategory::Folder => Group::Folders,
                    _ => Group::Files,
                },
            ),
        };
        (tier < MatchTier::Typo, group)
    }
}

impl SearchCandidates {
    pub fn ranked(self) -> LauncherResponse {
        let mut result = LauncherResponse::empty(self.indexed.query_id);
        let mut regular = Vec::with_capacity(self.indexed.items.len() + self.commands.len());
        for command in self.commands {
            if command.kind == RowKind::Web {
                result.web = Some(command);
            } else if command.exact
                || command.alias_hint.is_some()
                || command.kind == RowKind::Instant
            {
                result.rows.push(LauncherRow {
                    heading: None,
                    item: LauncherItem::Command(command),
                });
            } else {
                regular.push(LauncherItem::Command(command));
            }
        }
        regular.extend(self.indexed.items.into_iter().map(LauncherItem::Indexed));
        // Stable sorting preserves learned order and title scores within each section.
        regular.sort_by_key(LauncherItem::rank);
        let mut previous = None;
        if let Some(first) = result.rows.first_mut() {
            // Combine priority and ordinary commands when no Best Match separates them.
            let merge = regular.first().map(LauncherItem::rank) == Some((true, Group::Commands));
            first.heading = Some(if merge { "Commands" } else { "Top Results" });
            if merge {
                previous = Some(Group::Commands);
            }
        }
        for (index, item) in regular.into_iter().enumerate() {
            let (weak, group) = item.rank();
            let heading = if index == 0 && !weak {
                Some("Best Match")
            } else {
                (previous.replace(group) != Some(group)).then(|| group.label())
            };
            result.rows.push(LauncherRow { heading, item });
        }
        result
    }

    pub fn in_pin_order(self, ids: &[String]) -> LauncherResponse {
        let mut items: HashMap<_, _> = self
            .commands
            .into_iter()
            .map(LauncherItem::Command)
            .chain(self.indexed.items.into_iter().map(LauncherItem::Indexed))
            .map(|item| (item.id().to_owned(), item))
            .collect();
        let rows = ids
            .iter()
            .filter_map(|id| items.remove(id))
            .enumerate()
            .map(|(index, item)| LauncherRow {
                heading: (index == 0).then_some("Favorites"),
                item,
            })
            .collect();
        LauncherResponse {
            query_id: 0,
            rows,
            web: None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::{Core, Plugin};
    use super::*;
    use crate::core::search::SearchResponse;

    fn indexed(path: &str, category: FileCategory, match_tier: MatchTier) -> SearchItem {
        SearchItem {
            path: path.into(),
            name: path.into(),
            category,
            previewable: false,
            match_tier,
        }
    }

    fn candidates(commands: Vec<CommandRow>, items: Vec<SearchItem>) -> SearchCandidates {
        SearchCandidates {
            commands,
            indexed: SearchResponse {
                query_id: 17,
                items,
            },
        }
    }

    fn rows(result: &LauncherResponse) -> Vec<(&str, Option<&str>)> {
        result
            .rows
            .iter()
            .map(|r| (r.item.id(), r.heading))
            .collect()
    }

    #[test]
    fn strong_apps_lead_and_native_order_survives_within_sections() {
        use FileCategory::*;
        use MatchTier::*;
        let mut cmd = Core.row("cmd", "", "", "");
        cmd.match_tier = Exact;
        let result = candidates(
            vec![cmd, Core.row("loose", "", "", "")],
            vec![
                indexed("file", Document, Exact),
                indexed("loose app", App, Substring),
                indexed("folder", Folder, Word),
                indexed("learned", App, Typo),
                indexed("second", App, Prefix),
                indexed("third", App, WordPrefix),
            ],
        )
        .ranked();
        assert_eq!(result.query_id, 17);
        assert_eq!(
            rows(&result),
            [
                ("learned", Some("Best Match")),
                ("second", Some("Applications")),
                ("third", None),
                ("beam.core/cmd", Some("Commands")),
                ("folder", Some("Folders")),
                ("file", Some("Files")),
                ("loose app", Some("Applications")),
                ("beam.core/loose", Some("Commands")),
            ]
        );
    }

    #[test]
    fn plugin_entry_beats_a_same_named_app_but_explicit_shortcuts_still_lead() {
        let mut entry = Core.row("list", "Browse records", "", "");
        entry.plugin_match = Some(PluginMatch::Entry);
        let mut alias = Core.row("shortcut", "", "", "");
        alias.exact = true;
        let result = candidates(
            vec![alias, entry, Core.row("add", "New record", "", "")],
            vec![indexed("Records", FileCategory::App, MatchTier::Exact)],
        )
        .ranked();
        assert_eq!(
            rows(&result),
            [
                ("beam.core/shortcut", Some("Top Results")),
                ("beam.core/list", Some("Best Match")),
                ("Records", Some("Applications")),
                ("beam.core/add", Some("Commands")),
            ]
        );
    }

    #[test]
    fn explicit_commands_precede_best_match_and_web_stays_separate() {
        let mut alias = Core.row("alias", "", "", "");
        alias.exact = true;
        let mut suggestion = Core.row("suggestion", "", "", "");
        suggestion.alias_hint = Some("rec show".into());
        let mut instant = Core.row("instant", "", "", "");
        instant.kind = RowKind::Instant;
        let mut web = Core.row("web", "", "", "");
        web.kind = RowKind::Web;
        let result = candidates(
            vec![web, alias, suggestion, instant],
            vec![indexed("app", FileCategory::App, MatchTier::Exact)],
        )
        .ranked();
        assert_eq!(
            rows(&result),
            [
                ("beam.core/alias", Some("Top Results")),
                ("beam.core/suggestion", None),
                ("beam.core/instant", None),
                ("app", Some("Best Match")),
            ]
        );
        assert_eq!(result.web.unwrap().id, "beam.core/web");
    }

    #[test]
    fn adjacent_commands_share_one_heading_and_pins_keep_their_own_order() {
        let mut alias = Core.row("alias", "", "", "");
        alias.exact = true;
        let result = candidates(vec![alias, Core.row("weak", "", "", "")], vec![]).ranked();
        assert_eq!(
            rows(&result),
            [
                ("beam.core/alias", Some("Commands")),
                ("beam.core/weak", None)
            ]
        );
        let pins = candidates(
            vec![Core.row("cmd", "", "", "")],
            vec![indexed("file", FileCategory::Text, MatchTier::Path)],
        )
        .in_pin_order(&["missing".into(), "file".into(), "beam.core/cmd".into()]);
        assert_eq!(
            rows(&pins),
            [("file", Some("Favorites")), ("beam.core/cmd", None)]
        );
    }
}
