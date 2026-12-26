use super::{Page, PageLink};
use std::net::{IpAddr, SocketAddr};
use tauri::Url;

const MAX_BODY: usize = 2 * 1024 * 1024;
const BLOCKED: &str = "Only public HTTPS pages can be read";

pub(super) fn validate(url: &Url) -> Result<(), String> {
    let host = url.host_str().unwrap_or("").trim_end_matches('.');
    if url.scheme() != "https"
        || url.port().is_some()
        || url.password().is_some()
        || !url.username().is_empty()
        || url.as_str().len() > 8192
        || url.host_str() != Some(host)
        || !host.contains('.')
        || ["local", "localhost", "internal", "home.arpa", "onion"]
            .iter()
            .any(|suffix| host == *suffix || host.ends_with(&format!(".{suffix}")))
        || host.parse::<IpAddr>().is_ok_and(|ip| !public_ip(ip))
    {
        return Err(BLOCKED.into());
    }
    Ok(())
}

fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => !matches!(
            ip.octets(),
            [0 | 10 | 127 | 224..=255, ..]
                | [100, 64..=127, ..]
                | [169, 254, ..]
                | [172, 16..=31, ..]
                | [192, 0, 0 | 2, ..]
                | [192, 88, 99, ..]
                | [192, 168, ..]
                | [198, 18 | 19, ..]
                | [198, 51, 100, ..]
                | [203, 0, 113, ..]
        ),
        IpAddr::V6(ip) => {
            matches!(ip.segments()[0], 0x2000..=0x3fff)
                && !matches!(
                    ip.segments(),
                    [0x2001, 0..=0x1ff | 0xdb8, ..] | [0x2002, ..] | [0x3fff, ..]
                )
        }
    }
}

impl Page {
    fn text(title: String, text: String, links: Vec<PageLink>) -> Result<Self, String> {
        let text = text.trim();
        if text.is_empty() && links.is_empty() {
            return Err("No readable text".into());
        }
        let end = text.floor_char_boundary(64 * 1024);
        Ok(Self {
            links,
            title: title.trim().chars().take(200).collect(),
            text: text[..end].into(),
            truncated: end < text.len(),
            model: None,
        })
    }
}

fn extract(body: String, url: Url) -> Result<Page, String> {
    let doc = dom_query::Document::from(body.as_str());
    let title = doc.select("title").first().text().to_string();
    doc.select("script, style, noscript, template, iframe, svg, img, audio, video, button, textarea, select, input:not([type=checkbox]), [hidden], [aria-hidden=true], .ad, .ads, .advertisement").remove();
    let base = doc
        .select("base[href]")
        .first()
        .attr("href")
        .and_then(|href| url.join(&href).ok())
        .unwrap_or_else(|| url.clone());
    // Collect destinations before excluding site chrome from the article.
    let mut links = Vec::new();
    let mut budget = 16 * 1024;
    let mut seen = std::collections::HashSet::new();
    for link in doc.select("a[href]").iter() {
        let href = link.attr_or("href", "");
        if href.trim().is_empty() || href.len() > 2048 {
            continue;
        }
        let Ok(target) = base.join(&href) else {
            continue;
        };
        if target == url
            || target.as_str().len() > 2048
            || validate(&target).is_err()
            || seen.contains(&target)
        {
            continue;
        }
        let label = link.attr("aria-label").unwrap_or_else(|| link.text());
        let label: String = label
            .split_whitespace()
            .take(100)
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(100)
            .collect();
        let bytes = label.len() + target.as_str().len();
        if label.is_empty() || bytes > budget {
            continue;
        }
        budget -= bytes;
        links.push(PageLink {
            label,
            url: target.to_string(),
        });
        seen.insert(target);
        if links.len() == 40 {
            break;
        }
    }
    doc.select("nav, footer, aside, [role=navigation], [role=banner]")
        .remove();
    let root = ["main", "[role=main]", "article", "body"]
        .into_iter()
        .find_map(|selector| doc.select(selector).nodes().first().copied())
        .ok_or("No readable text")?;
    // Bound nested markup before Markdown serialization.
    let mut stack = vec![(root, 0)];
    while let Some((node, depth)) = stack.pop() {
        if depth > 96 {
            return Err("Page is too deeply nested".into());
        }
        stack.extend(node.children_it(false).map(|n| (n, depth + 1)));
    }
    // Bound expansion when many short relative links share a long base.
    let mut link_bytes = 0;
    for link in doc.select("a[href]").iter() {
        if link_bytes >= 64 * 1024 {
            link.remove_attr("href");
            continue;
        }
        match base.join(&link.attr_or("href", "")) {
            Ok(mut target) if validate(&target).is_ok() => {
                // Keep exact destinations in the saved link list. Inline
                // markdown should not leak embedded access tokens.
                target.set_query(None);
                target.set_fragment(None);
                link_bytes += target.as_str().len();
                link.set_attr("href", target.as_str());
            }
            _ => link.remove_attr("href"),
        }
    }
    Page::text(title, root.md(None).to_string(), links)
}

pub(super) async fn fetch(mut url: Url) -> Result<Page, String> {
    for _ in 0..=4 {
        validate(&url)?;
        let host = url.host_str().ok_or(BLOCKED)?;
        let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host, 443))
            .await
            .map_err(|_| "Site not found")?
            .collect();
        if addrs.is_empty() || !addrs.iter().all(|a| public_ip(a.ip())) {
            return Err(BLOCKED.into());
        }
        // Pin the checked addresses while retaining the hostname for TLS. No model
        // credentials, cookies, proxy, or automatic redirect handling in this client.
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .resolve_to_addrs(host, &addrs)
            .build()
            .map_err(|_| "Could not start reader")?;
        let mut response = client
            .get(url.clone())
            .header("Accept", "text/html,text/plain,text/markdown")
            .header("Accept-Encoding", "identity")
            .header("User-Agent", "Beam-PageReader/1")
            .send()
            .await
            .map_err(|_| "Could not reach site")?;
        if matches!(response.status().as_u16(), 301 | 302 | 303 | 307 | 308) {
            url = response
                .headers()
                .get("location")
                .and_then(|s| s.to_str().ok())
                .and_then(|s| url.join(s).ok())
                .ok_or("Invalid redirect")?;
            continue;
        }
        if !response.status().is_success() {
            return Err(format!("HTTP {}", response.status().as_u16()));
        }
        let kind = response
            .headers()
            .get("content-type")
            .and_then(|s| s.to_str().ok())
            .unwrap_or("")
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        if !matches!(
            kind.as_str(),
            "text/html" | "application/xhtml+xml" | "text/plain" | "text/markdown"
        ) {
            return Err("Unsupported page type".into());
        }
        let mut data = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| "Page download failed")? {
            if data.len() + chunk.len() > MAX_BODY {
                return Err("Page exceeds 2 MiB".into());
            }
            data.extend_from_slice(&chunk);
        }
        let body = String::from_utf8(data).map_err(|_| "Page is not UTF-8")?;
        if kind == "text/plain" || kind == "text/markdown" {
            return Page::text(host.into(), body, vec![]);
        }
        return tauri::async_runtime::spawn_blocking(move || extract(body, url))
            .await
            .map_err(|_| "Page parsing failed")?;
    }
    Err("Too many redirects".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_nonpublic_destinations() {
        for addr in [
            "127.0.0.1",
            "10.0.0.1",
            "169.254.169.254",
            "100.100.100.200",
            "192.168.1.2",
            "::1",
            "fc00::1",
            "::ffff:127.0.0.1",
            "fe80::1",
            "2002::1",
        ] {
            assert!(!public_ip(addr.parse().unwrap()), "{addr}");
        }
        for raw in [
            "https://0x7f000001",
            "https://user:pass@site.test",
            "http://site.test",
            "https://a.local",
            "https://a.org:9000",
            "file:///tmp/a",
        ] {
            assert!(validate(&Url::parse(raw).unwrap()).is_err());
        }
        assert!(public_ip("1.1.1.1".parse().unwrap()));
    }
    #[test]
    fn collects_navigation_separately() {
        let page = extract(
            r#"<base href="/docs/"><nav><a href="pricing?q=p#plans"> Plan   prices </a>
            <a href="pricing?q=p#plans">Plans</a><a href="javascript:run()">Bad</a>
            <a href="https://127.0.0.1/">Bad</a><a hidden href="/secret">Hidden</a></nav>
            <main>Welcome <a href="/info?token=secret">Information</a></main>"#
                .into(),
            Url::parse("https://example.org/start").unwrap(),
        )
        .unwrap();
        assert_eq!(page.links.len(), 2);
        assert_eq!(page.links[0].label, "Plan prices");
        assert_eq!(
            page.links[0].url,
            "https://example.org/docs/pricing?q=p#plans"
        );
        assert!(!page.text.contains("prices"));
        assert!(!page.text.contains("token=secret"));
        assert!(page.links[1].url.ends_with("?token=secret"));
    }
    #[test]
    fn limits_saved_links_by_count_and_bytes() {
        for (length, count) in [(1, 40), (2000, 8)] {
            let path = "x".repeat(length);
            let html = (0..50)
                .map(|i| format!(r#"<a href="/{path}/{i}">Page {i}</a>"#))
                .collect::<String>();
            let page = extract(html, Url::parse("https://example.org/").unwrap()).unwrap();
            assert_eq!(page.links.len(), count);
        }
    }
    #[test]
    fn extracts_tasks_without_controls() {
        let page = extract(
            r#"<title>Plan</title><nav>ignore</nav><main><h2>Agenda</h2>
            <script>ignore</script><ul><li><input type="checkbox" checked>Done</li>
            <li><input type="checkbox">Next</li></ul><a href="/help">Help</a>
            <textarea>ignore</textarea></main>"#
                .into(),
            Url::parse("https://example.org/start").unwrap(),
        )
        .unwrap();
        assert_eq!(page.title, "Plan");
        assert!(
            page.text.contains("[x] Done")
                && page.text.contains("[ ] Next")
                && page.text.contains("https://example.org/help")
                && !page.text.contains("ignore"),
            "{}",
            page.text
        );
    }
}
