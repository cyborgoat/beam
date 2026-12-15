use rusqlite::{params, Connection, Result};

use super::Database;
use crate::core::ranking::{now_ms, Ranking, RankingSettings, Usage, RETENTION};

const MAX_PATHS: usize = 1000;
const MAX_PREFERENCES: usize = 2000;

pub(super) fn migrate(connection: &Connection) -> Result<()> {
    let tx = connection.unchecked_transaction()?;
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS ranking_settings (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            learn INTEGER NOT NULL, remember INTEGER NOT NULL, key BLOB NOT NULL
         );
         INSERT OR IGNORE INTO ranking_settings VALUES (1, 1, 1, randomblob(32));
         CREATE TABLE IF NOT EXISTS search_history (
            query_key BLOB NOT NULL, path TEXT NOT NULL, weight REAL NOT NULL,
            last_open INTEGER NOT NULL, PRIMARY KEY(query_key, path)
         );
         CREATE INDEX IF NOT EXISTS history_age ON search_history(length(query_key), last_open DESC);"
    )?;
    if tx.table_exists(None, "recents")? {
        tx.execute_batch(
            "INSERT OR IGNORE INTO search_history SELECT X'', path, 1.0, last_open FROM recents;
             DROP TABLE recents;",
        )?;
    }
    tx.execute(
        "DELETE FROM search_history WHERE last_open <= ?1",
        [now_ms() - RETENTION],
    )?;
    tx.commit()
}

pub struct HistoryUpdate {
    opened: Vec<(Vec<u8>, Usage)>,
    removed: Vec<(Vec<u8>, String)>,
}

impl HistoryUpdate {
    pub fn apply(self, ranking: &mut Ranking, path: &str) {
        for (key, usage) in self.opened {
            ranking
                .history
                .entry(key)
                .or_default()
                .insert(path.to_owned(), usage);
        }
        for (key, path) in self.removed {
            if let Some(paths) = ranking.history.get_mut(&key) {
                paths.remove(&path);
                if paths.is_empty() {
                    ranking.history.remove(&key);
                }
            }
        }
    }
}

impl Database {
    pub fn ranking_settings(&self) -> Result<RankingSettings> {
        self.0
            .query_row("SELECT learn, remember FROM ranking_settings", [], |row| {
                Ok(RankingSettings {
                    learn_from_opens: row.get(0)?,
                    remember_queries: row.get(1)?,
                })
            })
    }

    pub fn ranking(&self) -> Result<Ranking> {
        let mut ranking = Ranking {
            settings: self.ranking_settings()?,
            key: self
                .0
                .query_row("SELECT key FROM ranking_settings", [], |row| row.get(0))?,
            ..Ranking::default()
        };
        let mut stmt = self
            .0
            .prepare("SELECT query_key, path, weight, last_open FROM search_history")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            ranking.history.entry(row.get(0)?).or_default().insert(
                row.get(1)?,
                Usage {
                    weight: row.get(2)?,
                    last_open: row.get(3)?,
                },
            );
        }
        Ok(ranking)
    }

    pub fn save_ranking_settings(&self, settings: RankingSettings) -> Result<()> {
        self.0.execute(
            "UPDATE ranking_settings SET learn = ?1, remember = ?2",
            params![settings.learn_from_opens, settings.remember_queries],
        )?;
        Ok(())
    }

    pub fn clear_search_history(&mut self) -> Result<[u8; 32]> {
        let tx = self.0.transaction()?;
        tx.execute("DELETE FROM search_history", [])?;
        let key = tx.query_row(
            "UPDATE ranking_settings SET key = randomblob(32) RETURNING key",
            [],
            |r| r.get(0),
        )?;
        tx.commit()?;
        Ok(key)
    }

    // The index serializes writers with its database mutex, then applies just
    // the committed changes to the snapshot. Readers never wait on SQLite.
    pub fn record_open(
        &mut self,
        ranking: &Ranking,
        path: &str,
        query: &str,
        now: i64,
    ) -> Result<HistoryUpdate> {
        let mut update = HistoryUpdate {
            opened: Vec::new(),
            removed: Vec::new(),
        };
        let global = ranking.settings.learn_from_opens.then(Vec::new);
        let specific = ranking.query_key(query).map(Vec::from);
        if global.is_none() && specific.is_none() {
            return Ok(update);
        }
        let tx = self.0.transaction()?;
        for key in global.into_iter().chain(specific) {
            let previous = ranking.history.get(&key).and_then(|paths| paths.get(path));
            let usage = previous.copied().unwrap_or_default().opened(now);
            tx.execute(
                "INSERT INTO search_history VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(query_key, path) DO UPDATE SET weight = excluded.weight, last_open = excluded.last_open",
                params![key, path, usage.weight, usage.last_open],
            )?;
            if previous.is_none() {
                let limit = if key.is_empty() {
                    MAX_PATHS
                } else {
                    MAX_PREFERENCES
                };
                let mut stmt = tx.prepare(
                    "DELETE FROM search_history WHERE rowid IN (
                        SELECT rowid FROM search_history WHERE length(query_key) = ?1
                        ORDER BY last_open DESC, rowid DESC LIMIT -1 OFFSET ?2
                     ) RETURNING query_key, path",
                )?;
                let removed = stmt.query_map(params![key.len() as i64, limit as i64], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })?;
                for row in removed {
                    update.removed.push(row?);
                }
            }
            update.opened.push((key, usage));
        }
        tx.commit()?;
        Ok(update)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migration_learning_pause_and_clear_survive_restart() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("beam.sqlite");
        let now = now_ms();
        let old = Connection::open(&path).unwrap();
        old.execute(
            "CREATE TABLE recents(path TEXT PRIMARY KEY, last_open INTEGER)",
            [],
        )
        .unwrap();
        old.execute(
            "INSERT INTO recents VALUES ('a', ?1), ('expired', ?2)",
            params![now, now - RETENTION],
        )
        .unwrap();
        drop(old);

        let mut db = Database::open(&path).unwrap();
        let mut rank = db.ranking().unwrap();
        assert_eq!(rank.history[&[][..]].len(), 1);
        assert_eq!(rank.history[&[][..]]["a"].weight, 1.0);
        let digest = rank.query_key("private search").unwrap();
        assert!(rank.query_key(" ").is_none());
        assert!(rank.query_key(&"x".repeat(257)).is_none());
        rank.settings.learn_from_opens = false;
        assert_eq!(rank.for_query("other", now).score("a", 0, false), (0, 0));
        db.record_open(&rank, "b", " Private   SEARCH ", now)
            .unwrap()
            .apply(&mut rank, "b");
        assert!(!rank.history[&[][..]].contains_key("b"));
        assert_eq!(rank.history[digest.as_slice()]["b"].weight, 1.0);
        assert!(rank.for_query("private search", now).score("b", 0, false).0 > 0);

        rank.settings = RankingSettings {
            learn_from_opens: true,
            remember_queries: false,
        };
        db.save_ranking_settings(rank.settings).unwrap();
        assert_eq!(
            rank.for_query("private search", now).score("b", 0, false),
            (0, 0)
        );
        db.record_open(&rank, "a", "private search", now).unwrap();
        drop(db);
        let mut db = Database::open(&path).unwrap();
        let saved = db.ranking().unwrap();
        assert!(!saved.settings.remember_queries);
        assert_eq!(saved.history.len(), 2);
        assert_eq!(saved.history[digest.as_slice()].len(), 1);
        assert_eq!(saved.history[&[][..]]["a"].weight, 2.0);
        db.clear_search_history().unwrap();
        drop(db);
        let cleared = Database::open(&path).unwrap().ranking().unwrap();
        assert!(cleared.history.is_empty());
        assert_ne!(cleared.key, saved.key);
        assert!(!cleared.settings.remember_queries);
    }

    #[test]
    fn newest_entries_replace_oldest_in_the_snapshot_and_database() {
        let mut db = Database(Connection::open_in_memory().unwrap());
        migrate(&db.0).unwrap();
        let now = now_ms();
        db.0.execute(
            "WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i < ?1)
             INSERT INTO search_history SELECT X'', CAST(i AS TEXT), 1, ?2+i FROM seq",
            params![MAX_PATHS as i64, now],
        )
        .unwrap();
        let mut rank = db.ranking().unwrap();
        db.record_open(&rank, "new", "q", now + 5000)
            .unwrap()
            .apply(&mut rank, "new");
        for snapshot in [rank, db.ranking().unwrap()] {
            let paths = &snapshot.history[&[][..]];
            assert_eq!(paths.len(), MAX_PATHS);
            assert!(paths.contains_key("new"));
            assert!(!paths.contains_key("1"));
            assert_eq!(snapshot.history.len(), 2);
        }
    }
}
