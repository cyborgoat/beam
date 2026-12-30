mod rename;
use super::*;
use tauri::ipc::Channel;
use tokio::{sync::Semaphore, task::JoinSet};
use workspace::retention;

// Shared by individual requests, Update All and website installs. Keep the
// permit through verification and extraction to bound buffered archive data.
const MAX_DOWNLOADS: usize = 3;
static DOWNLOAD_SLOTS: Semaphore = Semaphore::const_new(MAX_DOWNLOADS);

async fn download_slot() -> tokio::sync::SemaphorePermit<'static> {
    DOWNLOAD_SLOTS
        .acquire()
        .await
        .expect("download pool stays open")
}

// Reserve a slot before spawning so a large catalog cannot create an
// unbounded backlog of tasks. A free slot immediately takes the next item.
async fn schedule_update<T: Send + 'static>(
    jobs: &mut JoinSet<T>,
    update: impl std::future::Future<Output = T> + Send + 'static,
) {
    let slot = download_slot().await;
    jobs.spawn(async move {
        let _slot = slot;
        update.await
    });
}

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
    let (package, plugin) = prepare_package(&app, bytes).await?;
    let id = plugin.manifest.id.clone();
    let handle = app.clone();
    let settings = tauri::async_runtime::spawn_blocking(move || {
        activate(&handle, package, plugin, "file", InstallMode::Direct)
    })
    .await
    .map_err(crate::error_message)??;
    let Some(settings) = settings else {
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
) -> Result<PluginSettings, String> {
    if !valid_slug(&plugin_id) {
        return Err("Invalid plugin id.".into());
    }
    if plugin_id == AI_ID || RESERVED_IDS.contains(&plugin_id.as_str()) {
        return Err("Built-in plugins cannot be uninstalled.".into());
    }
    let registry = app.state::<Registry>();
    let index = app.state::<Index>();
    let mut db = index.db.lock().unwrap();
    let result = remove_plugin(&registry, &mut db, &plugin_id, purge_data);
    drop(db);
    if result.is_ok() {
        refresh_grants(&app, &plugin_id);
        registry.notify(&app, &plugin_id, "removed");
    }
    result
}

pub(crate) fn recover_operations(
    db: &crate::db::Database,
    paths: &PluginPaths,
) -> Result<(), String> {
    rename::recover(db, paths)?;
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
) -> Result<PluginSettings, String> {
    if !registry.paths().user_dir.join(id).is_dir() {
        return Err("Plugin is no longer installed.".into());
    }
    transition(registry, db, id, None, purge, None)
}

// The caller holds the database mutex through staging, validation and publication.
// The journal survives a crash between a directory rename and the SQLite commit.
fn transition(
    registry: &Registry,
    db: &mut crate::db::Database,
    id: &str,
    install: Option<(&Path, &str, &str)>,
    purge: bool,
    approved: Option<&retention::Transfer>,
) -> Result<PluginSettings, String> {
    transition_from(registry, db, id, install, purge, approved, None)
}

fn transition_from(
    registry: &Registry,
    db: &mut crate::db::Database,
    id: &str,
    install: Option<(&Path, &str, &str)>,
    purge: bool,
    approved: Option<&retention::Transfer>,
    previous: Option<&str>,
) -> Result<PluginSettings, String> {
    let paths = registry.paths();
    recover_operations(db, paths)?;
    let prior = previous.unwrap_or(id);
    let folder = if purge {
        None
    } else {
        retention::Folder::load(&db.0, &registry.config.read().unwrap(), prior)?
    };
    let old_domains = {
        let config = registry.config.read().unwrap();
        config
            .plugin(id)
            .map(|p| match config.options.profiles.get(id) {
                Some(profiles) => profiles.iter().map(|p| p.slot()).collect(),
                None => p.network_targets(&config),
            })
            .unwrap_or_default()
    };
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
        if let Some(old) = previous {
            rename::prepare(db, paths, old, id)?;
        }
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
        if let Some(old) = previous {
            rename::migrate(&tx, old, id).map_err(crate::error_message)?;
            retention::forget(&tx, old)?;
        }
        if let Some((package, source, version)) = install {
            fs::rename(package, &target).map_err(crate::error_message)?;
            tx.execute(
                "INSERT OR REPLACE INTO plugin_installs VALUES (?1,?2,?3)",
                rusqlite::params![id, source, version],
            )
            .map_err(crate::error_message)?;
        } else {
            tx.execute("DELETE FROM plugin_installs WHERE id=?1", [id])
                .map_err(crate::error_message)?;
        }
        if install.is_none_or(|(_, source, _)| source == "file") {
            tx.execute("DELETE FROM plugin_search_access WHERE plugin=?1", [id])
                .map_err(crate::error_message)?;
        }
        if install.is_none() {
            tx.execute("DELETE FROM widget_placements WHERE plugin=?1", [id])
                .map_err(crate::error_message)?;
        }
        if purge {
            crate::db::Database::purge_plugin_rows(&tx, id).map_err(crate::error_message)?;
        }
        let mut next = Config::load(&tx, paths).map_err(crate::error_message)?;
        // A new bundle invalidates every key for this installation.
        next.options.mark_profile_keys(&tx, id, false, false)?;
        let active = next.plugin(id);
        if active.is_some() != install.is_some()
            || install.is_some() && !active.is_some_and(|p| p.source == PluginSource::User)
        {
            return Err("Could not activate the requested plugin state.".to_owned());
        }
        if let Some(plugin) = active.filter(|_| !had_user && previous.is_none()) {
            widgets::install_defaults(&tx, &plugin.manifest).map_err(crate::error_message)?;
            if plugin.manifest.tools && next.enabled(plugin) {
                agent::enable_tools_by_default(db).map_err(crate::error_message)?;
            }
        }
        retention::apply(
            &tx,
            id,
            folder,
            active.zip(install.map(|(_, source, _)| source)),
            approved,
        )?;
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

#[cfg(test)]
fn installation_source(db: &crate::db::Database, id: &str) -> Result<Option<String>, String> {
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

// A user may skip several releases. Never guess which installation owns the data.
fn rename_source<'a>(
    config: &'a Config,
    manifest: &PluginManifest,
) -> Result<Option<&'a DynamicPlugin>, String> {
    if config
        .plugins
        .iter()
        .any(|p| p.manifest.previous_ids().any(|old| old == manifest.id))
    {
        return Err("This plugin was renamed. Install the current package instead.".into());
    }
    let mut matches = manifest.previous_ids().filter_map(|id| config.plugin(id));
    let prior = matches.next();
    if prior.is_some() && (matches.next().is_some() || config.plugin(&manifest.id).is_some()) {
        return Err("Conflicting or incompatible plugin rename.".into());
    }
    Ok(prior)
}

// None means a queued update is no longer eligible or the user cancelled.
fn activate(
    app: &AppHandle,
    package: tempfile::TempDir,
    plugin: DynamicPlugin,
    source: &str,
    mode: InstallMode,
) -> Result<Option<PluginSettings>, String> {
    let registry = app.state::<Registry>();
    let index = app.state::<Index>();
    let id = &plugin.manifest.id;
    let previous = {
        let config = registry.config.read().unwrap();
        if let Some(prior) = rename_source(&config, &plugin.manifest)? {
            if prior.source != PluginSource::User
                || prior.manifest.network_profiles.is_some()
                || plugin.manifest.network_profiles.is_some()
                || !plugin
                    .manifest
                    .permissions
                    .iter()
                    .all(|p| prior.has_permission(*p))
                || prior.manifest.tools != plugin.manifest.tools
                || catalog_action(
                    &config,
                    id,
                    plugin.manifest.previous_ids(),
                    &plugin.manifest.version,
                ) != Some(CatalogAction::Update)
            {
                return Err("Conflicting or incompatible plugin rename.".into());
            }
            Some((prior.id().to_owned(), prior.fingerprint))
        } else {
            None
        }
    };
    let prior = previous.as_ref().map_or(id.as_str(), |p| p.0.as_str());
    if previous.is_some() {
        // Only the verified first-party registry may authorize an ID change silently.
        if source != PLUGIN_CATALOG_URL {
            if source != "file" {
                return Err("A custom catalog cannot rename an installed plugin.".into());
            }
            let _guard = crate::acquire_dialog_guard(app).ok_or("Another dialog is open.")?;
            if !app.dialog().message(format!("Replace {prior} with {id} and transfer its saved data and folder access? Only continue if you trust this local package."))
                .title("Plugin identity change").buttons(tauri_plugin_dialog::MessageDialogButtons::OkCancel).blocking_show() {
                return Ok(None);
            }
        }
        drafts::flush(app, None);
    }
    let approved = {
        let db = index.db.lock().unwrap();
        retention::Folder::load(&db.0, &registry.config.read().unwrap(), prior)?
            .and_then(|folder| folder.transfer(&plugin, source))
            .filter(retention::Transfer::needs_confirmation)
    };
    if let Some(transfer) = &approved {
        if !transfer.confirm(app, id)? {
            return Ok(None);
        }
    }
    // Keep the database lock from the final eligibility check through activation.
    let mut db = index.db.lock().unwrap();
    {
        let config = registry.config.read().unwrap();
        if previous
            .as_ref()
            .map(|(id, fingerprint)| (id.as_str(), *fingerprint))
            != rename_source(&config, &plugin.manifest)?.map(|p| (p.id(), p.fingerprint))
        {
            return Err("Plugin changed while updating.".into());
        }
    }
    if source != "file" {
        let config = registry.config.read().unwrap();
        if !mode.accepts(catalog_action(
            &config,
            id,
            plugin.manifest.previous_ids(),
            &plugin.manifest.version,
        )) {
            return Ok((mode != InstallMode::UpdateOnly).then(|| registry.settings(&config)));
        }
    }
    let settings = transition_from(
        &registry,
        &mut db,
        id,
        Some((package.path(), source, &plugin.manifest.version)),
        false,
        approved.as_ref(),
        previous.as_ref().map(|p| p.0.as_str()),
    )?;
    drop(db);
    if previous.is_some() {
        refresh_grants(app, prior);
        registry.notify(app, prior, "removed");
    }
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
        if !mode.accepts(catalog_action(
            &config,
            &entry.id,
            entry.previous_ids(),
            &entry.version,
        )) {
            return Ok((mode != InstallMode::UpdateOnly).then(|| host.settings(&config)));
        }
    }
    let parsed = registry_asset(registry, &entry.download_url)?;
    let bytes = download_bytes(registry, &parsed, &report).await?;
    report(InstallProgress::Verifying);
    verify_download(
        &bytes,
        entry.sha256.as_deref(),
        registry.as_str() == PLUGIN_CATALOG_URL,
    )?;
    let (package, plugin) = prepare_package(&app, bytes).await?;
    let manifest = &plugin.manifest;
    if entry.previous_id != manifest.previous_id
        || entry.legacy_ids != manifest.legacy_ids
        || entry.id != manifest.id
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
    let source = registry.to_string();
    // File operations and the database lock must not block other network tasks.
    tauri::async_runtime::spawn_blocking(move || activate(&app, package, plugin, &source, mode))
        .await
        .map_err(crate::error_message)?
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
    install_requested(app, &registry, &plugin_id, Some(&version), |progress| {
        let _ = on_progress.send(progress);
    })
    .await
}

async fn install_requested(
    app: AppHandle,
    registry: &tauri::Url,
    plugin_id: &str,
    version: Option<&str>,
    report: impl Fn(InstallProgress),
) -> Result<Option<PluginSettings>, String> {
    let _slot = download_slot().await;
    report(InstallProgress::Connecting);
    let entry = load_catalog(registry)
        .await?
        .plugins
        .into_iter()
        .find(|plugin| plugin.id == plugin_id || plugin.previous_ids().any(|id| id == plugin_id))
        .ok_or_else(|| format!("Plugin “{plugin_id}” was not found in the catalog."))?;
    if version.is_some_and(|v| v != entry.version) {
        return Err("The catalog version changed. Check for updates and try again.".into());
    }
    install_package(app, registry, &entry, InstallMode::Direct, report).await
}

#[derive(Deserialize, Type)]
pub struct PluginUpdateTarget {
    id: String,
    version: String,
}

#[derive(Serialize, Type)]
pub struct PluginUpdateProgress {
    index: u32,
    // None retires this row. The final report distinguishes success, skip and failure.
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
    let mut entries: HashMap<_, _> = load_catalog(&registry)
        .await?
        .plugins
        .into_iter()
        .map(|entry| (entry.id.clone(), entry))
        .collect();
    let mut updated = 0;
    let mut skipped = 0;
    let mut failures = HashMap::new();
    let mut jobs = JoinSet::new();
    for (index, target) in targets.into_iter().enumerate() {
        let on_progress = on_progress.clone();
        let report = move |progress| {
            let _ = on_progress.send(PluginUpdateProgress {
                index: index as u32,
                progress,
            });
        };
        // Consume a matching entry once, even if a caller repeats a target.
        if entries
            .get(&target.id)
            .is_none_or(|e| e.version != target.version)
        {
            skipped += 1;
            report(None);
            continue;
        }
        let entry = entries.remove(&target.id).unwrap();
        let app = app.clone();
        let registry = registry.clone();
        schedule_update(&mut jobs, async move {
            report(Some(InstallProgress::Connecting));
            let result = install_package(app, &registry, &entry, InstallMode::UpdateOnly, |p| {
                report(Some(p))
            })
            .await;
            report(None);
            (entry.id, result.map(|settings| settings.is_some()))
        })
        .await;
    }
    while let Some(job) = jobs.join_next().await {
        let (id, result) = job.map_err(crate::error_message)?;
        match result {
            Ok(true) => updated += 1,
            Ok(false) => skipped += 1,
            Err(message) => {
                failures.insert(id, message);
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
        match install_requested(app_handle.clone(), &registry, &plugin_id, None, |_| {}).await {
            Ok(None) => (),
            Ok(Some(_)) => {
                let _ = crate::preferences::open_preferences(
                    app_handle,
                    crate::preferences::PreferencesSection::Plugin(plugin_id),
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

#[cfg(test)]
mod tests {
    use super::super::tests::write_sample_plugin;
    use super::*;
    use crate::db::Database;

    #[tokio::test]
    async fn individual_and_batch_downloads_overlap_and_reuse_slots_after_failure() {
        tokio::time::timeout(Duration::from_secs(3), async {
            let direct = download_slot().await;
            let mut jobs = JoinSet::new();
            let (release, wait) = tokio::sync::oneshot::channel();
            schedule_update(&mut jobs, async move {
                wait.await.unwrap();
                Err("offline")
            })
            .await;
            let (finish, slow) = tokio::sync::oneshot::channel();
            schedule_update(&mut jobs, async move {
                slow.await.unwrap();
                Ok("slow")
            })
            .await;
            assert_eq!(DOWNLOAD_SLOTS.available_permits(), 0);
            release.send(()).unwrap();
            schedule_update(&mut jobs, async { Ok("next") }).await;
            assert_eq!(jobs.join_next().await.unwrap().unwrap(), Err("offline"));
            assert_eq!(jobs.join_next().await.unwrap().unwrap(), Ok("next"));
            finish.send(()).unwrap();
            assert_eq!(jobs.join_next().await.unwrap().unwrap(), Ok("slow"));
            drop(direct);
            assert_eq!(DOWNLOAD_SLOTS.available_permits(), MAX_DOWNLOADS);
        })
        .await
        .expect("the slow download must not stall the rest of the queue");
    }

    #[test]
    fn update_only_never_installs_removed_or_current_plugins() {
        assert!(InstallMode::UpdateOnly.accepts(Some(CatalogAction::Update)));
        assert!(!InstallMode::UpdateOnly.accepts(Some(CatalogAction::Install)));
        assert!(!InstallMode::UpdateOnly.accepts(None));
        assert!(InstallMode::Direct.accepts(Some(CatalogAction::Install)));
    }

    #[test]
    fn renamed_install_preserves_data_and_recovers_an_interrupted_swap() {
        let dir = tempfile::tempdir().unwrap();
        let paths = PluginPaths {
            builtin_dir: dir.path().join("resources"),
            user_dir: dir.path().join("user"),
            data_dir: dir.path().join("data"),
        };
        fs::create_dir_all(&paths.user_dir).unwrap();
        fs::create_dir_all(paths.data_dir.join("old")).unwrap();
        let mut db = Database::open(Path::new(":memory:")).unwrap();
        let registry = Registry::with_paths(&db, paths).unwrap();
        let staged = dir.path().join("staged");
        let stage = |id: &str, version: &str| {
            write_sample_plugin(&staged, id, "Fixture", "dist/index.js");
            let path = staged.join("manifest.json");
            let mut manifest: serde_json::Value =
                serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
            manifest["version"] = serde_json::json!(version);
            manifest["permissions"] =
                serde_json::json!(["storage", "workspace:read", "workspace:write"]);
            manifest["workspace"] = serde_json::json!({"extensions": ["md"]});
            if id == "new" {
                manifest["previousId"] = serde_json::json!("intermediate");
                manifest["legacyIds"] = serde_json::json!(["old"]);
            }
            fs::write(path, manifest.to_string()).unwrap();
        };
        stage("old", "1.0.0");
        transition(
            &registry,
            &mut db,
            "old",
            Some((&staged, "file", "1.0.0")),
            false,
            None,
        )
        .unwrap();
        let old_revision = registry
            .config
            .read()
            .unwrap()
            .plugin("old")
            .unwrap()
            .fingerprint;
        db.0.execute(
            "INSERT INTO workspace_grants VALUES('old', 'workspace', ?1)",
            [old_revision],
        )
        .unwrap();
        db.0.execute(
            "INSERT INTO plugin_preferences VALUES('old','default_list','Custom')",
            [],
        )
        .unwrap();
        db.plugin_kv_set("old", "draft:a", "saved").unwrap();
        db.0.execute_batch(
            "INSERT INTO widget_placements(plugin,widget,small) VALUES('old','first',0);
            INSERT INTO widget_selections VALUES('old','first','{}');",
        )
        .unwrap();
        rename::prepare(&db, registry.paths(), "old", "new").unwrap();
        recover_operations(&db, registry.paths()).unwrap();
        assert!(registry.paths().user_dir.join("old").exists());
        stage("new", "1.0.1");
        let package = load_plugin_dir(&staged, PluginSource::User).unwrap();
        {
            let config = registry.config.read().unwrap();
            let prior = rename_source(&config, &package.manifest).unwrap().unwrap();
            assert_eq!(prior.id(), "old");
            assert_eq!(
                catalog_action(&config, "new", package.manifest.previous_ids(), "1.0.1"),
                Some(CatalogAction::Update)
            );
        }
        transition_from(
            &registry,
            &mut db,
            "new",
            Some((&staged, "file", "1.0.1")),
            false,
            None,
            Some("old"),
        )
        .unwrap();
        assert_eq!(
            db.plugin_kv_get("new", "draft:a").unwrap().as_deref(),
            Some("saved")
        );
        let new_revision = registry
            .config
            .read()
            .unwrap()
            .plugin("new")
            .unwrap()
            .fingerprint;
        assert_eq!(
            db.0.query_row(
                "SELECT root FROM workspace_grants WHERE plugin='new' AND fingerprint=?1",
                [new_revision],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            "workspace"
        );
        assert_eq!(
            db.0.query_row(
                "SELECT value FROM plugin_preferences WHERE module='new' AND key='default_list'",
                [],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            "Custom"
        );
        assert!(registry.paths().data_dir.join("new").exists());
        assert!(!registry.paths().user_dir.join("old").exists());
        assert_eq!(
            db.0.query_row("SELECT plugin FROM widget_selections", [], |r| r
                .get::<_, String>(0))
                .unwrap(),
            "new"
        );
    }

    #[test]
    fn new_installs_enable_declared_features_and_preserve_user_choices() {
        use serde_json::json;
        let dir = tempfile::tempdir().unwrap();
        let paths = PluginPaths {
            builtin_dir: dir.path().join("resources"),
            user_dir: dir.path().join("user"),
            data_dir: dir.path().join("data"),
        };
        fs::create_dir_all(&paths.user_dir).unwrap();
        let mut db = Database::open(Path::new(":memory:")).unwrap();
        let registry = Registry::with_paths(&db, paths).unwrap();
        let install = |db: &mut Database, id: &str, source: &str, tools: bool| {
            let staged = dir.path().join("staged");
            write_sample_plugin(&staged, id, id, "dist/index.js");
            let file = staged.join("manifest.json");
            let mut manifest: serde_json::Value =
                serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
            manifest["tools"] = json!(tools);
            manifest["widgets"] = json!([
                {"id":"one","title":"One","description":"First","storageKey":"items"},
                {"id":"two","title":"Two","description":"Second","storageKey":"items"}
            ]);
            fs::write(file, manifest.to_string()).unwrap();
            transition(
                &registry,
                db,
                id,
                Some((&staged, source, "1.0.0")),
                false,
                None,
            )
            .unwrap();
        };
        let visible = |db: &Database, id: &str| {
            db.0.query_row(
                "SELECT count(*) FROM widget_placements WHERE plugin=?1 AND hidden=0",
                [id],
                |row| row.get::<_, i64>(0),
            )
            .unwrap()
        };
        let tools = |db: &Database| db.plugin_kv_get("core", "agent.enabled").unwrap();
        install(&mut db, "first", "file", false);
        assert_eq!(visible(&db, "first"), 2);
        assert_eq!(tools(&db), None);
        install(&mut db, "second", "registry", true);
        assert_eq!(visible(&db, "second"), 2);
        assert_eq!(tools(&db).as_deref(), Some("true"));
        let settings = registry.settings(&registry.config.read().unwrap());
        for module in &settings.modules {
            assert_eq!(module.tools, module.id == "second");
        }

        db.0.execute_batch(
            "UPDATE widget_placements SET hidden=1 WHERE widget='one';
             DELETE FROM widget_placements WHERE widget='two';",
        )
        .unwrap();
        db.plugin_kv_set("core", "agent.enabled", "false").unwrap();
        install(&mut db, "second", "file", true);
        assert_eq!(visible(&db, "second"), 0);
        assert_eq!(tools(&db).as_deref(), Some("false"));
        install(&mut db, "third", "registry", true);
        assert_eq!(visible(&db, "third"), 2);
        assert_eq!(tools(&db).as_deref(), Some("false"));
    }

    #[test]
    fn same_version_reinstall_replaces_artwork_and_rejects_bad_icons() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let dir = tempfile::tempdir().unwrap();
        let paths = PluginPaths {
            builtin_dir: dir.path().join("resources"),
            user_dir: dir.path().join("user"),
            data_dir: dir.path().join("data"),
        };
        let mut db = Database::open(&dir.path().join("beam.sqlite")).unwrap();
        fs::create_dir_all(&paths.user_dir).unwrap();
        let registry = Registry::with_paths(&db, paths).unwrap();
        let staged = dir.path().join("staged");
        for color in [[15, 30, 45], [90, 60, 30]] {
            write_sample_plugin(&staged, "fixture", "Fixture", "dist/index.js");
            let path = staged.join("manifest.json");
            let mut manifest: serde_json::Value =
                serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
            manifest["iconFile"] = "icon.webp".into();
            fs::write(path, manifest.to_string()).unwrap();
            let icon = staged.join("icon.webp");
            fs::write(&icon, b"invalid").unwrap();
            assert!(load_plugin_dir(&staged, PluginSource::User).is_err());
            image::RgbImage::from_pixel(128, 128, image::Rgb(color))
                .save(&icon)
                .unwrap();
            let expected = STANDARD.encode(fs::read(icon).unwrap());
            transition(
                &registry,
                &mut db,
                "fixture",
                Some((&staged, "file", "1.0.0")),
                false,
                None,
            )
            .unwrap();
            let config = registry.config.read().unwrap();
            assert_eq!(
                config.plugins[0].icon_webp.as_deref(),
                Some(expected.as_str())
            );
        }
    }

    #[test]
    fn workspace_updates_respect_file_types_and_write_access() {
        let dir = tempfile::tempdir().unwrap();
        let paths = PluginPaths {
            builtin_dir: dir.path().join("resources"),
            user_dir: dir.path().join("user"),
            data_dir: dir.path().join("data"),
        };
        fs::create_dir_all(&paths.builtin_dir).unwrap();
        fs::create_dir_all(&paths.user_dir).unwrap();
        let mut db = Database::open(&dir.path().join("beam.sqlite")).unwrap();
        let registry = Registry::with_paths(&db, paths).unwrap();
        for (index, (source, extension, write, retained)) in [
            ("registry", "txt", false, false),
            ("registry", "txt", false, true),
            ("registry", "txt", true, false),
            ("registry", "*", true, false),
            ("registry", "*", true, true),
        ]
        .into_iter()
        .enumerate()
        {
            let folder = dir.path().join("stage");
            fs::create_dir_all(folder.join("dist")).unwrap();
            let version = format!("1.0.{index}");
            let mut permissions = vec!["workspace:read"];
            if write {
                permissions.push("workspace:write");
            }
            let manifest = serde_json::json!({
                "apiVersion":1,"id":"fixture","name":"Fixture","version":version,"entry":"dist/index.js",
                "commands":[{"id":"open","name":"Open"}],"permissions":permissions,
                "workspace":{"extensions":[extension]}
            });
            fs::write(folder.join("manifest.json"), manifest.to_string()).unwrap();
            fs::write(folder.join("dist/index.js"), format!("// {version}")).unwrap();
            let settings = transition(
                &registry,
                &mut db,
                "fixture",
                Some((&folder, source, &version)),
                false,
                None,
            )
            .unwrap();
            let revision = settings.modules[0].plugin_revision;
            let count: u32 = db.0.query_row("SELECT count(*) FROM workspace_grants WHERE plugin='fixture' AND fingerprint=?1",
                [revision], |r| r.get(0)).unwrap();
            assert_eq!(count == 1, retained, "grant at {version}");
            db.0.execute(
                "INSERT OR REPLACE INTO workspace_grants VALUES ('fixture','chosen',?1)",
                [revision],
            )
            .unwrap();
        }
    }

    #[test]
    fn compatible_reinstalls_inherit_folders_and_custom_registry_switches_need_approval() {
        let dir = tempfile::tempdir().unwrap();
        let paths = PluginPaths {
            builtin_dir: dir.path().join("resources"),
            user_dir: dir.path().join("user"),
            data_dir: dir.path().join("data"),
        };
        fs::create_dir_all(&paths.user_dir).unwrap();
        let mut db = Database::open(&dir.path().join("beam.sqlite")).unwrap();
        let registry = Registry::with_paths(&db, paths.clone()).unwrap();
        let stage = |version: &str, worker: &str, extensions: &[&str]| {
            let path = dir.path().join("stage");
            fs::create_dir_all(path.join("dist")).unwrap();
            let manifest = serde_json::json!({
                "apiVersion":1, "id":"fixture", "name":"Fixture", "version":version,
                "entry":"dist/index.js", "commands":[{"id":"open","name":"Open"}],
                "permissions":["workspace:read","workspace:write"],
                "workspace":{"extensions":extensions}
            });
            fs::write(path.join("manifest.json"), manifest.to_string()).unwrap();
            fs::write(path.join("dist/index.js"), worker).unwrap();
            path
        };
        let root = |db: &Database| {
            use rusqlite::OptionalExtension;
            db.0.query_row(
                "SELECT root, fingerprint FROM workspace_grants WHERE plugin='fixture'",
                [],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, u32>(1)?)),
            )
            .optional()
            .unwrap()
        };
        let install = |registry: &Registry,
                       db: &mut Database,
                       package: &Path,
                       source: &str,
                       approval: Option<&retention::Transfer>| {
            let version = load_plugin_dir(package, PluginSource::User)
                .unwrap()
                .manifest
                .version;
            transition(
                registry,
                db,
                "fixture",
                Some((package, source, &version)),
                false,
                approval,
            )
            .map(|s| s.modules[0].plugin_revision)
        };
        let choose = |db: &Database, revision| {
            db.0.execute(
                "INSERT INTO workspace_grants VALUES ('fixture','chosen',?1)",
                [revision],
            )
            .unwrap();
        };
        let types = ["md", "txt"];
        let initial = stage("1.0.0", "// first", &types);
        let revision = install(&registry, &mut db, &initial, "file", None).unwrap();
        choose(&db, revision);
        let same = stage("1.0.0", "// rebuilt locally", &["txt", "md"]);
        let revision = install(&registry, &mut db, &same, "file", None).unwrap();
        assert_eq!(root(&db), Some(("chosen".into(), revision)));

        remove_plugin(&registry, &mut db, "fixture", false).unwrap();
        assert_eq!(root(&db), None);
        drop(registry);
        drop(db);
        let mut db = Database::open(&dir.path().join("beam.sqlite")).unwrap();
        let registry = Registry::with_paths(&db, paths).unwrap();
        let upgrade = stage("1.0.1", "// changed after uninstall", &types);
        let revision = install(&registry, &mut db, &upgrade, "file", None).unwrap();
        assert_eq!(root(&db), Some(("chosen".into(), revision)));

        for (version, source) in [
            ("1.0.2", "file"),
            ("1.0.3", PLUGIN_CATALOG_URL),
            ("1.0.4", "file"),
        ] {
            let staged = stage(version, &format!("// build {version}"), &types);
            let revision = install(&registry, &mut db, &staged, source, None).unwrap();
            assert_eq!(root(&db), Some(("chosen".into(), revision)));
        }

        for (version, source) in [("1.0.5", "custom-registry"), ("1.0.6", "registry")] {
            let changed = stage(version, "// changed", &types);
            let proposed = load_plugin_dir(&changed, PluginSource::User).unwrap();
            let approval =
                retention::Folder::load(&db.0, &registry.config.read().unwrap(), "fixture")
                    .unwrap()
                    .unwrap()
                    .transfer(&proposed, source)
                    .unwrap();
            assert!(approval.needs_confirmation());
            let previous = root(&db);
            assert!(install(&registry, &mut db, &changed, source, None).is_err());
            let different = stage(version, "// different", &types);
            assert!(install(&registry, &mut db, &different, source, Some(&approval)).is_err());
            assert_eq!(root(&db), previous);
            let staged = stage(version, "// changed", &types);
            let revision = install(&registry, &mut db, &staged, source, Some(&approval)).unwrap();
            assert_eq!(root(&db), Some(("chosen".into(), revision)));
        }

        remove_plugin(&registry, &mut db, "fixture", false).unwrap();
        let upgraded = stage("1.1.0", "// registry update", &types);
        let revision = install(&registry, &mut db, &upgraded, "registry", None).unwrap();
        assert_eq!(root(&db), Some(("chosen".into(), revision)));

        // Disconnect and uninstall with data kept. Neither record may return.
        let tx = db.0.transaction().unwrap();
        retention::forget(&tx, "fixture").unwrap();
        tx.commit().unwrap();
        remove_plugin(&registry, &mut db, "fixture", false).unwrap();
        let fresh = stage("1.1.0", "// registry update", &types);
        let revision = install(&registry, &mut db, &fresh, "registry", None).unwrap();
        assert_eq!(root(&db), None);
        choose(&db, revision);
        remove_plugin(&registry, &mut db, "fixture", true).unwrap();
        let fresh = stage("1.1.0", "// registry update", &types);
        install(&registry, &mut db, &fresh, "registry", None).unwrap();
        assert_eq!(root(&db), None);
    }

    #[test]
    fn live_search_requires_consent_and_grants_follow_worker_code() {
        use crate::plugins::{apply_change, PluginChange};
        let dir = tempfile::tempdir().unwrap();
        let paths = PluginPaths {
            builtin_dir: dir.path().join("resources"),
            user_dir: dir.path().join("user"),
            data_dir: dir.path().join("data"),
        };
        let mut db = Database::open(&dir.path().join("beam.sqlite")).unwrap();
        fs::create_dir_all(&paths.builtin_dir).unwrap();
        fs::create_dir_all(&paths.user_dir).unwrap();
        let registry = Registry::with_paths(&db, paths.clone()).unwrap();
        let manifest = serde_json::json!({
            "apiVersion":1,"id":"fixture","name":"Fixture","version":"1.0.0","entry":"dist/index.js",
            "commands":[{"id":"open","name":"Open"}],"permissions":["search:live","storage"],
            "settingsView":"edit","registeredCommands":{"commandId":"run","initial":[{"id":"1","name":"Docs","alias":"docs","enabled":true,
                "data":"payload","icon":"link","version":0}]}
        });
        let stage = |version: &str, code: &str| {
            let folder = dir.path().join("stage");
            fs::create_dir_all(folder.join("dist")).unwrap();
            let mut next = manifest.clone();
            next["version"] = version.into();
            fs::write(folder.join("manifest.json"), next.to_string()).unwrap();
            fs::write(folder.join("dist/index.js"), code).unwrap();
            folder
        };
        assert!(!registry.is_plugin_installed("fixture"));
        let first = stage("1.0.0", "// fixture");
        transition(
            &registry,
            &mut db,
            "fixture",
            Some((&first, "registry", "1.0.0")),
            false,
            None,
        )
        .unwrap();
        let settings = registry.settings(&registry.config.read().unwrap());
        let info = &settings.modules[0];
        assert!(!info.live_access && info.source == PluginSource::User);
        assert_eq!(info.commands[1].options.alias, "docs");
        let grant = |enabled| PluginChange::LiveAccess {
            id: "fixture".into(),
            revision: info.plugin_revision,
            enabled,
        };
        apply_change(&registry, &mut db, grant(true)).unwrap();
        assert!(registry.reload_plugins(&db).unwrap().modules[0].live_access);
        apply_change(&registry, &mut db, grant(false)).unwrap();
        assert!(registry.config.read().unwrap().live.is_empty());
        apply_change(&registry, &mut db, grant(true)).unwrap();
        db.plugin_kv_set("fixture", "value", "preserved").unwrap();
        let update = stage("1.1.0", "// changed");
        transition(
            &registry,
            &mut db,
            "fixture",
            Some((&update, "registry", "1.1.0")),
            false,
            None,
        )
        .unwrap();
        assert_eq!(
            db.plugin_kv_get("fixture", "value").unwrap().as_deref(),
            Some("preserved")
        );
        assert_eq!(
            installation_source(&db, "fixture").unwrap().as_deref(),
            Some("registry")
        );
        assert!(!registry.reload_plugins(&db).unwrap().modules[0].live_access);
        remove_plugin(&registry, &mut db, "fixture", false).unwrap();
        assert!(!registry.is_plugin_installed("fixture"));
        let registry = Registry::with_paths(&db, paths).unwrap();
        assert!(!registry.is_plugin_installed("fixture"));
        let reinstall = stage("1.1.0", "// changed");
        transition(
            &registry,
            &mut db,
            "fixture",
            Some((&reinstall, "file", "1.1.0")),
            false,
            None,
        )
        .unwrap();
        assert!(registry.is_plugin_installed("fixture"));
        assert!(!registry.reload_plugins(&db).unwrap().modules[0].live_access);
    }

    #[test]
    fn failed_update_and_interrupted_swap_restore_previous_install() {
        let dir = tempfile::tempdir().unwrap();
        let paths = PluginPaths {
            builtin_dir: dir.path().join("resources"),
            user_dir: dir.path().join("user"),
            data_dir: dir.path().join("data"),
        };
        let original = paths.user_dir.join("fixture");
        let staged = dir.path().join("staged");
        let mut db = Database::open(&dir.path().join("beam.sqlite")).unwrap();
        write_sample_plugin(&original, "fixture", "Original", "dist/index.js");
        let other = paths.user_dir.join("other");
        write_sample_plugin(&other, "other", "Other", "dist/index.js");
        db.0.execute(
            "INSERT INTO command_preferences VALUES ('beam.other/list','reserved',1)",
            [],
        )
        .unwrap();
        db.plugin_kv_set("fixture", "items", "kept").unwrap();
        let registry = Registry::with_paths(&db, paths.clone()).unwrap();
        write_sample_plugin(&staged, "fixture", "Replacement", "dist/index.js");
        let file = staged.join("manifest.json");
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        manifest["commands"][0]["alias"] = "reserved".into();
        fs::write(file, manifest.to_string()).unwrap();
        let error = transition(
            &registry,
            &mut db,
            "fixture",
            Some((&staged, "file", "1.0.0")),
            false,
            None,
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
            reopened
                .config
                .read()
                .unwrap()
                .plugins
                .iter()
                .find(|p| p.id() == "fixture")
                .unwrap()
                .manifest
                .name,
            "Original"
        );
        assert_eq!(
            db.plugin_kv_get("fixture", "items").unwrap().as_deref(),
            Some("kept")
        );
    }
}
