use crate::error_message;
use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

pub(crate) fn browser_target(query: &str) -> Result<String, String> {
    let query = query.trim();
    if query.is_empty() {
        return Err("Enter text to search the web.".into());
    }
    if query.chars().count() > 256 {
        return Err("Search queries are limited to 256 characters.".into());
    }
    if let Some(url) = normalize_browser_url(query) {
        return Ok(url);
    }
    Ok(format!(
        "https://www.google.com/search?q={}",
        utf8_percent_encode(query, NON_ALPHANUMERIC)
    ))
}

pub(crate) fn normalize_browser_url(query: &str) -> Option<String> {
    let trimmed = query.trim();
    if trimmed.contains(char::is_whitespace) {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        return Some(trimmed.to_owned());
    }
    if trimmed.contains("://") {
        return None;
    }
    looks_like_hostname(trimmed).then(|| format!("https://{trimmed}"))
}

fn looks_like_hostname(value: &str) -> bool {
    let host = value.split(['/', '?', '#']).next().unwrap_or(value);
    let host = host.split_once('@').map_or(host, |(_, rest)| rest);
    let host = host
        .rsplit_once(':')
        .filter(|(_, port)| !port.is_empty() && port.chars().all(|ch| ch.is_ascii_digit()))
        .map_or(host, |(name, _)| name);
    if host.eq_ignore_ascii_case("localhost") {
        return true;
    }
    let mut labels = host.split('.');
    let Some(first) = labels.next() else {
        return false;
    };
    let Some(tld) = labels.next() else {
        return false;
    };
    !first.is_empty()
        && tld.len() >= 2
        && tld.chars().all(|ch| ch.is_ascii_alphabetic())
        && host
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '.' || ch == '-')
}

pub(crate) async fn open_browser(app: AppHandle, url: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.opener()
            .open_url(&url, None::<&str>)
            .map_err(error_message)
    })
    .await
    .map_err(error_message)?
}

#[cfg(test)]
mod tests {
    use super::{browser_target, normalize_browser_url};

    #[test]
    fn browser_target_builds_google_search_and_normalizes_urls() {
        assert!(browser_target("").is_err());
        assert_eq!(
            browser_target("hello world").unwrap(),
            "https://www.google.com/search?q=hello%20world"
        );
        assert_eq!(
            normalize_browser_url("https://example.com/path"),
            Some("https://example.com/path".into())
        );
        assert_eq!(
            normalize_browser_url("example.com"),
            Some("https://example.com".into())
        );
        assert_eq!(normalize_browser_url("not a url"), None);
        assert_eq!(
            browser_target("github.com/x21labs/beam").unwrap(),
            "https://github.com/x21labs/beam"
        );
    }
}
