//! Built-in chat only. The worker resolves navigation IDs to saved destinations.
mod bridge;
mod public;

use crate::plugins::dynamic::reader_model;
use serde::Serialize;
use specta::Type;
use std::{collections::HashMap, sync::Mutex, time::Duration};
use tauri::{AppHandle, Manager, State, Url, WebviewWindow};
use tokio::sync::{oneshot, Semaphore};

#[derive(Serialize, serde::Deserialize, Type)]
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
    document: Option<String>,
    model: Option<String>,
}

impl Page {
    fn text(
        title: String,
        text: String,
        truncated: bool,
        mut links: Vec<PageLink>,
    ) -> Result<Self, String> {
        let text = text.trim();
        let mut budget = 16 * 1024;
        let mut seen = std::collections::HashSet::new();
        links.retain_mut(|link| {
            let Ok(url) = Url::parse(&link.url) else {
                return false;
            };
            if public::validate(&url).is_err() || link.url.len() > 2048 || seen.len() >= 40 {
                return false;
            }
            link.label = link
                .label
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .chars()
                .take(100)
                .collect();
            let bytes = link.label.len() + link.url.len();
            if link.label.is_empty() || bytes > budget || !seen.insert(link.url.clone()) {
                return false;
            }
            budget -= bytes;
            true
        });
        if text.is_empty() && links.is_empty() {
            return Err("No readable text".into());
        }
        let end = text.floor_char_boundary(64 * 1024);
        Ok(Self {
            links,
            title: title.trim().chars().take(200).collect(),
            text: text[..end].into(),
            truncated: truncated || end < text.len(),
            document: None,
            model: None,
        })
    }
}

pub struct Reader {
    bridge: bridge::Bridge,
    requests: Mutex<HashMap<(String, String), oneshot::Sender<()>>>,
    slots: Semaphore,
}
impl Reader {
    pub(crate) fn new() -> Self {
        Self {
            bridge: bridge::Bridge::new(),
            requests: Mutex::default(),
            slots: Semaphore::new(3),
        }
    }
    fn private(&self, url: &Url) -> bool {
        self.bridge.private(url)
    }
    async fn read(
        &self,
        url: Url,
        document: Option<String>,
        model: String,
        preview_link: bool,
    ) -> Result<Page, String> {
        let _permit = self.slots.acquire().await.map_err(|_| "Reader closed")?;
        if self.private(&url) {
            let preview = document.is_none();
            let reply = self.bridge.query(&url, document).await?;
            if preview {
                let doc = reply.document.ok_or("Tab changed")?;
                return Ok(Page {
                    title: reply.title.chars().take(200).collect(),
                    model: Some(model),
                    document: Some(doc),
                    ..Page::default()
                });
            }
            return Page::text(reply.title, reply.text, reply.truncated, reply.links);
        }
        if document.is_some() {
            return Err("Browser access changed".into());
        }
        // Let the host confirm a suggested link before any public request.
        if preview_link {
            return Ok(Page {
                model: Some(model),
                ..Page::default()
            });
        }
        public::fetch(self, url).await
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
    document: Option<String>,
    preview_link: bool,
) -> Result<Page, String> {
    chat_window(&window)?;
    let model = reader_model(window.app_handle(), &scope)?;
    let url = Url::parse(&url).map_err(|_| "Invalid URL")?;
    public::validate(&url)?;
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
        result = tokio::time::timeout(Duration::from_secs(10), reader.read(url, document, model, preview_link)) =>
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
pub fn reader_settings(
    window: WebviewWindow,
    reader: State<Reader>,
    remove: Option<String>,
) -> Result<bridge::Status, String> {
    if window.label() != "preferences" {
        return Err("Open Settings to manage browser access".into());
    }
    reader.bridge.settings(remove)
}

#[tauri::command]
#[specta::specta]
pub async fn open_source(window: WebviewWindow, app: AppHandle, url: String) -> Result<(), String> {
    chat_window(&window)?;
    let target = Url::parse(&url).map_err(|_| "Invalid source")?;
    public::validate(&target)?;
    crate::open_browser(app, target.to_string()).await
}
