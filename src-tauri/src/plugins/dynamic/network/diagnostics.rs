use super::*;

// Return only a category. reqwest diagnostics may include sensitive URLs.
pub(super) fn transport_error(error: reqwest::Error) -> &'static str {
    use std::error::Error;
    if error.is_timeout() {
        return "Request timed out.";
    }
    let mut cause = error.source();
    let mut refused = false;
    while let Some(e) = cause {
        if let Some(io) = e.downcast_ref::<std::io::Error>() {
            refused |= io.kind() == std::io::ErrorKind::ConnectionRefused;
        }
        let message = e.to_string().to_lowercase();
        for (terms, category) in [
            (&["proxy", "tunnel"][..], "Proxy connection failed."),
            (
                &["dns", "lookup address", "resolve host", "name resolution"][..],
                "DNS lookup failed.",
            ),
            (
                &["certificate", "tls", "ssl", "secure channel"][..],
                "TLS verification failed.",
            ),
        ] {
            if terms.iter().any(|term| message.contains(term)) {
                return category;
            }
        }
        cause = e.source();
    }
    if refused {
        "Connection refused."
    } else {
        "Plugin HTTP request failed."
    }
}

#[derive(Serialize, Type)]
pub struct ConnectionCheck {
    status: u16,
    elapsed_ms: u32,
}

async fn probe(url: Url, client: reqwest::Client) -> Result<ConnectionCheck, String> {
    let start = Instant::now();
    // A reachability check never reads a key, sends a conversation or consumes a response body.
    let response = client
        .post(url)
        .body("")
        .send()
        .await
        .map_err(transport_error)?;
    Ok(ConnectionCheck {
        status: response.status().as_u16(),
        elapsed_ms: start.elapsed().as_millis() as u32,
    })
}

#[tauri::command]
#[specta::specta]
pub async fn test_ai_connection(
    window: WebviewWindow,
    request_id: String,
    endpoint: String,
    timeout: String,
    proxy_mode: String,
    proxy_url: String,
) -> Result<ConnectionCheck, String> {
    if window.label() != "preferences" || request_id.len() > 64 {
        return Err("Only Beam Settings can test a connection.".into());
    }
    let url = configured_url(&endpoint)?;
    let client = endpoint_client(&url, &timeout, &proxy_mode, &proxy_url)?;
    let key = ("".to_string(), 0, request_id);
    let cancelled = register_request(&key, String::new())?;
    let result = tokio::select! {
        _ = cancelled => Err("Request cancelled.".into()),
        response = probe(url, client) => response,
    };
    REQUESTS.lock().unwrap().remove(&key);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn probe_is_empty_anonymous_and_never_follows_redirects() {
        let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = configured_url(&format!(
            "http://{}/v1/chat/completions",
            server.local_addr().unwrap()
        ))
        .unwrap();
        let client = endpoint_client(&url, "2", "Direct", "").unwrap();
        let serve = async {
            let (mut stream, _) = server.accept().await.unwrap();
            let mut request = Vec::new();
            while !request.ends_with(b"\r\n\r\n") {
                request.push(stream.read_u8().await.unwrap());
            }
            let headers = String::from_utf8(request).unwrap().to_lowercase();
            assert!(headers.starts_with("post /v1/chat/completions http/"));
            assert!(!headers.contains("authorization") && !headers.contains("cookie"));
            assert!(
                !headers.contains("content-length:") || headers.contains("content-length: 0\r\n")
            );
            stream.write_all(b"HTTP/1.1 301 Moved Permanently\r\nLocation: /elsewhere\r\nContent-Length: 0\r\n\r\n").await.unwrap();
        };
        let (_, result) = tokio::join!(serve, probe(url, client));
        assert_eq!(result.unwrap().status, 301);
    }
}
