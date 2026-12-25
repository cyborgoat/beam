//! Optional Native Messaging relay. The per-user helper reads fresh session
//! secrets from the user's home directory. No HTTP or external listener.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use specta::Type;
use std::{
    collections::BTreeMap,
    fs,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::Url;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::{mpsc, oneshot},
};

const OFFLINE: &str = "Open the exact tab in your connected browser";
type Sites = BTreeMap<String, String>;
type Answer = oneshot::Sender<Result<Reply, String>>;
struct Request {
    data: Value,
    answer: Answer,
}
type Sender = mpsc::Sender<Request>;

#[derive(Default)]
struct Connections {
    sites: Sites,
    clients: BTreeMap<String, Sender>,
    error: bool,
    listening: bool,
}

#[derive(Clone, Default)]
pub(super) struct Bridge(Arc<Mutex<Connections>>);

#[derive(Serialize, Type)]
pub struct Status {
    installed: bool,
    connected: bool,
    sites: Vec<String>,
    online: Vec<String>,
}
#[derive(Deserialize, Default)]
#[serde(default)]
pub(super) struct Reply {
    pub links: Vec<super::PageLink>,
    pub title: String,
    pub text: String,
    pub document: Option<String>,
    pub truncated: bool,
}

fn dir() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(|p| PathBuf::from(p).join(".beam-reader"))
}
fn secret() -> String {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).expect("system randomness");
    use base64::Engine;
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

impl Bridge {
    pub fn new() -> Self {
        let bridge = Self::default();
        if let Some(path) = dir() {
            let file = path.join("sites.json");
            if file.exists() {
                let mut state = bridge.0.lock().unwrap();
                match fs::read(file)
                    .ok()
                    .and_then(|raw| serde_json::from_slice(&raw).ok())
                {
                    Some(sites) => state.sites = sites,
                    None => state.error = true,
                }
            }
        }
        bridge.start();
        bridge
    }
    fn start(&self) {
        let Some(path) = dir().filter(|p| p.join("host.json").is_file()) else {
            return;
        };
        let mut state = self.0.lock().unwrap();
        if state.listening {
            return;
        }
        state.listening = true;
        let bridge = self.clone();
        tauri::async_runtime::spawn(async move {
            if bridge.listen(path).await.is_err() {
                bridge.0.lock().unwrap().listening = false;
            }
        });
    }

    fn set(s: &mut Connections, origin: String, client: Option<String>) -> Result<(), String> {
        if s.error {
            return Err("Reader settings unavailable".into());
        }
        let mut next = s.sites.clone();
        if let Some(id) = client {
            next.insert(origin, id);
        } else {
            next.remove(&origin);
        }
        let path = dir().ok_or("Missing home directory")?;
        let mut file = tempfile::NamedTempFile::new_in(&path).map_err(crate::error_message)?;
        serde_json::to_writer(&mut file, &next).map_err(crate::error_message)?;
        file.persist(path.join("sites.json"))
            .map_err(crate::error_message)?;
        s.sites = next;
        Ok(())
    }
    pub fn settings(&self, remove: Option<String>) -> Result<Status, String> {
        self.start();
        let mut s = self.0.lock().unwrap();
        if s.error {
            return Err("Could not read saved browser sites".into());
        }
        if let Some(site) = remove {
            if let Some(tx) = s.sites.get(&site).and_then(|id| s.clients.get(id)) {
                let _ = tx.try_send(Request {
                    data: json!({"remove":site}),
                    answer: oneshot::channel().0,
                });
            }
            Self::set(&mut s, site, None)?;
        }
        Ok(Status {
            installed: s.listening,
            connected: !s.clients.is_empty(),
            sites: s.sites.keys().cloned().collect(),
            online: s
                .sites
                .iter()
                .filter(|(_, id)| s.clients.contains_key(*id))
                .map(|(site, _)| site.clone())
                .collect(),
        })
    }
    pub fn private(&self, url: &Url) -> bool {
        let s = self.0.lock().unwrap();
        s.error || s.sites.contains_key(&url.origin().ascii_serialization())
    }
    pub async fn query(&self, url: &Url, document: Option<String>) -> Result<Reply, String> {
        let origin = url.origin().ascii_serialization();
        let tx = {
            let s = self.0.lock().unwrap();
            s.sites
                .get(&origin)
                .and_then(|id| s.clients.get(id))
                .cloned()
                .ok_or(OFFLINE)?
        };
        let (answer, rx) = oneshot::channel();
        tx.send(Request {
            data: json!({"url":url,"document":document}),
            answer,
        })
        .await
        .map_err(|_| OFFLINE)?;
        let reply = rx.await.map_err(|_| OFFLINE)??;
        let s = self.0.lock().unwrap();
        if !s
            .sites
            .get(&origin)
            .and_then(|id| s.clients.get(id))
            .is_some_and(|current| tx.same_channel(current))
        {
            return Err("Browser permission changed".into());
        }
        Ok(reply)
    }

    async fn listen(&self, path: PathBuf) -> std::io::Result<()> {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
        let auth = secret();
        let proof = secret();
        let port = listener.local_addr()?.port();
        let mut file = tempfile::NamedTempFile::new_in(&path)?;
        std::io::Write::write_all(&mut file, format!("{port}\n{auth}\n{proof}").as_bytes())?;
        file.persist(path.join("session"))?;
        let limit = Arc::new(tokio::sync::Semaphore::new(12));
        loop {
            let (socket, _) = listener.accept().await?;
            let Ok(permit) = limit.clone().try_acquire_owned() else {
                continue;
            };
            let (bridge, auth, proof) = (self.clone(), auth.clone(), proof.clone());
            tokio::spawn(async move {
                let _permit = permit;
                bridge.client(socket, auth, proof).await;
            });
        }
    }

    async fn client(&self, mut socket: TcpStream, auth: String, proof: String) {
        let handshake = async {
            let hello = receive(&mut socket).await?;
            if hello["auth"] != auth {
                return None;
            }
            send(&mut socket, &json!({"proof":proof})).await?;
            let id = receive(&mut socket).await?["client"].as_str()?.to_owned();
            (id.len() == 36).then_some(id)
        };
        let Ok(Some(id)) = tokio::time::timeout(Duration::from_secs(5), handshake).await else {
            return;
        };
        let (tx, mut rx) = mpsc::channel::<Request>(12);
        self.0
            .lock()
            .unwrap()
            .clients
            .insert(id.clone(), tx.clone());
        // Frame reads must survive outgoing requests. Keep a single pinned
        // reader alive across select iterations until a full reply arrives.
        let (mut input, mut output) = socket.split();
        let mut waiting = BTreeMap::<String, Answer>::new();
        let mut read = Box::pin(receive(&mut input));
        loop {
            tokio::select! {
                msg = &mut read => {
                    let Some(msg) = msg else { break };
                    drop(read);
                    read = Box::pin(receive(&mut input));
                    if let Some(site) = msg["grant"].as_str() {
                        let valid = Url::parse(site).is_ok_and(|url| {
                            super::public::validate(&url).is_ok() && url.origin().ascii_serialization() == site
                        });
                        let ok = valid && Self::set(&mut self.0.lock().unwrap(), site.into(), Some(id.clone())).is_ok();
                        if send(&mut output, &json!({"granted": site, "ok": ok})).await.is_none() { break }
                    } else if let Some(answer) = msg["id"].as_str().and_then(|key| waiting.remove(key)) {
                        let reply = if msg["error"].is_string() { Err(OFFLINE.into()) }
                            else { serde_json::from_value(msg).map_err(|_| OFFLINE.to_string()) };
                        let _ = answer.send(reply);
                    }
                }
                Some(Request { mut data, answer }) = rx.recv() => {
                    waiting.retain(|_, a| !a.is_closed());
                    if data["remove"].is_null() {
                        if answer.is_closed() { continue }
                        let key = secret();
                        data["id"] = key.clone().into();
                        waiting.insert(key, answer);
                    }
                    if send(&mut output, &data).await.is_none() { break }
                }
            }
        }
        let mut state = self.0.lock().unwrap();
        if state
            .clients
            .get(&id)
            .is_some_and(|current| tx.same_channel(current))
        {
            state.clients.remove(&id);
        }
    }
}
async fn receive(input: &mut (impl tokio::io::AsyncRead + Unpin)) -> Option<Value> {
    let n = input.read_u32_le().await.ok()? as usize;
    if n > 512 * 1024 {
        return None;
    }
    let mut data = vec![0; n];
    input.read_exact(&mut data).await.ok()?;
    serde_json::from_slice(&data).ok()
}
async fn send(out: &mut (impl tokio::io::AsyncWrite + Unpin), data: &Value) -> Option<()> {
    let bytes = serde_json::to_vec(data).ok()?;
    out.write_u32_le(bytes.len() as u32).await.ok()?;
    out.write_all(&bytes).await.ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn browser_route_requires_handshake_and_survives_disconnect() {
        tokio::time::timeout(Duration::from_secs(5), check())
            .await
            .unwrap();
    }

    async fn check() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let bridge = Bridge::default();
        let origin = "https://docs.example.org";
        let url = Url::parse("https://docs.example.org/tasks#1").unwrap();
        let id = "01234567-1111-2222-3333-123456789abc";
        bridge
            .0
            .lock()
            .unwrap()
            .sites
            .insert(origin.into(), id.into());
        let connect = || async {
            let socket = TcpStream::connect(listener.local_addr().unwrap())
                .await
                .unwrap();
            let (stream, _) = listener.accept().await.unwrap();
            let server = bridge.clone();
            let task =
                tokio::spawn(
                    async move { server.client(stream, "key".into(), "proof".into()).await },
                );
            (socket, task)
        };
        let (mut wrong, task) = connect().await;
        send(&mut wrong, &json!({"auth":"invalid"})).await.unwrap();
        task.await.unwrap();
        assert!(bridge.query(&url, None).await.is_err());

        let (mut socket, task) = connect().await;
        send(&mut socket, &json!({"auth":"key"})).await.unwrap();
        assert_eq!(receive(&mut socket).await.unwrap()["proof"], "proof");
        send(&mut socket, &json!({"client":id})).await.unwrap();
        while bridge.0.lock().unwrap().clients.is_empty() {
            tokio::task::yield_now().await;
        }
        let browser = async {
            let req = receive(&mut socket).await.unwrap();
            assert_eq!(req["url"], url.as_str());
            assert!(req["document"].is_null());
            send(
                &mut socket,
                &json!({"id":req["id"],"document":"1:abc","title":"Tasks"}),
            )
            .await
            .unwrap();
        };
        let (reply, ()) = tokio::join!(bridge.query(&url, None), browser);
        assert_eq!(reply.unwrap().document.as_deref(), Some("1:abc"));
        drop(socket);
        task.await.unwrap();
        assert!(bridge.private(&url));
        assert!(bridge.query(&url, Some("1:abc".into())).await.is_err());
    }
}
