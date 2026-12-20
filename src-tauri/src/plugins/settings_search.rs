use super::*;

struct Destination {
    key: &'static str,
    name: &'static str,
    subtitle: &'static str,
    keywords: &'static str,
    section: PreferencesSection,
}

const PAGES: &[Destination] = &[
    Destination {
        key: "settings",
        name: "Settings",
        subtitle: "General, shortcuts, startup and help",
        keywords: "general hotkeys shortcuts startup login tutorial help terminal autostart search ranking history privacy learn from opened items remember search preferences",
        section: PreferencesSection::Hotkeys,
    },
    Destination {
        key: "appearance",
        name: "Appearance",
        subtitle: "Theme and launcher opacity",
        keywords: "appearance theme dark light opacity transparency",
        section: PreferencesSection::Appearance,
    },
    Destination {
        key: "scope",
        name: "Search Scope",
        subtitle: "Watched folders, file types and indexing",
        keywords: "search scope indexing watched folders file types filters",
        section: PreferencesSection::Indexing,
    },
    Destination {
        key: "plugins",
        name: "Plugins",
        subtitle: "Browse, install and manage Beam plugins",
        keywords: "plugins browse install catalog registry marketplace manage check for updates update all",
        section: PreferencesSection::BrowsePlugins,
    },
    Destination {
        key: "about",
        name: "About",
        subtitle: "Version, app updates and credits",
        keywords: "about version check for updates github x21labs cyborgoat credits",
        section: PreferencesSection::About,
    },
];

pub(super) fn title(id: &str) -> Option<&'static str> {
    let key = id.strip_prefix("beam.core/")?;
    PAGES.iter().find(|page| page.key == key).map(|page| page.name)
}

pub(super) fn section(id: &str) -> Option<PreferencesSection> {
    let key = id.strip_prefix("beam.core/")?;
    if let Some(plugin) = key.strip_prefix("configure/") {
        return Some(PreferencesSection::Plugin(plugin.into()));
    }
    PAGES
        .iter()
        .find(|page| page.key == key)
        .map(|page| page.section.clone())
}

pub(super) fn search(query: &str, config: &Config, rows: &mut Vec<CommandRow>) {
    let query = query.trim().to_lowercase();
    let title_query = query.strip_prefix("beam ").or_else(|| query.strip_suffix(" beam")).unwrap_or(&query);
    let mut add_page = |page: &Destination, keyword_match: bool| {
        let tier = crate::core::title::Title::new(page.name).classify(title_query);
        if keyword_match || tier.is_some_and(|tier| tier >= MatchTier::Typo) {
            let mut row = Core.row(page.key, page.name, page.subtitle, "Open");
            row.match_tier = tier.unwrap_or(MatchTier::Path);
            rows.push(row);
        }
    };
    let mut terms = Vec::new();
    let mut configure = false;
    for word in query.split_whitespace() {
        match word {
            "beam" | "open" | "for" | "at" | "check" | "mode" => (),
            "settings" | "preferences" | "options" | "configuration" | "configure" | "config" => {
                configure = true
            }
            _ => terms.push(word),
        }
    }
    // Only match a fuzzy abbreviation within one keyword (e.g. "cfg").
    let general = !query.is_empty()
        && query.split_whitespace().all(|word| {
            "beam settings preferences options configuration configure open"
                .split_whitespace()
                .any(|keyword| matches_terms(word, keyword))
        });
    if general {
        add_page(&PAGES[0], true);
        for page in &PAGES[1..] {
            add_page(page, false);
        }
        return;
    }
    if terms.is_empty() {
        return;
    }
    let specific = configure || terms.len() > 1 || terms[0].chars().count() >= 3;
    for page in PAGES {
        let keyword_match = specific && terms.iter().all(|term| {
            page.keywords.split_whitespace().any(|keyword| keyword.starts_with(term))
        });
        add_page(page, keyword_match);
    }
    // Explicit configuration queries work even for disabled plugins. Bare command names
    // stay available to apps and plugin commands in normal searches.
    if !configure && !matches!(query.as_str(), "quicklinks" | "quicklink" | "quick links") {
        return;
    }
    let builtins: [&dyn Plugin; 2] = [&calculator::Calculator, &Quicklinks];
    for plugin in builtins
        .into_iter()
        .chain(config.plugins.iter().map(|p| p as &dyn Plugin))
    {
        if terms
            .iter()
            .all(|term| matches_terms(term, plugin.name()) || matches_terms(term, plugin.id()))
        {
            let mut row = Core.row(
                &format!("configure/{}", plugin.id()),
                &format!("{} Settings", plugin.name()),
                if config.enabled(plugin) {
                    "Configure plugin"
                } else {
                    "Plugin disabled · Open settings"
                },
                "Open",
            );
            row.icon = plugin.icon().into();
            row.match_tier = crate::core::title::Title::new(&row.name)
                .classify(title_query).unwrap_or(MatchTier::Path);
            rows.push(row);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn results(query: &str, scope: SearchScope) -> Vec<String> {
        let mut rows = Vec::new();
        Core.search(query, scope, &Config::default(), &mut rows);
        rows.into_iter()
            .filter(|r| r.kind != RowKind::Web)
            .map(|r| r.id)
            .collect()
    }

    #[test]
    fn settings_shortcuts_route_to_the_requested_page() {
        for (query, key) in [
            ("settings", "settings"),
            ("beam set", "settings"),
            ("cfg", "settings"),
            ("hotkeys", "settings"),
            ("dark mode", "appearance"),
            ("search scope", "scope"),
            ("plugins", "plugins"),
            ("install plugin", "plugins"),
            ("update all", "plugins"),
            ("plugin updates", "plugins"),
            ("cyborgoat", "about"),
            ("about Beam", "about"),
            ("version", "about"),
            ("configure calculator", "configure/calculator"),
            ("quicklinks settings", "configure/quicklinks"),
        ] {
            assert_eq!(
                results(query, SearchScope::All),
                [format!("beam.core/{key}")],
                "{query}"
            );
        }
        assert!(matches!(
            section("beam.core/plugins"),
            Some(PreferencesSection::BrowsePlugins)
        ));
        assert!(
            matches!(section("beam.core/configure/quicklinks"),Some(PreferencesSection::Plugin(id)) if id=="quicklinks")
        );
        assert_eq!(results("plugins", SearchScope::Apps), ["beam.core/plugins"]);
        assert!(results("plugins", SearchScope::Files).is_empty());
        assert!(results("ray", SearchScope::All).is_empty());
        assert!(results("calculator", SearchScope::All).is_empty());

        let mut rows = Vec::new();
        Core.search("configure calculator", SearchScope::All, &Config::default(), &mut rows);
        assert_eq!(rows[0].icon, "calculator");
        rows.clear();
        Core.search("quicklinks settings", SearchScope::All, &Config::default(), &mut rows);
        assert_eq!(rows[0].icon, "link");
    }
}
