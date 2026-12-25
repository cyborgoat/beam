use super::{Database, PluginFileRecord};
use rusqlite::{params, OptionalExtension, Result, Transaction};
use std::time::{SystemTime, UNIX_EPOCH};

impl Database {
    pub fn plugin_kv_get(&self, plugin_id: &str, key: &str) -> Result<Option<String>> {
        self.0
            .query_row(
                "SELECT value FROM plugin_kv WHERE plugin_id = ?1 AND key = ?2",
                params![plugin_id, key],
                |row| row.get(0),
            )
            .optional()
    }

    pub fn plugin_kv_set(&self, plugin_id: &str, key: &str, value: &str) -> Result<()> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64;
        self.0.execute(
            "INSERT INTO plugin_kv (plugin_id, key, value, updated_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(plugin_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![plugin_id, key, value, now],
        )?;
        Ok(())
    }

    pub fn plugin_kv_remove(&self, plugin_id: &str, key: &str) -> Result<()> {
        self.0.execute(
            "DELETE FROM plugin_kv WHERE plugin_id = ?1 AND key = ?2",
            params![plugin_id, key],
        )?;
        Ok(())
    }

    pub fn plugin_kv_list(&self, plugin_id: &str) -> Result<Vec<String>> {
        let mut statement = self
            .0
            .prepare("SELECT key FROM plugin_kv WHERE plugin_id = ?1 ORDER BY key")?;
        let keys = statement
            .query_map([plugin_id], |row| row.get(0))?
            .collect();
        keys
    }

    pub fn plugin_file_insert(&self, record: &PluginFileRecord) -> Result<()> {
        self.0.execute(
            "INSERT INTO plugin_files (id, plugin_id, name, rel_path, size_bytes, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                record.id,
                record.plugin_id,
                record.name,
                record.rel_path,
                record.size_bytes,
                record.created_at,
            ],
        )?;
        Ok(())
    }

    pub fn plugin_file_get(
        &self,
        plugin_id: &str,
        file_id: &str,
    ) -> Result<Option<PluginFileRecord>> {
        self.0
            .query_row(
                "SELECT id, plugin_id, name, rel_path, size_bytes, created_at
                 FROM plugin_files WHERE id = ?1 AND plugin_id = ?2",
                params![file_id, plugin_id],
                |row| {
                    Ok(PluginFileRecord {
                        id: row.get(0)?,
                        plugin_id: row.get(1)?,
                        name: row.get(2)?,
                        rel_path: row.get(3)?,
                        size_bytes: row.get(4)?,
                        created_at: row.get(5)?,
                    })
                },
            )
            .optional()
    }

    pub fn plugin_file_delete(
        &self,
        plugin_id: &str,
        file_id: &str,
    ) -> Result<Option<PluginFileRecord>> {
        let existing = self.plugin_file_get(plugin_id, file_id)?;
        if existing.is_some() {
            self.0.execute(
                "DELETE FROM plugin_files WHERE id = ?1 AND plugin_id = ?2",
                params![file_id, plugin_id],
            )?;
        }
        Ok(existing)
    }

    pub fn purge_plugin_rows(transaction: &Transaction<'_>, plugin_id: &str) -> Result<()> {
        transaction.execute("DELETE FROM plugin_item_sets WHERE plugin=?1", [plugin_id])?;
        transaction.execute(
            "DELETE FROM favorites WHERE instr(id, ?1)=1",
            [format!("beam.{plugin_id}/")],
        )?;
        transaction.execute("DELETE FROM plugin_kv WHERE plugin_id = ?1", [plugin_id])?;
        transaction.execute("DELETE FROM plugin_files WHERE plugin_id = ?1", [plugin_id])?;
        transaction.execute(
            "DELETE FROM plugin_preferences WHERE module = ?1",
            [plugin_id],
        )?;
        transaction.execute(
            "DELETE FROM command_preferences WHERE instr(id, ?1) = 1",
            [format!("beam.{plugin_id}/")],
        )?;
        transaction.execute(
            "DELETE FROM command_subaliases WHERE plugin = ?1",
            [plugin_id],
        )?;
        transaction.execute("DELETE FROM disabled_plugins WHERE id = ?1", [plugin_id])?;
        Ok(())
    }

    pub fn mark_plugin_uninstalled(&self, plugin_id: &str) -> Result<()> {
        self.0.execute(
            "INSERT OR IGNORE INTO uninstalled_plugins VALUES (?1)",
            [plugin_id],
        )?;
        Ok(())
    }

    pub fn clear_plugin_uninstalled(&self, plugin_id: &str) -> Result<()> {
        self.0
            .execute("DELETE FROM uninstalled_plugins WHERE id = ?1", [plugin_id])?;
        Ok(())
    }
}
