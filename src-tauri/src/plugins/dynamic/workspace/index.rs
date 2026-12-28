use super::*;
impl Workspace {
    pub(super) fn watch(&mut self, app: AppHandle, plugin_id: String) {
        let scope = self.scope.clone();
        let stale = self.stale.clone();
        if let Ok(mut watcher) =
            notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
                if event.is_ok_and(|ev| {
                    !ev.kind.is_access()
                        && ev
                            .paths
                            .iter()
                            .any(|path| scope.allows(path) || path.is_dir() || !path.exists())
                }) {
                    stale.store(true, Ordering::Release);
                    notify_views(&app, &plugin_id);
                }
            })
        {
            if watcher.watch(&self.root, RecursiveMode::Recursive).is_ok() {
                self.watcher = Some(watcher)
            }
        }
    }
    pub(super) fn scan(&mut self) -> Result<(), String> {
        check(&self.root, &self.root)?;
        self.stale.store(false, Ordering::Release);
        let mut previous = std::mem::take(&mut self.files);
        self.dirs.clear();
        self.warning = false;
        for entry in walkdir::WalkDir::new(&self.root)
            .follow_links(false)
            .into_iter()
            .filter_entry(|e| e.metadata().is_ok_and(|m| !symlink(&m)))
        {
            let Ok(entry) = entry else {
                self.warning = true;
                continue;
            };
            let path = entry.path();
            let Some(relative) = path.strip_prefix(&self.root).ok().and_then(Path::to_str) else {
                continue;
            };
            if entry.file_type().is_dir() {
                self.dirs.push(relative.to_owned());
                continue;
            }
            if !entry.file_type().is_file() || !self.scope.allows(path) {
                continue;
            }
            let Ok(meta) = entry.metadata() else { continue };
            let modified = meta.modified().unwrap_or(UNIX_EPOCH);
            let len = meta.len();
            let id = digest(path.as_os_str().as_encoded_bytes());
            let record = previous
                .remove(&id)
                .filter(|old| old.modified == modified && old.len == len)
                .unwrap_or_else(|| {
                    if !markdown(path) || len > LIMIT {
                        return Entry {
                            relative: relative.to_owned(),
                            revision: Some(metadata_revision(&meta)),
                            modified,
                            len,
                            search: String::new(),
                            tags: vec![],
                            metadata_error: None,
                            problem: markdown(path)
                                .then(|| "Over 256 KiB. Open in the default editor.".into()),
                        };
                    }
                    let mut revision = None;
                    let (search, tags, metadata_error, problem) = match read(&self.root, path) {
                        Ok(text) => {
                            revision = Some(digest(text.as_bytes()));
                            match Document::parse(&text) {
                                Ok(doc) => (doc.body.to_lowercase(), doc.tags, None, None),
                                Err(error) => (text.to_lowercase(), vec![], Some(error), None),
                            }
                        }
                        Err(e) => (String::new(), vec![], None, Some(e)),
                    };
                    Entry {
                        relative: relative.to_owned(),
                        revision,
                        modified,
                        len,
                        search,
                        tags,
                        metadata_error,
                        problem,
                    }
                });
            self.files.insert(id, record);
        }
        self.dirs.sort();
        Ok(())
    }
    pub(super) fn matches(&self, query: &str) -> Vec<(&String, &Entry)> {
        let query = query.to_lowercase();
        let mut files: Vec<_> = self
            .files
            .iter()
            .filter(|(_, e)| {
                let path = e.relative.to_lowercase();
                path == query
                    || query.split_whitespace().all(|term| {
                        if let Some(tag) = term.strip_prefix('#').filter(|v| !v.is_empty()) {
                            return e
                                .tags
                                .iter()
                                .any(|value| value.to_lowercase().contains(tag));
                        }
                        path.contains(term)
                            || e.search.contains(term)
                            || e.tags.iter().any(|tag| tag.to_lowercase().contains(term))
                    })
            })
            .collect();
        files.sort_by_key(|(_, e)| std::cmp::Reverse(e.modified));
        files
    }
}
