//! Built-in chat only. The worker resolves navigation IDs to saved destinations.
pub(crate) mod images;
mod public;
pub(crate) use public::validate as validate_source;

use crate::plugins::dynamic::reader_model;
use serde::Serialize;
use specta::Type;
use std::{collections::HashMap, sync::Mutex, time::Duration};
use tauri::{AppHandle, Manager, State, Url, WebviewWindow};
use tokio::sync::{oneshot, Semaphore};

#[derive(Serialize, Type)]
pub struct PageLink {
    label: String,
    url: String,
}

#[derive(Serialize, Type, Default)]
pub struct Page {
    links: Vec<PageLink>,
    title: String,
    text: String,
    truncated: bool,
    model: Option<String>,
}

pub struct Reader {
    requests: Mutex<HashMap<(String, String), Option<oneshot::Sender<()>>>>,
    slots: Semaphore,
}
impl Reader {
    pub(crate) fn new() -> Self {
        Self {
            requests: Mutex::default(),
            slots: Semaphore::new(3),
        }
    }
    pub(crate) async fn run<T>(
        &self,
        label: &str,
        request_id: String,
        task: impl std::future::Future<Output = Result<T, String>>,
    ) -> Result<T, String> {
        let key = (label.to_owned(), request_id);
        let (cancel, stop) = oneshot::channel();
        {
            let mut pending = self.requests.lock().unwrap();
            if pending.len() >= 24 || pending.contains_key(&key) {
                return Err("Reader busy".into());
            }
            pending.insert(key.clone(), Some(cancel));
        }
        let read = async {
            let _permit = self.slots.acquire().await.map_err(|_| "Reader closed")?;
            task.await
        };
        let result = tokio::select! {
            _ = stop => Err("Cancelled".to_owned()),
            result = tokio::time::timeout(Duration::from_secs(10), read) =>
                result.unwrap_or_else(|_| Err("Request timed out".into()))
        };
        self.requests.lock().unwrap().remove(&key);
        result
    }

    fn cancel(&self, label: &str, request_id: String) {
        // Keep the ID reserved until run() unwinds. Otherwise its cleanup
        // could remove the cancellation handle for a newer request.
        if let Some(handle) = self
            .requests
            .lock()
            .unwrap()
            .get_mut(&(label.to_owned(), request_id))
        {
            handle.take();
        }
    }
}

fn chat_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" || window.label().starts_with("editor-") {
        Ok(())
    } else {
        Err("Open Beam AI to use this feature.".into())
    }
}

#[tauri::command]
#[specta::specta]
pub async fn read_page(
    window: WebviewWindow,
    reader: State<'_, Reader>,
    request_id: String,
    scope: String,
    url: String,
    preview_link: bool,
) -> Result<Page, String> {
    chat_window(&window)?;
    let model = reader_model(window.app_handle(), &scope)?;
    let url = Url::parse(&url).map_err(|_| "Invalid URL")?;
    public::validate(&url)?;
    // A suggested link needs confirmation before any network request.
    if preview_link {
        return Ok(Page {
            model: Some(model),
            ..Page::default()
        });
    }
    let result = reader
        .run(window.label(), request_id, public::fetch(url))
        .await;
    reader_model(window.app_handle(), &scope)?;
    result
}

#[tauri::command]
#[specta::specta]
pub fn cancel_page(window: WebviewWindow, reader: State<Reader>, request_id: String) {
    reader.cancel(window.label(), request_id);
}

#[tauri::command]
#[specta::specta]
pub async fn open_source(window: WebviewWindow, app: AppHandle, url: String) -> Result<(), String> {
    chat_window(&window)?;
    let target = Url::parse(&url).map_err(|_| "Invalid source")?;
    public::validate(&target)?;
    crate::open_browser(app, target.to_string()).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn cancellation_is_window_scoped_and_releases_the_request_slot() {
        let reader = Reader::new();
        let (started, ready) = oneshot::channel();
        let work = reader.run("main", "search".into(), async {
            started.send(()).unwrap();
            std::future::pending::<Result<(), String>>().await
        });
        let cancel = async {
            ready.await.unwrap();
            reader.cancel("preferences", "search".into());
            assert!(reader
                .requests
                .lock()
                .unwrap()
                .values()
                .all(Option::is_some));
            reader.cancel("main", "search".into());
            assert_eq!(
                reader
                    .run("main", "search".into(), async { Ok(()) })
                    .await
                    .unwrap_err(),
                "Reader busy"
            );
        };
        let (result, ()) = tokio::join!(work, cancel);
        assert_eq!(result.unwrap_err(), "Cancelled");
        assert!(reader.requests.lock().unwrap().is_empty());
        assert_eq!(reader.slots.available_permits(), 3);
    }
}
