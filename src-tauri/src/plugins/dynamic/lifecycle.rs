use super::*;
use tauri::ipc::Channel;
#[tauri::command]
#[specta::specta]
pub async fn install_plugin_from_file(window: WebviewWindow) -> Result<PluginSettings, String> {
    let app = window.app_handle().clone();
    let registry = app.state::<Registry>();
    let current = || registry.settings(&registry.config.read().unwrap());
    let Some(guard) = crate::acquire_dialog_guard(&app) else {
        return Ok(current());
    };
    let selected = tauri::async_runtime::spawn_blocking(move || {
        window
            .dialog()
            .file()
            .set_title("Install Plugin")
            .add_filter("Beam Plugin", &["beam-plugin", "zip"])
            .set_parent(&window)
            .blocking_pick_file()
            .map(|file| file.into_path())
            .transpose()
    })
    .await
    .map_err(crate::error_message)?
    .map_err(crate::error_message)?;
    drop(guard);
    let Some(path) = selected else {
        return Ok(current());
    };
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        use std::io::Read;
        let mut bytes = Vec::new();
        fs::File::open(path)?
            .take(MAX_PACKAGE_BYTES + 1)
            .read_to_end(&mut bytes)?;
        Ok::<_, std::io::Error>(bytes)
    })
    .await
    .map_err(crate::error_message)?
    .map_err(crate::error_message)?;
    let (package, manifest) = prepare_package(&app, bytes).await?;
    let id = manifest.id.clone();
    let Some(settings) = activate(&app, package, manifest, "file", InstallMode::Prompt).await? else {
        return Ok(current());
    };
    let _ = crate::preferences::open_preferences(
        app.clone(),
        crate::preferences::PreferencesSection::Plugin(id),
    );
    Ok(settings)
}

#[tauri::command]
#[specta::specta]
pub fn uninstall_plugin(
    app: AppHandle,
    plugin_id: String,
    purge_data: bool,
    hide_bundled: bool,
) -> Result<PluginSettings, String> {
    if !valid_slug(&plugin_id) {
        return Err("Invalid plugin id.".into());
    }
    if RESERVED_IDS.contains(&plugin_id.as_str()) {
        return Err("Built-in plugins cannot be uninstalled.".into());
    }
    let registry = app.state::<Registry>();
    let index = app.state::<Index>();
    let mut db = index.db.lock().unwrap();
    let result = remove_plugin(&registry, &mut db, &plugin_id, purge_data, hide_bundled);
    drop(db);
    if result.is_ok() {
        refresh_grants(&app, &plugin_id);
        registry.notify(
            &app,
            &plugin_id,
            if hide_bundled { "removed" } else { "restored" },
        );
    }
    result
}

pub(crate) fn recover_operations(
    db: &crate::db::Database,
    paths: &PluginPaths,
) -> Result<(), String> {
    let rows =
        db.0.prepare("SELECT id, had_user, committed FROM plugin_operations")
            .map_err(crate::error_message)?
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, bool>(1)?,
                    row.get::<_, bool>(2)?,
                ))
            })
            .map_err(crate::error_message)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(crate::error_message)?;
    for (id, had_user, committed) in rows {
        if !valid_slug(&id) {
            return Err("Invalid interrupted plugin operation".into());
        }
        for base in [&paths.user_dir, &paths.data_dir] {
            let backup = base.join(format!(".rollback-{id}"));
            let target = base.join(&id);
            if committed {
                if backup.exists() {
                    fs::remove_dir_all(backup).map_err(crate::error_message)?;
                }
            } else {
                if base == &paths.user_dir && (!had_user || backup.exists()) && target.exists() {
                    fs::remove_dir_all(&target).map_err(crate::error_message)?;
                }
                if backup.exists() {
                    fs::rename(backup, target).map_err(crate::error_message)?;
                }
            }
        }
        db.0.execute("DELETE FROM plugin_operations WHERE id=?1", [id])
            .map_err(crate::error_message)?;
    }
    Ok(())
}

pub(super) fn remove_plugin(
    registry: &Registry,
    db: &mut crate::db::Database,
    id: &str,
    purge: bool,
    hide: bool,
) -> Result<PluginSettings, String> {
    let paths = registry.paths();
    let user = paths.user_dir.join(id).is_dir();
    let bundled = paths.bundled_dir.join(id).join("manifest.json").is_file();
    if !user && !bundled {
        return Err("Plugin is no longer installed.".into());
    }
    if !hide && (!user || !bundled || purge) {
        return Err("Only a bundled override can be restored.".into());
    }
    transition(registry, db, id, None, purge, hide)
}

// The caller holds the database mutex through staging, validation and publication.
// The journal survives a crash between a directory rename and the SQLite commit.
fn transition(
    registry: &Registry,
    db: &mut crate::db::Database,
    id: &str,
    install: Option<(&Path, &str, &str)>,
    purge: bool,
    hide: bool,
) -> Result<PluginSettings, String> {
    let paths = registry.paths();
    let old_domains = registry.config.read().unwrap().plugins.iter()
        .find(|p| p.manifest.id == id)
        .map(|p| p.manifest.network_domains.clone()).unwrap_or_default();
    recover_operations(db, paths)?;
    let target = paths.user_dir.join(id);
    let had_user = target.try_exists().map_err(crate::error_message)?;
    for base in [&paths.user_dir, &paths.data_dir] {
        if base
            .join(format!(".rollback-{id}"))
            .try_exists()
            .map_err(crate::error_message)?
        {
            return Err(
                "An unmatched plugin backup exists. Check the plugin folders before retrying."
                    .into(),
            );
        }
    }
    db.0.execute(
        "INSERT INTO plugin_operations(id,had_user) VALUES (?1,?2)",
        rusqlite::params![id, had_user],
    )
    .map_err(crate::error_message)?;
    let result = (|| {
        for base in [&paths.user_dir, &paths.data_dir] {
            if base == &paths.data_dir && !purge {
                continue;
            }
            let source = base.join(id);
            if source.try_exists().map_err(crate::error_message)? {
                fs::rename(source, base.join(format!(".rollback-{id}")))
                    .map_err(crate::error_message)?;
            }
        }
        let tx = db.0.unchecked_transaction().map_err(crate::error_message)?;
        if install.is_none_or(|(_, source, _)| {
            source == "file"
                || installation_source(db, id).ok().flatten().as_deref() != Some(source)
        }) {
            tx.execute("DELETE FROM note_grants WHERE plugin=?1", [id])
                .map_err(crate::error_message)?;
        }
        if let Some((package, source, version)) = install {
            fs::rename(package, &target).map_err(crate::error_message)?;
            tx.execute(
                "INSERT OR REPLACE INTO plugin_installs VALUES (?1,?2,?3)",
                rusqlite::params![id, source, version],
            )
            .map_err(crate::error_message)?;
        } else if purge || !hide {
            tx.execute("DELETE FROM plugin_installs WHERE id=?1", [id])
                .map_err(crate::error_message)?;
        }
        if purge {
            crate::db::Database::purge_plugin_rows(&tx, id).map_err(crate::error_message)?;
        }
        if hide {
            db.mark_plugin_uninstalled(id)
        } else {
            db.clear_plugin_uninstalled(id)
        }
        .map_err(crate::error_message)?;
        let mut next = Config::load(&tx, &registry.modules, paths).map_err(crate::error_message)?;
        let active = next.plugins.iter().find(|p| p.manifest.id == id);
        if active.is_some() == hide
            || install.is_some() && !active.is_some_and(|p| p.source == PluginSource::User)
        {
            return Err("Could not activate the requested plugin state.".to_owned());
        }
        if let Some(plugin) = active.filter(|p| p.has_permission(PluginPermission::NotesFolder)) {
            tx.execute(
                "UPDATE note_grants SET fingerprint=?1 WHERE plugin=?2",
                rusqlite::params![plugin.fingerprint, id],
            )
            .map_err(crate::error_message)?;
        } else {
            tx.execute("DELETE FROM note_grants WHERE plugin=?1", [id])
                .map_err(crate::error_message)?;
        }
        let settings = registry.settings(&next);
        settings.alias_owners()?;
        tx.execute("UPDATE plugin_operations SET committed=1 WHERE id=?1", [id])
            .map_err(crate::error_message)?;
        let mut config = registry.config.write().unwrap();
        tx.commit().map_err(crate::error_message)?;
        next.revision = config.revision.wrapping_add(1);
        *config = next;
        Ok(settings)
    })();
    if result.is_ok() {
        clear_connections(id, &old_domains);
    }
    if let Err(error) = recover_operations(db, paths) {
        if result.is_err() {
            return Err(error);
        }
        eprintln!("Plugin cleanup pending: {error}");
    }
    result
}

pub(super) fn installation_source(
    db: &crate::db::Database,
    id: &str,
) -> Result<Option<String>, String> {
    use rusqlite::OptionalExtension;
    db.0.query_row(
        "SELECT source FROM plugin_installs WHERE id=?1",
        [id],
        |row| row.get(0),
    )
    .optional()
    .map_err(crate::error_message)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum InstallMode {
    Prompt,
    Direct,
    UpdateOnly,
}

impl InstallMode {
    fn accepts(self, action: Option<CatalogAction>) -> bool {
        match action {
            Some(CatalogAction::Update) => true,
            Some(CatalogAction::Install) => self != Self::UpdateOnly,
            None => false,
        }
    }
}

// None means the user declined or a queued update is no longer eligible.
async fn activate(
    app: &AppHandle,
    package: tempfile::TempDir,
    manifest: PluginManifest,
    source: &str,
    mode: InstallMode,
) -> Result<Option<PluginSettings>, String> {
    let registry = app.state::<Registry>();
    let index = app.state::<Index>();
    let id = &manifest.id;
    let (previous, switching, revision, access) = {
        let db = index.db.lock().unwrap();
        let previous = installation_source(&db, id)?;
        let config = registry.config.read().unwrap();
        if source != "file" && !mode.accepts(catalog_action(&config, id, &manifest.version)) {
            return Ok((mode != InstallMode::UpdateOnly).then(|| registry.settings(&config)));
        }
        let switching = match &previous {
            // Local packages have no verifiable publisher identity.
            Some(old) => old!=source || source=="file",
            None => config.plugins.iter().any(|p|p.manifest.id==*id) || registry.paths().data_dir.join(id).exists() ||
                db.0.query_row("SELECT EXISTS(
                    SELECT 1 FROM plugin_kv WHERE plugin_id=?1
                    UNION ALL SELECT 1 FROM plugin_files WHERE plugin_id=?1
                    UNION ALL SELECT 1 FROM plugin_preferences WHERE module=?1
                    UNION ALL SELECT 1 FROM command_subaliases WHERE plugin=?1
                    UNION ALL SELECT 1 FROM command_preferences WHERE instr(id, 'beam.' || ?1 || '/')=1
                )",[id],|row|row.get::<_,bool>(0)).map_err(crate::error_message)?,
        };
        let installed = config.plugins.iter().find(|p| p.manifest.id == *id);
        let previous_manifest = installed.map(|p| &p.manifest);
        let access = requested_access(&manifest, previous_manifest.filter(|_| !switching));
        (previous, switching, config.revision, access)
    };
    if (mode == InstallMode::Prompt || switching || !access.is_empty())
        && !confirm_plugin_install(app, &manifest, switching, source == "file", &access).await
    {
        return Ok(None);
    }
    let mut db = index.db.lock().unwrap();
    if revision != registry.config.read().unwrap().revision
        || installation_source(&db, id)? != previous
    {
        return Err("Plugin settings changed. Try again.".into());
    }
    let settings = transition(
        &registry,
        &mut db,
        id,
        Some((package.path(), source, &manifest.version)),
        false,
        false,
    )?;
    drop(db);
    refresh_grants(app, id);
    registry.notify(app, id, "installed");
    Ok(Some(settings))
}

async fn install_package(
    app: AppHandle,
    registry: &tauri::Url,
    entry: &CatalogPlugin,
    mode: InstallMode,
    report: impl Fn(InstallProgress),
) -> Result<Option<PluginSettings>, String> {
    {
        let host = app.state::<Registry>();
        let config = host.config.read().unwrap();
        if !mode.accepts(catalog_action(&config, &entry.id, &entry.version)) {
            return Ok((mode != InstallMode::UpdateOnly).then(|| host.settings(&config)));
        }
    }
    let parsed = registry_asset(registry, &entry.download_url)?;
    let bytes = download_bytes(registry, &parsed, &report).await?;
    report(InstallProgress::Verifying);
    verify_download(&bytes, entry.sha256.as_deref(), registry.as_str() == PLUGIN_CATALOG_URL)?;
    let (package, manifest) = prepare_package(&app, bytes).await?;
    if entry.id != manifest.id
        || entry.version != manifest.version
        || entry
            .permissions
            .iter()
            .map(String::as_str)
            .collect::<HashSet<_>>()
            != manifest.permissions.iter().map(|p| p.as_str()).collect()
    {
        return Err("Package ID, version or permissions differ from the catalog. Refresh the registry or contact the publisher.".into());
    }
    report(InstallProgress::Installing);
    activate(&app, package, manifest, registry.as_str(), mode).await
}

#[tauri::command]
#[specta::specta]
pub async fn install_plugin_from_catalog(
    app: AppHandle,
    plugin_id: String,
    version: String,
    on_progress: Channel<InstallProgress>,
) -> Result<Option<PluginSettings>, String> {
    if !valid_slug(&plugin_id) {
        return Err("Invalid plugin id.".into());
    }
    let registry = registry_url(&plugin_registry(app.clone())?)?;
    let catalog = load_catalog(&registry).await?;
    let entry = catalog
        .plugins
        .into_iter()
        .find(|plugin| plugin.id == plugin_id)
        .ok_or_else(|| format!("Plugin “{plugin_id}” was not found in the catalog."))?;
    if entry.version != version {
        return Err("The catalog version changed. Check for updates and try again.".into());
    }
    install_package(app, &registry, &entry, InstallMode::Direct, |progress| {
        let _ = on_progress.send(progress);
    })
    .await
}

#[derive(Deserialize, Type)]
pub struct PluginUpdateTarget {
    id: String,
    version: String,
}

#[derive(Serialize, Type)]
pub struct PluginUpdateProgress {
    index: u32,
    progress: Option<InstallProgress>,
}

#[derive(Serialize, Type)]
pub struct PluginUpdateReport {
    settings: PluginSettings,
    updated: u32,
    skipped: u32,
    failures: HashMap<String, String>,
}

#[tauri::command]
#[specta::specta]
pub async fn update_plugins_from_catalog(
    app: AppHandle,
    targets: Vec<PluginUpdateTarget>,
    on_progress: Channel<PluginUpdateProgress>,
) -> Result<PluginUpdateReport, String> {
    // Take one fresh catalog snapshot. Never substitute a different version for a selected one.
    let registry = registry_url(&plugin_registry(app.clone())?)?;
    let entries: HashMap<_, _> = load_catalog(&registry)
        .await?
        .plugins
        .into_iter()
        .map(|entry| (entry.id.clone(), entry))
        .collect();
    let mut updated = 0;
    let mut skipped = 0;
    let mut failures = HashMap::new();
    for (index, target) in targets.into_iter().enumerate() {
        let Some(entry) = entries
            .get(&target.id)
            .filter(|e| e.version == target.version)
        else {
            skipped += 1;
            continue;
        };
        let report = |progress| {
            let _ = on_progress.send(PluginUpdateProgress {
                index: index as u32,
                progress,
            });
        };
        report(None);
        match install_package(
            app.clone(),
            &registry,
            entry,
            InstallMode::UpdateOnly,
            |p| report(Some(p)),
        )
        .await
        {
            Ok(Some(_)) => updated += 1,
            Ok(None) => skipped += 1,
            Err(message) => {
                failures.insert(target.id, message);
            }
        }
    }
    let host = app.state::<Registry>();
    let settings = host.settings(&host.config.read().unwrap());
    Ok(PluginUpdateReport {
        settings,
        updated,
        skipped,
        failures,
    })
}

pub fn handle_plugin_deep_link(app: &AppHandle, url: &tauri::Url) {
    if url.scheme() != "beam" {
        return;
    }
    let host = url.host_str().unwrap_or("");
    let path = url.path().trim_matches('/');
    let is_install =
        (host == "plugin" && path == "install") || (host.is_empty() && path == "plugin/install");
    if !is_install {
        return;
    }
    let Some(plugin_id) = url
        .query_pairs()
        .find(|(key, _)| key == "id")
        .map(|(_, value)| value.into_owned())
    else {
        return;
    };
    if !valid_slug(&plugin_id) {
        return;
    }
    let registry = plugin_registry(app.clone()).and_then(|value| registry_url(&value));
    request_install(app.clone(), plugin_id, registry);
}

#[cfg(debug_assertions)]
pub fn listen_for_local_installs(app: &AppHandle) {
    use tauri::Listener;
    let handle = app.clone();
    app.listen("beam://local-install", move |event| {
        if let Ok(id) = serde_json::from_str::<String>(event.payload()) {
            if valid_slug(&id) {
                request_install(handle.clone(), id, registry_url(DEV_CATALOG));
            }
        }
    });
}

fn request_install(app_handle: AppHandle, plugin_id: String, registry: Result<tauri::Url, String>) {
    tauri::async_runtime::spawn(async move {
        let registry = match registry {
            Ok(registry) => registry,
            Err(error) => {
                let _ = app_handle.emit("beam://plugin-install-failed", error);
                return;
            }
        };
        let entry = match load_catalog(&registry).await {
            Ok(catalog) => catalog
                .plugins
                .into_iter()
                .find(|plugin| plugin.id == plugin_id),
            Err(error) => {
                let _ = app_handle.emit("beam://plugin-install-failed", error);
                let _ = crate::preferences::open_preferences(
                    app_handle,
                    crate::preferences::PreferencesSection::BrowsePlugins,
                );
                return;
            }
        };
        let Some(entry) = entry else {
            let _ = app_handle.emit(
                "beam://plugin-install-failed",
                format!("Plugin “{plugin_id}” was not found in the catalog."),
            );
            let _ = crate::preferences::open_preferences(
                app_handle,
                crate::preferences::PreferencesSection::BrowsePlugins,
            );
            return;
        };

        match install_package(app_handle.clone(), &registry, &entry, InstallMode::Prompt, |_| {}).await {
            Ok(None) => return,
            Ok(Some(_)) => {
                let _ = crate::preferences::open_preferences(
                    app_handle,
                    crate::preferences::PreferencesSection::Plugin(entry.id),
                );
            }
            Err(error) => {
                let _ = app_handle.emit("beam://plugin-install-failed", error);
                let _ = crate::preferences::open_preferences(
                    app_handle,
                    crate::preferences::PreferencesSection::BrowsePlugins,
                );
            }
        }
    });
}

fn requested_access(manifest: &PluginManifest, previous: Option<&PluginManifest>) -> Vec<String> {
    let mut access = Vec::new();
    for permission in &manifest.permissions {
        if previous.is_some_and(|old| old.permissions.contains(permission)) {
            continue;
        }
        let label = match permission {
            PluginPermission::Storage => "Store data locally",
            PluginPermission::FilesPick => "Import files you choose",
            PluginPermission::FilesOpen => "Open managed files and show thumbnails",
            PluginPermission::NotesFolder => "Read, edit, move and trash Markdown notes in a folder you choose",
            PluginPermission::Clipboard => "Copy text to the clipboard",
            PluginPermission::Network => "Request network access after approval in Settings",
            PluginPermission::CalendarRead => "Read attached calendar files",
            PluginPermission::OpenUrl => "Open URLs",
        };
        access.push(label.to_owned());
    }
    for domain in &manifest.network_domains {
        if !previous.is_some_and(|old| old.network_domains.contains(domain)) {
            access.push(format!("Request access to {domain}"));
        }
    }
    access
}

async fn confirm_plugin_install(
    app: &AppHandle,
    manifest: &PluginManifest,
    switching: bool,
    manual: bool,
    access: &[String],
) -> bool {
    let id = &manifest.id;
    let action = if manual {
        "Install from File"
    } else if app.state::<Registry>().is_plugin_installed(id) {
        "Update"
    } else {
        "Install"
    };
    let Some(_guard) = crate::acquire_dialog_guard(app) else {
        return false;
    };
    let parent = app
        .get_webview_window("preferences")
        .filter(|window| window.is_visible().unwrap_or(false));
    let mut message = format!("{action} “{}” v{} ({id})?", manifest.name, manifest.version);
    if switching {
        message.push_str("\n\nThis package can access existing plugin data. Continue only if you trust its source.");
    }
    if !access.is_empty() {
        message.push_str("\n\nRequested access\n• ");
        message.push_str(&access.join("\n• "));
    }
    let mut dialog = app
        .dialog()
        .message(message)
        .title("Beam")
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::OkCancelCustom(
            action.to_owned(),
            "Cancel".into(),
        ));
    if let Some(window) = &parent {
        dialog = dialog.parent(window);
    }

    let (reply, mut response) = channel(1);
    dialog.show(move |accepted| {
        let _ = reply.try_send(accepted);
    });
    response.recv().await.unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::super::tests::write_sample_plugin;
    use super::*;
    use crate::db::Database;

    #[test]
    fn access_review_highlights_only_new_permissions_and_hosts() {
        let dir = tempfile::tempdir().unwrap();
        write_sample_plugin(dir.path(), "fixture", "Fixture", "dist/index.js");
        let mut old = load_plugin_dir(dir.path(), PluginSource::User).unwrap().manifest;
        old.permissions = vec![PluginPermission::Network];
        old.network_domains = vec!["old.example".into()];
        let mut next = old.clone();
        assert!(requested_access(&next, Some(&old)).is_empty());
        next.permissions.push(PluginPermission::Clipboard);
        next.network_domains.push("new.example".into());
        let changes = requested_access(&next, Some(&old));
        assert_eq!(changes.len(), 2);
        assert!(changes[0].contains("clipboard"));
        assert!(changes[1].contains("new.example"));
        assert_eq!(requested_access(&next, None).len(), 4);
    }

    #[test]
    fn update_only_never_installs_removed_or_current_plugins() {
        assert!(InstallMode::UpdateOnly.accepts(Some(CatalogAction::Update)));
        assert!(!InstallMode::UpdateOnly.accepts(Some(CatalogAction::Install)));
        assert!(!InstallMode::UpdateOnly.accepts(None));
        assert!(InstallMode::Direct.accepts(Some(CatalogAction::Install)));
    }

    #[test]
    fn failed_update_and_interrupted_swap_restore_previous_install() {
        let dir = tempfile::tempdir().unwrap();
        let paths = PluginPaths {
            bundled_dir: dir.path().join("bundled"),
            user_dir: dir.path().join("user"),
            data_dir: dir.path().join("data"),
        };
        let original = paths.user_dir.join("fixture");
        let staged = dir.path().join("staged");
        let mut db = Database::open(&dir.path().join("beam.sqlite")).unwrap();
        write_sample_plugin(&original, "fixture", "Original", "dist/index.js");
        db.plugin_kv_set("fixture", "items", "kept").unwrap();
        let registry = Registry::with_paths(&db, paths.clone()).unwrap();
        write_sample_plugin(&staged, "fixture", "Replacement", "dist/index.js");
        let file = staged.join("manifest.json");
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        manifest["commands"][0]["alias"] = "calc".into();
        fs::write(file, manifest.to_string()).unwrap();
        let error = transition(
            &registry,
            &mut db,
            "fixture",
            Some((&staged, "file", "1.0.0")),
            false,
            false,
        )
        .err()
        .unwrap();
        assert!(error.contains("conflicts"), "{error}");
        assert_eq!(installation_source(&db, "fixture").unwrap(), None);
        assert!(fs::read_to_string(original.join("manifest.json"))
            .unwrap()
            .contains("Original"));

        db.0.execute(
            "INSERT INTO plugin_operations(id,had_user) VALUES ('fixture',1)",
            [],
        )
        .unwrap();
        fs::rename(&original, paths.user_dir.join(".rollback-fixture")).unwrap();
        write_sample_plugin(&original, "fixture", "Interrupted", "dist/index.js");
        let reopened = Registry::with_paths(&db, paths).unwrap();
        assert_eq!(
            reopened.config.read().unwrap().plugins[0].manifest.name,
            "Original"
        );
        assert_eq!(
            db.plugin_kv_get("fixture", "items").unwrap().as_deref(),
            Some("kept")
        );
    }
}
