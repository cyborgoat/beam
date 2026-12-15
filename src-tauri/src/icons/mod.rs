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
    #[cfg(target_os = "windows")]
    Resource {
        path: String,
        index: i32,
    },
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

fn push_unique(paths: &mut Vec<String>, candidate: String) {
    if !paths.contains(&candidate) {
        paths.push(candidate);
    }
}

/// Paths that may identify the same indexed item after WebView2 rewrites the URL,
/// including legacy mixed-slash Windows Start Menu paths cached before upgrade.
fn candidate_icon_paths(path: &str) -> Vec<String> {
    let mut paths = vec![path.to_owned()];
    if let Some((drive, _)) = path.split_once(':') {
        if drive.len() == 1 {
            let native = path.replace('/', "\\");
            push_unique(&mut paths, native.clone());
            push_unique(&mut paths, path.replace('\\', "/"));
            const START_MENU_NATIVE: &str = r"\Microsoft\Windows\Start Menu\Programs\";
            const START_MENU_LEGACY: &str = r"\Microsoft/Windows/Start Menu/Programs\";
            if native.contains(START_MENU_NATIVE) {
                push_unique(
                    &mut paths,
                    native.replacen(START_MENU_NATIVE, START_MENU_LEGACY, 1),
                );
            }
        }
    }
    paths
}

#[cfg(any(target_os = "windows", test))]
fn expand_windows_env_with<F>(input: &str, mut lookup: F) -> String
where
    F: FnMut(&str) -> Option<String>,
{
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(start) = rest.find('%') {
        out.push_str(&rest[..start]);
        let after_start = &rest[start + 1..];
        if let Some(end) = after_start.find('%') {
            let var_name = &after_start[..end];
            if !var_name.is_empty() {
                if let Some(val) = lookup(var_name) {
                    out.push_str(&val);
                } else {
                    out.push('%');
                    out.push_str(var_name);
                    out.push('%');
                }
            } else {
                out.push('%');
            }
            rest = &after_start[end + 1..];
        } else {
            out.push_str(&rest[start..]);
            return out;
        }
    }
    out.push_str(rest);
    out
}

#[cfg(target_os = "windows")]
fn expand_windows_env(input: &str) -> String {
    expand_windows_env_with(input, |name| std::env::var(name).ok())
}

fn extract_request_path(uri: &tauri::http::Uri) -> Option<String> {
    if let Some(query) = uri.query() {
        for pair in query.split('&') {
            if let Some(encoded) = pair.strip_prefix("path=") {
                if let Ok(decoded) = percent_decode_str(encoded).decode_utf8() {
                    if !decoded.is_empty() {
                        return Some(decoded.into_owned());
                    }
                }
            }
        }
    }
    uri.path()
        .strip_prefix('/')
        .filter(|segment| !segment.is_empty())
        .and_then(|segment| percent_decode_str(segment).decode_utf8().ok())
        .map(|decoded| decoded.into_owned())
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
        #[cfg(target_os = "windows")]
        let exists = Path::new(&item.path.replace('/', "\\")).exists();
        #[cfg(not(target_os = "windows"))]
        let exists = Path::new(&item.path).exists();
        if !in_scope(&item, &index.roots.read().ok()?) || !exists {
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
    if let Some(key) = request
        .uri()
        .path()
        .trim_start_matches('/')
        .strip_prefix("quicklink-")
    {
        let index = app.state::<Index>();
        let png = index.db.lock().ok().and_then(|db| {
            db.0.query_row(
                "SELECT png FROM quicklink_icons WHERE key=?1",
                [format!("custom:{key}")],
                |row| row.get::<_, Vec<u8>>(0),
            )
            .ok()
        });
        return match png {
            Some(bytes) => response
                .header("Content-Type", "image/png")
                .body(bytes)
                .unwrap(),
            None => response
                .status(StatusCode::NOT_FOUND)
                .body(Vec::new())
                .unwrap(),
        };
    }
    let icon = extract_request_path(request.uri())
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
    use tauri::http::Uri;

    use super::{candidate_icon_paths, expand_windows_env_with, extract_request_path};

    #[test]
    fn windows_webview_paths_keep_native_and_legacy_start_menu_candidates() {
        let candidates =
            candidate_icon_paths("C:/ProgramData/Microsoft/Windows/Start Menu/Programs/App.lnk");
        assert!(candidates.contains(
            &"C:/ProgramData/Microsoft/Windows/Start Menu/Programs/App.lnk".to_owned()
        ));
        assert!(candidates.contains(
            &r"C:\ProgramData\Microsoft\Windows\Start Menu\Programs\App.lnk".to_owned()
        ));
        assert!(candidates.contains(
            &r"C:\ProgramData\Microsoft/Windows/Start Menu/Programs\App.lnk".to_owned()
        ));
    }

    #[test]
    fn query_param_icon_path_preserves_backslashes_and_hash_characters() {
        let uri: Uri =
            "http://beam-icon.localhost/icon?path=C%3A%5CApps%5CC%23%20Pad.lnk&revision=2"
                .parse()
                .unwrap();
        assert_eq!(
            extract_request_path(&uri).as_deref(),
            Some(r"C:\Apps\C# Pad.lnk")
        );
    }

    #[test]
    fn expands_windows_environment_placeholders() {
        let expanded = expand_windows_env_with(
            r"%SystemRoot%\System32\shell32.dll",
            |name| (name == "SystemRoot").then(|| r"C:\Windows".to_owned()),
        );
        assert_eq!(expanded, r"C:\Windows\System32\shell32.dll");
    }

    #[test]
    fn unix_paths_are_unchanged() {
        assert_eq!(
            candidate_icon_paths("/Applications/Calculator.app"),
            vec!["/Applications/Calculator.app".to_owned()]
        );
    }
}
