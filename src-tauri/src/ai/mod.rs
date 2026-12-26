//! Built-in chat only. The worker resolves navigation IDs to saved destinations.
mod public;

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
    requests: Mutex<HashMap<(String, String), oneshot::Sender<()>>>,
    slots: Semaphore,
}
impl Reader {
    pub(crate) fn new() -> Self {
        Self {
            requests: Mutex::default(),
            slots: Semaphore::new(3),
        }
    }
    async fn read(&self, url: Url) -> Result<Page, String> {
        let _permit = self.slots.acquire().await.map_err(|_| "Reader closed")?;
        public::fetch(url).await
    }
}

fn chat_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" || window.label().starts_with("editor-") {
        Ok(())
    } else {
        Err("Open Beam AI to read a page".into())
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
    let key = (window.label().to_owned(), request_id);
    let (cancel, stop) = oneshot::channel();
    {
        let mut pending = reader.requests.lock().unwrap();
        if pending.len() >= 24 || pending.contains_key(&key) {
            return Err("Reader busy".into());
        }
        pending.insert(key.clone(), cancel);
    }
    let result = tokio::select! {
        _ = stop => Err("Cancelled".to_owned()),
        result = tokio::time::timeout(Duration::from_secs(10), reader.read(url)) =>
            result.unwrap_or_else(|_| Err("Page timed out".into()))
    };
    reader.requests.lock().unwrap().remove(&key);
    reader_model(window.app_handle(), &scope)?;
    result
}

#[tauri::command]
#[specta::specta]
pub fn cancel_page(window: WebviewWindow, reader: State<Reader>, request_id: String) {
    reader
        .requests
        .lock()
        .unwrap()
        .remove(&(window.label().to_owned(), request_id));
}

#[tauri::command]
#[specta::specta]
pub async fn open_source(window: WebviewWindow, app: AppHandle, url: String) -> Result<(), String> {
    chat_window(&window)?;
    let target = Url::parse(&url).map_err(|_| "Invalid source")?;
    public::validate(&target)?;
    crate::open_browser(app, target.to_string()).await
}
