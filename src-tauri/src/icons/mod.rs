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

/// Paths that may identify the same indexed item after WebView2 rewrites the URL.
///
/// On Windows, `convertFileSrc` encodes `C:\foo\bar.lnk` into
/// `http://beam-icon.localhost/C%3A%5Cfoo%5Cbar.lnk`. WebView2 can normalize the
/// path to forward slashes before the protocol handler sees it, so the decoded
/// request path may be `C:/foo/bar.lnk` while SQLite still stores backslashes.
fn candidate_icon_paths(path: &str) -> Vec<String> {
    let mut paths = vec![path.to_owned()];
    if let Some((drive, _)) = path.split_once(':') {
        if drive.len() == 1 && path.contains('/') {
            let native = path.replace('/', "\\");
            if native != path {
                paths.push(native);
            }
        }
    }
    paths
}

impl ResultIcons {
    fn icon(&self, app: &AppHandle, path: &str) -> Option<Arc<[u8]>> {
        let index = app.state::<Index>();
        let item = {
            let db = index.db.lock().ok()?;
            candidate_icon_paths(path)
                .into_iter()
                .find_map(|candidate| db.item(&candidate).ok().flatten())?
        };
        if !in_scope(&item, &index.roots.read().ok()?) || !Path::new(&item.path).exists() {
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
    // Windows serves this scheme as http(s)://beam-icon.localhost, a different
    // origin from the launcher page. Allow the image response under CORS.
    let response = Response::builder()
        .header("Cache-Control", "no-store")
        .header("Access-Control-Allow-Origin", "*");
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

#[cfg(test)]
mod tests {
    use super::candidate_icon_paths;

    #[test]
    fn windows_webview_paths_keep_a_native_backslash_candidate() {
        assert_eq!(
            candidate_icon_paths(r"C:\ProgramData\Microsoft\Windows\Start Menu\Programs\App.lnk"),
            vec![r"C:\ProgramData\Microsoft\Windows\Start Menu\Programs\App.lnk".to_owned()]
        );
        assert_eq!(
            candidate_icon_paths("C:/ProgramData/Microsoft/Windows/Start Menu/Programs/App.lnk"),
            vec![
                "C:/ProgramData/Microsoft/Windows/Start Menu/Programs/App.lnk".to_owned(),
                r"C:\ProgramData\Microsoft\Windows\Start Menu\Programs\App.lnk".to_owned(),
            ]
        );
    }

    #[test]
    fn unix_paths_are_unchanged() {
        assert_eq!(
            candidate_icon_paths("/Applications/Calculator.app"),
            vec!["/Applications/Calculator.app".to_owned()]
        );
    }
}
