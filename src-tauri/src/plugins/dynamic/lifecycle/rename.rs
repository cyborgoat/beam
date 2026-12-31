//! Package renames use the same database transaction as the install.
//! The workspace itself is external and is never moved.
use super::*;
use crate::{db::Database, error_message};
use rusqlite::{params, Transaction};

pub(super) fn recover(db: &Database, paths: &PluginPaths) -> Result<(), String> {
    let moves =
        db.0.prepare("SELECT old_id,new_id,committed FROM plugin_moves")
            .map_err(error_message)?
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, bool>(2)?,
                ))
            })
            .map_err(error_message)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(error_message)?;
    for (old, new, committed) in moves {
        if !valid_slug(&old) || !valid_slug(&new) || old == new {
            return Err("Invalid plugin move".into());
        }
        let backup = paths.user_dir.join(format!(".rollback-{old}"));
        if committed {
            if backup.exists() {
                fs::remove_dir_all(backup).map_err(error_message)?;
            }
        } else {
            if backup.exists() {
                fs::rename(backup, paths.user_dir.join(&old)).map_err(error_message)?;
            }
            let data = paths.data_dir.join(&new);
            if data.exists() {
                fs::rename(data, paths.data_dir.join(&old)).map_err(error_message)?;
            }
        }
        db.0.execute("DELETE FROM plugin_moves WHERE old_id=?1", [old])
            .map_err(error_message)?;
    }
    Ok(())
}

pub(super) fn prepare(
    db: &Database,
    paths: &PluginPaths,
    old: &str,
    new: &str,
) -> Result<(), String> {
    let backup = paths.user_dir.join(format!(".rollback-{old}"));
    if [
        backup.clone(),
        paths.data_dir.join(new),
        paths.user_dir.join(new),
    ]
    .iter()
    .any(|p| p.symlink_metadata().is_ok())
        || db
            .0
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM plugin_installs WHERE id=?1
          UNION ALL SELECT 1 FROM plugin_kv WHERE plugin_id=?1
          UNION ALL SELECT 1 FROM workspace_bookmarks WHERE plugin=?1
          UNION ALL SELECT 1 FROM workspace_grants WHERE plugin=?1
          UNION ALL SELECT 1 FROM workspace_locations WHERE plugin=?1
          UNION ALL SELECT 1 FROM plugin_preferences WHERE module=?1
          UNION ALL SELECT 1 FROM widget_placements WHERE plugin=?1)",
                [new],
                |r| r.get::<_, bool>(0),
            )
            .map_err(error_message)?
    {
        return Err(
            "The destination already contains plugin data. Resolve the conflict before updating."
                .into(),
        );
    }
    db.0.execute(
        "INSERT INTO plugin_moves(old_id,new_id) VALUES(?1,?2)",
        [old, new],
    )
    .map_err(error_message)?;
    fs::rename(paths.user_dir.join(old), backup).map_err(error_message)?;
    let data = paths.data_dir.join(old);
    if data.try_exists().map_err(error_message)? {
        fs::rename(data, paths.data_dir.join(new)).map_err(error_message)?;
    }
    Ok(())
}

pub(super) fn migrate(tx: &Transaction<'_>, old: &str, new: &str) -> rusqlite::Result<()> {
    // Keep child rows attached while updating both sides of composite keys.
    tx.execute_batch("PRAGMA defer_foreign_keys=ON")?;
    for (table, column) in [
        ("plugin_kv", "plugin_id"),
        ("plugin_files", "plugin_id"),
        ("plugin_preferences", "module"),
        ("plugin_reminders", "plugin_id"),
        ("plugin_repeat_schedules", "plugin_id"),
        ("plugin_item_sets", "plugin"),
        ("plugin_items", "plugin"),
        ("command_subaliases", "plugin"),
        ("disabled_plugins", "id"),
        ("widget_placements", "plugin"),
        ("widget_selections", "plugin"),
        ("widget_group_members", "plugin"),
    ] {
        tx.execute(
            &format!("UPDATE {table} SET {column}=?2 WHERE {column}=?1"),
            [old, new],
        )?;
    }
    tx.execute(
        "UPDATE widget_group_layouts SET layout=replace(layout,?1,?2)",
        params![format!("\"widget-{old}:"), format!("\"widget-{new}:")],
    )?;
    for table in ["favorites", "command_preferences"] {
        tx.execute(
            &format!("UPDATE {table} SET id=?2 || substr(id,length(?1)+1) WHERE instr(id,?1)=1"),
            [
                crate::plugins::command_prefix(old),
                crate::plugins::command_prefix(new),
            ],
        )?;
        tx.execute(
            &format!("UPDATE {table} SET id=?2 WHERE id=?1"),
            [
                crate::plugins::configure_command_id(old),
                crate::plugins::configure_command_id(new),
            ],
        )?;
    }
    tx.execute(
        "UPDATE plugin_kv SET key=?2 WHERE plugin_id='core' AND key=?1",
        [agent::integration_key(old), agent::integration_key(new)],
    )?;
    tx.execute("DELETE FROM plugin_search_access WHERE plugin=?1", [old])?;
    tx.execute("DELETE FROM plugin_installs WHERE id=?1", [old])?;
    tx.execute("UPDATE plugin_moves SET committed=1 WHERE old_id=?1", [old])?;
    Ok(())
}
