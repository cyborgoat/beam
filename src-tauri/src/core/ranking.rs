use std::{
    collections::HashMap,
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use specta::Type;

pub const DAY: i64 = 86_400_000;
pub const RETENTION: i64 = 180 * DAY;

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, Type)]
pub struct RankingSettings {
    pub learn_from_opens: bool,
    pub remember_queries: bool,
}

impl Default for RankingSettings {
    fn default() -> Self {
        Self {
            learn_from_opens: true,
            remember_queries: true,
        }
    }
}

#[derive(Clone, Copy, Default)]
pub struct Usage {
    pub weight: f64,
    pub last_open: i64,
}

impl Usage {
    fn decayed(self, now: i64) -> f64 {
        let age = now.saturating_sub(self.last_open).max(0);
        if age >= RETENTION {
            return 0.0;
        }
        self.weight * (-(age as f64) / (14 * DAY) as f64).exp2()
    }

    pub fn opened(self, now: i64) -> Self {
        Self {
            weight: self.decayed(now) + 1.0,
            last_open: now,
        }
    }
}

type Paths = HashMap<String, Usage>;

// The empty key tracks overall usage. Other buckets are specific to one query.
#[derive(Clone, Default)]
pub struct Ranking {
    pub settings: RankingSettings,
    pub key: [u8; 32],
    pub history: HashMap<Vec<u8>, Paths>,
}

impl Ranking {
    pub fn query_key(&self, query: &str) -> Option<[u8; 32]> {
        if !self.settings.remember_queries || query.len() > 256 || query.trim().is_empty() {
            return None;
        }
        let normalized = query
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_lowercase();
        // Only a fixed-size digest is combined with the installation's random key.
        Some(
            Sha256::new()
                .chain_update(self.key)
                .chain_update(Sha256::digest(normalized))
                .finalize()
                .into(),
        )
    }

    pub fn for_query(&self, query: &str, now: i64) -> Signals<'_> {
        Signals {
            general: if self.settings.learn_from_opens {
                self.history.get(&[][..])
            } else {
                None
            },
            specific: self
                .query_key(query)
                .and_then(|key| self.history.get(key.as_slice())),
            now,
        }
    }
}

pub struct Signals<'a> {
    general: Option<&'a Paths>,
    specific: Option<&'a Paths>,
    now: i64,
}

impl Signals<'_> {
    // Scale Nucleo scores to keep small differences between decaying weights.
    // Both bonuses saturate. A learned shortcut can outweigh general popularity.
    pub fn score(&self, path: &str, text: u32, empty: bool) -> (u64, i64) {
        let usage = self.general.and_then(|paths| paths.get(path));
        let recent = usage
            .filter(|u| self.now.saturating_sub(u.last_open) < RETENTION)
            .map_or(0, |u| u.last_open);
        if empty {
            return (0, recent);
        }
        let general = usage.map_or(0.0, |u| u.decayed(self.now));
        let affinity = self
            .specific
            .and_then(|paths| paths.get(path))
            .map_or(0.0, |u| u.decayed(self.now));
        let bonus = 48.0 * general / (general + 4.0) + 80.0 * affinity / (affinity + 2.0);
        (u64::from(text) * 1000 + (bonus * 1000.0) as u64, recent)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn older_habits_fade_and_expire() {
        let now = 200 * DAY;
        let old = Usage {
            weight: 8.0,
            last_open: now - 56 * DAY,
        };
        assert_eq!(old.decayed(now - 42 * DAY), 4.0);
        assert_eq!(old.opened(now).weight, 1.5);
        assert_eq!(old.decayed(now + RETENTION), 0.0);
        assert_eq!(old.decayed(0), 8.0);
        let mut ranking = Ranking::default();
        let general = ranking.history.entry(vec![]).or_default();
        general.insert("old".into(), old);
        general.insert("new".into(), Usage::default().opened(now));
        let signals = ranking.for_query("config", now);
        assert!(signals.score("new", 1, false) > signals.score("old", 1, false));
    }
}
