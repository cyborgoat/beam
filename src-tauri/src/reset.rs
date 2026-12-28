//! A confirmed request is consumed once, before indexing, workers and watches
//! start. A failed erase must never run again against newly created data.
use crate::{db::Database, editor_windows, error_message, index::Index, plugins, preferences};
use rusqlite::OptionalExtension;
use serde::Deserialize;
use specta::Type;
use std::{fs, io, path::Path};
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Type)]
#[serde(rename_all = "snake_case")]
pub enum ResetMode {
    Settings,
    Erase,
}

fn validate(label: &str, mode: ResetMode, confirmation: &str) -> Result<(), String> {
    if label != preferences::WINDOW_LABEL {
        return Err("Open Settings to reset Beam.".into());
    }
    if mode == ResetMode::Erase && confirmation != "ERASE" {
        return Err("Type ERASE to confirm.".into());
    }
    Ok(())
}

fn schedule(db: &Database, mode: ResetMode) -> rusqlite::Result<()> {
    db.0.execute(
        "INSERT INTO reset_request (id, erase) VALUES (1, ?1)",
        [mode == ResetMode::Erase],
    )?;
    Ok(())
}

fn take_request(db: &Database) -> rusqlite::Result<Option<ResetMode>> {
    db.0.query_row("DELETE FROM reset_request RETURNING erase", [], |row| {
        Ok(if row.get::<_, bool>(0)? {
            ResetMode::Erase
        } else {
            ResetMode::Settings
        })
    })
    .optional()
}

#[tauri::command]
#[specta::specta]
pub async fn reset_beam(
    window: WebviewWindow,
    mode: ResetMode,
    confirmation: String,
) -> Result<(), String> {
    validate(window.label(), mode, &confirmation)?;
    let app = window.app_handle();
    editor_windows::close_for_reset(app).await?;
    let index = app.state::<Index>();
    let result = schedule(&index.db.lock().unwrap(), mode);
    if let Err(error) = result {
        app.state::<editor_windows::Windows>().cancel_restart();
        return Err(error_message(error));
    }
    app.request_restart();
    Ok(())
}

fn remove_file(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

fn remove_directory(path: &Path) -> io::Result<()> {
    let metadata = match fs::symlink_metadata(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        result => result?,
    };
    // Never enumerate a linked folder, even when it is the plugin root.
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return fs::remove_dir(path);
        }
    }
    if metadata.is_symlink() {
        return fs::remove_file(path);
    }
    fs::remove_dir_all(path)
}

fn clear_editor_bounds(data: &Path) -> io::Result<()> {
    for entry in fs::read_dir(data)? {
        let entry = entry?;
        let name = entry.file_name();
        if name
            .to_str()
            .and_then(|name| name.strip_prefix(editor_windows::PREFIX))
            .and_then(|name| name.strip_suffix(".json"))
            .is_some_and(plugins::dynamic::valid_slug)
        {
            remove_file(&entry.path())?;
        }
    }
    Ok(())
}

fn apply(
    data: &Path,
    db: Database,
    mode: ResetMode,
    clear_credentials: impl FnOnce(&Database) -> Result<(), String>,
) -> Result<(), String> {
    if mode == ResetMode::Erase {
        clear_credentials(&db)?;
    }
    clear_editor_bounds(data).map_err(error_message)?;
    if mode == ResetMode::Settings {
        let tx = db.0.unchecked_transaction().map_err(error_message)?;
        tx.execute_batch(
            "DELETE FROM preferences;
             DELETE FROM plugin_registry;
             DELETE FROM entries;
             DELETE FROM roots;
             DELETE FROM application_folders;
             DELETE FROM favorites;
             DELETE FROM search_history;
             DELETE FROM ranking_settings;
             DELETE FROM widget_placements;",
        )
        .map_err(error_message)?;
        // Database::open and normal startup seed the same defaults as a new profile.
        return tx.commit().map_err(error_message);
    }

    // Close SQLite first on Windows. Only Beam-owned paths are eligible. In
    // particular, never read a workspace grant or search root as a deletion path.
    db.0.close().map_err(|(_, err)| error_message(err))?;
    for dir in ["plugins", "plugin-data"] {
        remove_directory(&data.join(dir)).map_err(error_message)?;
    }
    for file in [
        "beam.sqlite-wal",
        "beam.sqlite-shm",
        "beam.sqlite-journal",
        "beam.sqlite",
    ] {
        remove_file(&data.join(file)).map_err(error_message)?;
    }
    Ok(())
}

pub(crate) fn open(app: &AppHandle, data: &Path) -> rusqlite::Result<(Database, bool)> {
    let path = data.join("beam.sqlite");
    let db = Database::open(&path)?;
    let Some(mode) = take_request(&db)? else {
        return Ok((db, false));
    };
    let result = (|| {
        if !tauri::is_dev() && app.autolaunch().is_enabled().map_err(error_message)? {
            app.autolaunch().disable().map_err(error_message)?;
        }
        apply(data, db, mode, |db| {
            let paths = plugins::dynamic::PluginPaths::from_app(app)?;
            plugins::clear_credentials(db, &paths)
        })
    })();
    if let Err(reason) = &result {
        app.dialog()
            .message(format!("Beam could not finish resetting. Some changes may have been applied. {reason}\n\nResolve the issue and retry from Settings → General."))
            .title("Reset incomplete")
            .kind(MessageDialogKind::Error)
            .show(|_| {});
    }
    Ok((Database::open(&path)?, result.is_ok()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_settings_can_authorize_a_single_reset() {
        for label in ["main", "widget-fixture", "editor-fixture"] {
            assert!(validate(label, ResetMode::Settings, "").is_err());
            assert!(validate(label, ResetMode::Erase, "ERASE").is_err());
        }
        for token in ["", "erase", " ERASE"] {
            assert!(validate("preferences", ResetMode::Erase, token).is_err());
        }
        assert!(validate("preferences", ResetMode::Erase, "ERASE").is_ok());
        let db = Database::open(Path::new(":memory:")).unwrap();
        assert_eq!(take_request(&db).unwrap(), None);
        schedule(&db, ResetMode::Settings).unwrap();
        assert!(schedule(&db, ResetMode::Erase).is_err());
        assert_eq!(take_request(&db).unwrap(), Some(ResetMode::Settings));
        assert_eq!(take_request(&db).unwrap(), None);
    }

    fn profile(data: &Path) -> Database {
        fs::create_dir_all(data.join("plugins/fixture")).unwrap();
        fs::create_dir_all(data.join("plugin-data/fixture")).unwrap();
        for file in [
            "editor-fixture.json",
            "other.json",
            "plugin-data/fixture/item",
        ] {
            fs::write(data.join(file), "fixture").unwrap();
        }
        let db = Database::open(&data.join("beam.sqlite")).unwrap();
        db.0.execute_batch(
            "UPDATE preferences SET appearance='light', opacity=55, defaults_seeded=1, tutorial_completed=1,
             shortcut='alt+KeyK', shortcut_copy_path='alt+KeyC';
             UPDATE ranking_settings SET learn=0, remember=0;
             INSERT INTO roots VALUES ('/fixture');
             INSERT INTO application_folders VALUES ('/apps');
             INSERT INTO entries VALUES ('/fixture/a', 'a', 'file');
             INSERT INTO search_history VALUES (x'12', '/fixture/a', 4, 9999999999999);
             INSERT INTO favorites (id) VALUES ('/fixture/a');
             INSERT INTO plugin_registry VALUES (1,'https://example.invalid');
             INSERT INTO widget_placements VALUES ('fixture','test',1,1,2,0,1);
             INSERT INTO disabled_plugins VALUES ('fixture');
             INSERT INTO command_preferences VALUES ('beam.fixture/list','list',1);
             INSERT INTO plugin_preferences VALUES ('fixture','setting','abc');
             INSERT INTO plugin_search_access VALUES ('fixture','digest');
             INSERT INTO plugin_installs VALUES ('fixture','file','1.0.0');
             INSERT INTO workspace_grants VALUES ('fixture','/external',1);"
        ).unwrap();
        db.plugin_kv_set("fixture", "private", "value").unwrap();
        db
    }

    #[test]
    fn both_modes_reseed_host_defaults_and_only_erase_removes_plugin_state() {
        for mode in [ResetMode::Settings, ResetMode::Erase] {
            let root = tempfile::tempdir().unwrap();
            let data = root.path();
            let db = profile(data);
            let path = data.join("beam.sqlite");
            schedule(&db, mode).unwrap();
            drop(db);
            let db = Database::open(&path).unwrap();
            let request = take_request(&db).unwrap().unwrap();
            let mut erased = false;
            apply(data, db, request, |_| {
                erased = true;
                Ok(())
            })
            .unwrap();
            assert_eq!(erased, mode == ResetMode::Erase);
            assert!(data.join("other.json").is_file());
            assert!(!data.join("editor-fixture.json").exists());
            assert_eq!(data.join("plugins/fixture").exists(), !erased);
            assert_eq!(data.join("plugin-data/fixture/item").exists(), !erased);
            let db = Database::open(&path).unwrap();
            assert_eq!(take_request(&db).unwrap(), None);
            assert_eq!(
                db.preferences().unwrap(),
                (preferences::Appearance::System, None)
            );
            assert_eq!(db.launcher_shortcuts().unwrap(), Default::default());
            assert!(!db.tutorial_completed().unwrap() && !db.defaults_seeded().unwrap());
            assert!(db.roots().unwrap().is_empty() && db.items().unwrap().is_empty());
            let count = |table| {
                db.0.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| {
                    r.get::<_, i32>(0)
                })
                .unwrap()
            };
            for table in [
                "application_folders",
                "search_history",
                "favorites",
                "plugin_registry",
                "widget_placements",
            ] {
                assert_eq!(count(table), 0, "{table}");
            }
            for table in [
                "disabled_plugins",
                "command_preferences",
                "plugin_preferences",
                "plugin_search_access",
                "plugin_installs",
                "workspace_grants",
                "plugin_kv",
            ] {
                assert_eq!(count(table), i32::from(!erased), "{table}");
            }
            assert_eq!(count("ranking_settings WHERE learn=1 AND remember=1"), 1);
        }
    }

    #[test]
    fn credential_failure_preserves_data_and_requires_new_consent() {
        let root = tempfile::tempdir().unwrap();
        let db = profile(root.path());
        schedule(&db, ResetMode::Erase).unwrap();
        let request = take_request(&db).unwrap().unwrap();
        let err = apply(root.path(), db, request, |_| Err("locked".into())).unwrap_err();
        assert_eq!(err, "locked");
        let db = Database::open(&root.path().join("beam.sqlite")).unwrap();
        assert!(take_request(&db).unwrap().is_none());
        assert!(db.plugin_kv_get("fixture", "private").unwrap().is_some());
        assert!(root.path().join("plugin-data/fixture/item").exists());
    }

    #[cfg(unix)]
    #[test]
    fn erase_does_not_follow_links_or_workspace_grants() {
        use std::os::unix::fs::symlink;
        let root = tempfile::tempdir().unwrap();
        let external = tempfile::tempdir().unwrap();
        let data = root.path();
        let note = external.path().join("important.md");
        fs::write(&note, "keep").unwrap();
        symlink(external.path(), data.join("plugins")).unwrap();
        fs::create_dir_all(data.join("plugin-data")).unwrap();
        symlink(external.path(), data.join("plugin-data/linked")).unwrap();
        symlink(&note, data.join("editor-test.json")).unwrap();
        let db = Database::open(&data.join("beam.sqlite")).unwrap();
        db.0.execute(
            "INSERT INTO workspace_grants VALUES ('test',?1,1)",
            [external.path().to_str().unwrap()],
        )
        .unwrap();
        apply(data, db, ResetMode::Erase, |_| Ok(())).unwrap();
        assert_eq!(fs::read_to_string(note).unwrap(), "keep");
        assert!(!data.join("plugins").exists());
    }
}
