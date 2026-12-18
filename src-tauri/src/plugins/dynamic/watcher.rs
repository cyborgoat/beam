use super::*;
pub struct PluginWatch {
    _watcher: Mutex<Box<dyn Watcher + Send>>,
}

impl PluginWatch {
    pub fn start(app: &AppHandle, watch_dir: PathBuf) -> Result<(), String> {
        fs::create_dir_all(&watch_dir).map_err(crate::error_message)?;
        let (tx, rx) = mpsc::channel::<notify::Result<Event>>();
        let mut watcher: Box<dyn Watcher + Send> = match notify::recommended_watcher(tx.clone()) {
            Ok(w) => Box::new(w),
            Err(_) => Box::new(
                PollWatcher::new(
                    tx,
                    NotifyConfig::default().with_poll_interval(PLUGIN_POLL_INTERVAL),
                )
                .map_err(crate::error_message)?,
            ),
        };
        watcher
            .watch(&watch_dir, RecursiveMode::Recursive)
            .map_err(crate::error_message)?;

        let handle = app.clone();
        thread::Builder::new()
            .name("beam-plugin-watch".into())
            .spawn(move || {
                while let Ok(first) = rx.recv() {
                    let mut events = vec![first];
                    let deadline = Instant::now() + PLUGIN_WATCH_DEBOUNCE;
                    loop {
                        let remaining = deadline.saturating_duration_since(Instant::now());
                        if remaining.is_zero() {
                            break;
                        }
                        match rx.recv_timeout(remaining) {
                            Ok(event) => events.push(event),
                            Err(_) => break,
                        }
                    }
                    let index = handle.state::<Index>();
                    let registry = handle.state::<Registry>();
                    let Ok(db) = index.db.lock() else { continue };
                    let changed = events
                        .iter()
                        .map(|event| {
                            event
                                .as_ref()
                                .ok()?
                                .paths
                                .first()?
                                .strip_prefix(&watch_dir)
                                .ok()?
                                .iter()
                                .next()?
                                .to_str()
                                .map(str::to_owned)
                        })
                        .collect::<Option<HashSet<_>>>();
                    let changed = changed.filter(|_| {
                        events
                            .iter()
                            .all(|e| e.as_ref().is_ok_and(|e| e.paths.len() == 1))
                    });
                    let old = registry.config.read().unwrap();
                    let (plugins, errors) =
                        discover_changed(registry.paths(), changed.as_ref(), &old.plugins);
                    let Ok(mut next) =
                        Config::from_snapshot(&db.0, &registry.modules, plugins, errors)
                    else {
                        continue;
                    };
                    let mut ids = HashSet::new();
                    for plugin in old.plugins.iter().chain(next.plugins.iter()) {
                        let id = &plugin.manifest.id;
                        let identity = |c: &Config| {
                            c.plugins
                                .iter()
                                .find(|p| &p.manifest.id == id)
                                .map(|p| (p.source, p.fingerprint))
                        };
                        if identity(&old) != identity(&next) {
                            ids.insert(id.clone());
                        }
                    }
                    if ids.is_empty() && old.plugin_errors == next.plugin_errors {
                        continue;
                    }
                    if let Err(error) = registry.check_discovery(&db.0, &mut next, &old.plugins) {
                        eprintln!("Could not refresh plugin aliases: {error}");
                        continue;
                    }
                    next.revision = old.revision.wrapping_add(1);
                    drop(old);
                    *registry.config.write().unwrap() = next;
                    if ids.is_empty() {
                        registry.notify(&handle, "", "issues");
                    }
                    for id in ids {
                        registry.notify(
                            &handle,
                            &id,
                            if registry.is_plugin_installed(&id) {
                                "changed"
                            } else {
                                "removed"
                            },
                        );
                    }
                }
            })
            .map_err(crate::error_message)?;

        app.manage(Self {
            _watcher: Mutex::new(watcher),
        });
        Ok(())
    }
}
