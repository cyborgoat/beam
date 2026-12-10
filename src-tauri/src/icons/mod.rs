#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "windows")]
mod windows;

#[cfg(target_os = "macos")]
use macos as platform;
#[cfg(target_os = "windows")]
use windows as platform;

use std::{
    collections::{HashMap, VecDeque},
    path::Path,
    sync::{Arc, Mutex},
};

use percent_encoding::percent_decode_str;
use tauri::{
    http::{Method, Request, Response, StatusCode},
    AppHandle, Manager,
};

use crate::{core::search::in_scope, index::Index};

const ICON_SIZE: u32 = 48;
const CACHE_LIMIT: usize = 256;

#[derive(Clone, Eq, Hash, PartialEq)]
enum IconSource {
    Path(String),
    #[cfg(target_os = "windows")]
    Packaged(String),
    #[cfg(target_os = "windows")]
    Executable(String),
}

#[derive(Default)]
pub struct ResultIcons {
    cache: Mutex<IconCache>,
}

#[derive(Default)]
struct IconCache {
    bytes: HashMap<IconSource, Arc<[u8]>>,
    order: VecDeque<IconSource>,
}

impl ResultIcons {
    fn icon(&self, app: &AppHandle, path: &str) -> Option<Arc<[u8]>> {
        let index = app.state::<Index>();
        let item = index.db.lock().ok()?.item(path).ok()??;
        if !in_scope(&item, &index.roots.read().ok()?) || !Path::new(path).exists() {
            return None;
        }
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        {
            // Resolve the association afresh. Only the rendered source icon is cached.
            #[cfg(target_os = "macos")]
            let mut sources = platform::source(&item).into_iter();
            #[cfg(target_os = "windows")]
            let mut sources = platform::sources(&item).into_iter();
            sources.find_map(|source| self.render(source))
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        None
    }

    #[cfg(any(target_os = "macos", target_os = "windows"))]
    fn render(&self, source: IconSource) -> Option<Arc<[u8]>> {
        if let Some(icon) = self.cache.lock().ok()?.bytes.get(&source).cloned() {
            return Some(icon);
        }
        let icon: Arc<[u8]> = platform::render(&source)?.into();
        let mut cache = self.cache.lock().ok()?;
        if !cache.bytes.contains_key(&source) {
            if cache.bytes.len() >= CACHE_LIMIT {
                if let Some(oldest) = cache.order.pop_front() {
                    cache.bytes.remove(&oldest);
                }
            }
            cache.order.push_back(source.clone());
            cache.bytes.insert(source, icon.clone());
        }
        Some(icon)
    }
}

pub fn response(app: &AppHandle, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let response = Response::builder().header("Cache-Control", "no-store");
    if request.method() != Method::GET {
        return response
            .status(StatusCode::METHOD_NOT_ALLOWED)
            .body(Vec::new())
            .unwrap();
    }
    let icon = request
        .uri()
        .path()
        .strip_prefix('/')
        .and_then(|path| percent_decode_str(path).decode_utf8().ok())
        .and_then(|path| app.state::<ResultIcons>().icon(app, &path));
    match icon {
        Some(icon) => response
            .header("Content-Type", "image/png")
            .body(icon.to_vec())
            .unwrap(),
        None => response
            .status(StatusCode::NOT_FOUND)
            .body(Vec::new())
            .unwrap(),
    }
}
