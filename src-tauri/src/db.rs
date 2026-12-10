use std::{
    collections::HashMap,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

use rusqlite::{params, Connection, OptionalExtension, Result, Transaction};

use crate::core::search::{ItemKind, ItemRecord};

pub struct Database(Connection);

impl Database {
    pub fn open(path: &Path) -> Result<Self> {
        let connection = Connection::open(path)?;
        connection.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             CREATE TABLE IF NOT EXISTS roots (path TEXT PRIMARY KEY NOT NULL);
             CREATE TABLE IF NOT EXISTS entries (
                path TEXT PRIMARY KEY NOT NULL,
                name TEXT NOT NULL,
                kind TEXT NOT NULL CHECK (kind IN ('app', 'file', 'folder'))
             );
             CREATE TABLE IF NOT EXISTS recents (
                path TEXT PRIMARY KEY NOT NULL,
                last_open INTEGER NOT NULL
             );",
        )?;
        Ok(Self(connection))
    }

    pub fn roots(&self) -> Result<Vec<String>> {
        let mut statement = self.0.prepare("SELECT path FROM roots ORDER BY path")?;
        let paths = statement.query_map([], |row| row.get(0))?.collect();
        paths
    }

    pub fn add_root(&self, path: &str) -> Result<()> {
        self.0
            .execute("INSERT OR IGNORE INTO roots VALUES (?1)", [path])?;
        Ok(())
    }

    pub fn remove_root(&self, path: &str) -> Result<()> {
        self.0
            .execute("DELETE FROM roots WHERE path = ?1", [path])?;
        Ok(())
    }

    pub fn items(&self) -> Result<Vec<ItemRecord>> {
        let mut statement = self.0.prepare("SELECT path, name, kind FROM entries")?;
        let items = statement.query_map([], read_item)?.collect();
        items
    }

    pub fn item(&self, path: &str) -> Result<Option<ItemRecord>> {
        self.0
            .query_row(
                "SELECT path, name, kind FROM entries WHERE path = ?1",
                [path],
                read_item,
            )
            .optional()
    }

    pub fn replace_items(&mut self, items: &[ItemRecord]) -> Result<()> {
        let transaction = self.0.transaction()?;
        transaction.execute("DELETE FROM entries", [])?;
        write_items(&transaction, items)?;
        transaction.commit()
    }

    pub fn apply_changes(&mut self, removed: &[&str], upserted: &[ItemRecord]) -> Result<()> {
        let transaction = self.0.transaction()?;
        {
            let mut delete = transaction.prepare("DELETE FROM entries WHERE path = ?1")?;
            for path in removed {
                delete.execute([path])?;
            }
        }
        write_items(&transaction, upserted)?;
        transaction.commit()
    }

    pub fn recents(&self) -> Result<HashMap<String, i64>> {
        let mut statement = self.0.prepare("SELECT path, last_open FROM recents")?;
        let recents = statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect();
        recents
    }

    pub fn record_open(&mut self, path: &str) -> Result<HashMap<String, i64>> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64;
        let transaction = self.0.transaction()?;
        transaction.execute(
            "INSERT INTO recents VALUES (?1, ?2)
             ON CONFLICT(path) DO UPDATE SET last_open = excluded.last_open",
            params![path, now],
        )?;
        transaction.execute(
            "DELETE FROM recents WHERE path IN (
                 SELECT path FROM recents ORDER BY last_open DESC, path LIMIT -1 OFFSET 100
             )",
            [],
        )?;
        transaction.commit()?;
        self.recents()
    }
}

fn write_items(transaction: &Transaction<'_>, items: &[ItemRecord]) -> Result<()> {
    let mut insert = transaction.prepare(
        "INSERT INTO entries VALUES (?1, ?2, ?3)
         ON CONFLICT(path) DO UPDATE SET name = excluded.name, kind = excluded.kind",
    )?;
    for item in items {
        insert.execute(params![item.path, item.name, item.kind.as_str()])?;
    }
    Ok(())
}

fn read_item(row: &rusqlite::Row<'_>) -> Result<ItemRecord> {
    let kind = match row.get::<_, String>(2)?.as_str() {
        "app" => ItemKind::App,
        "folder" => ItemKind::Folder,
        _ => ItemKind::File,
    };
    Ok(ItemRecord {
        path: row.get(0)?,
        name: row.get(1)?,
        kind,
    })
}
