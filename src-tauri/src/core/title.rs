//! Shared classification for application and command titles. Numbers, punctuation
//! and non-Latin letters are literal, including in queries like "C++".
use super::search::MatchTier;

#[derive(Clone, Debug, Default)]
pub struct Title {
    pub lower: String,
    initials: Box<str>,
}

impl Title {
    pub(super) fn plain(name: &str) -> Self {
        Self {
            lower: name.to_lowercase(),
            ..Self::default()
        }
    }

    pub fn new(name: &str) -> Self {
        let mut initials = String::new();
        let mut previous = ' ';
        for c in name.chars() {
            if c.is_alphanumeric()
                && (!previous.is_alphanumeric() || (previous.is_lowercase() && c.is_uppercase()))
            {
                initials.extend(c.to_lowercase());
            }
            previous = c;
        }
        Self {
            lower: name.to_lowercase(),
            initials: initials.into_boxed_str(),
        }
    }

    // The caller supplies a lowercase query. A loose subsequence can still
    // match through Nucleo or plugin metadata, but gets no title priority.
    pub fn classify(&self, term: &str) -> Option<MatchTier> {
        let name = self.lower.as_str();
        if term.is_empty() {
            return None;
        }
        if name == term {
            return Some(MatchTier::Exact);
        }
        let mut tier = None;
        for (start, _) in name.match_indices(term) {
            let boundary = !name[..start].ends_with(char::is_alphanumeric);
            let after = &name[start + term.len()..];
            let hit = if boundary && !after.starts_with(char::is_alphanumeric) {
                MatchTier::Word
            } else if start == 0 {
                MatchTier::Prefix
            } else if boundary && term.chars().nth(1).is_some() {
                MatchTier::WordPrefix
            } else {
                MatchTier::Substring
            };
            tier = tier.max(Some(hit));
        }
        if tier.is_some() {
            return tier;
        }
        let len = term.chars().count();
        if len >= 2 && self.initials.as_ref() == term {
            return Some(MatchTier::Abbreviation);
        }
        if len >= 4
            && (one_edit_apart(term, name)
                || name
                    .split(|c: char| !c.is_alphanumeric())
                    .any(|word| one_edit_apart(term, word)))
        {
            return Some(MatchTier::Typo);
        }
        // Compact abbreviations start at a word boundary and skip at most
        // two characters per letter, e.g. "msg" for Messages.
        if len >= 3 && term.chars().all(char::is_alphanumeric) {
            for word in name.split(|c: char| !c.is_alphanumeric()) {
                let mut letters = word.chars();
                let mut query = term.chars();
                if letters.next() == query.next()
                    && query.all(|c| letters.by_ref().take(3).any(|a| a == c))
                {
                    return Some(MatchTier::Abbreviation);
                }
            }
        }
        tier
    }
}

// At the first differing character only one edit is left, so the rest must match.
pub(super) fn one_edit_apart(query: &str, name: &str) -> bool {
    let mut query = query.chars();
    let mut name = name.chars();
    loop {
        let query_tail = query.as_str();
        let name_tail = name.as_str();
        match (query.next(), name.next()) {
            (Some(a), Some(b)) if a == b => continue,
            (Some(a), Some(b)) => {
                return query.as_str() == name.as_str()
                    || query.as_str() == name_tail
                    || query_tail == name.as_str()
                    || (query.next() == Some(b)
                        && name.next() == Some(a)
                        && query.as_str() == name.as_str());
            }
            (None, None) => return false,
            _ => return query.as_str().is_empty() && name.as_str().is_empty(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles_recognize_words_initials_compact_abbreviations_and_typos() {
        for (name, query, expected) in [
            ("System Settings", "settings", MatchTier::Word),
            ("Audio-Studio Pro", "stud", MatchTier::WordPrefix),
            ("Visual Studio Code", "vsc", MatchTier::Abbreviation),
            ("ColourPicker", "cp", MatchTier::Abbreviation),
            ("Messages", "msg", MatchTier::Abbreviation),
            ("Slack", "slk", MatchTier::Abbreviation),
            ("Google Chrome", "chrome", MatchTier::Word),
            ("Google Chrome", "chorme", MatchTier::Typo),
            ("Éditeur de texte", "de texte", MatchTier::Word),
            ("A C++ Editor", "c++", MatchTier::Word),
            ("Toolkits", "kit", MatchTier::Substring),
        ] {
            assert_eq!(Title::new(name).classify(query), Some(expected), "{query}");
        }
        assert_eq!(Title::new("Calculator").classify("calzz"), None);
        assert_eq!(Title::new("A Cat Editor").classify("c.t"), None);
    }
}
