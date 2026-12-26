// Beam is single-instance. Native callbacks can read the active locale without
// taking the preferences mutex (a menu callback may run on the UI thread).
use serde::{Deserialize, Serialize};
use specta::Type;
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        LazyLock,
    },
};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, Type, PartialEq, Eq)]
pub enum Language {
    #[serde(rename = "system")]
    System,
    #[serde(rename = "en")]
    English,
    #[serde(rename = "zh-CN")]
    Chinese,
}

impl Language {
    pub fn parse(value: &str) -> Self {
        match value {
            "zh-CN" => Self::Chinese,
            "en" => Self::English,
            _ => Self::System,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::System => "system",
            Self::English => "en",
            Self::Chinese => "zh-CN",
        }
    }

    fn resolve(self, system: Option<&str>) -> &'static str {
        match self {
            Self::Chinese => "zh-CN",
            Self::System
                if system
                    .and_then(|s| s.split(['-', '_']).next())
                    .is_some_and(|lang| lang.eq_ignore_ascii_case("zh")) =>
            {
                "zh-CN"
            }
            _ => "en",
        }
    }

    pub fn apply(self) -> &'static str {
        let locale = self.resolve(sys_locale::get_locale().as_deref());
        CHINESE.store(locale == "zh-CN", Ordering::Relaxed);
        locale
    }
}

static CHINESE: AtomicBool = AtomicBool::new(false);
static MESSAGES: LazyLock<HashMap<&'static str, &'static str>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../src/i18n/native.json")).expect("native translations")
});

pub fn chinese() -> bool {
    CHINESE.load(Ordering::Relaxed)
}
pub fn tr(text: &str) -> &str {
    if chinese() {
        MESSAGES.get(text).copied().unwrap_or(text)
    } else {
        text
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn system_language_falls_back_to_english_and_allows_overrides() {
        assert_eq!(Language::System.resolve(Some("zh-Hans-CN")), "zh-CN");
        assert_eq!(Language::System.resolve(Some("zh_CN")), "zh-CN");
        assert_eq!(Language::System.resolve(Some("fr-FR")), "en");
        assert_eq!(Language::System.resolve(None), "en");
        assert_eq!(Language::English.resolve(Some("zh-CN")), "en");
        assert_eq!(Language::Chinese.resolve(Some("en-US")), "zh-CN");
        for language in [Language::System, Language::English, Language::Chinese] {
            assert_eq!(Language::parse(language.as_str()), language);
        }
        assert_eq!(MESSAGES.get("Settings…"), Some(&"设置…"));
    }
}
