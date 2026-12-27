//! Lokaler Stream-Helfer: holt einen Radiostream so ab, wie es ein Radioplayer
//! tut, und reicht ihn über 127.0.0.1 an den Player weiter.
//!
//! Auf dem Mac läuft jeder Sender hierüber, weil die Klangkette nur so den Ton
//! bekommt. Außerdem spielt er damit Sender, an denen der WebView scheitert:
//! - SHOUTcast-Server schicken Browsern eine Webseite statt Musik
//! - alte Server antworten mit "ICY 200 OK" statt mit HTTP
//! - die hinterlegte Adresse ist nur eine Playlist (.pls/.m3u)

use futures_util::StreamExt;
use reqwest::Url;
use std::{
    collections::hash_map::RandomState,
    hash::{BuildHasher, Hasher},
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::OnceCell,
    time::timeout,
};

const USER_AGENT: &str = "VanillaCremeRadio/1.0";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
const READ_TIMEOUT: Duration = Duration::from_secs(20);
const MAX_HEAD: usize = 16 * 1024;
const MAX_PLAYLIST: usize = 64 * 1024;

/// Basisadresse mit zufälligem Schlüssel, damit nur diese App den Helfer nutzen kann.
static BASE: OnceCell<String> = OnceCell::const_new();

/// Liefert die lokale Adresse, unter der `url` abspielbar ist. Startet den Helfer bei Bedarf.
pub async fn local_url(url: &str) -> Result<String, String> {
    let base = BASE
        .get_or_try_init(|| async {
            let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
            let port = listener.local_addr()?.port();
            let key = format!("/{:016x}{:016x}", random(), random());
            let path = key.clone();
            tokio::spawn(async move {
                loop {
                    match listener.accept().await {
                        Ok((conn, _)) => {
                            let path = path.clone();
                            tokio::spawn(async move {
                                let _ = serve(conn, &path).await;
                            });
                        }
                        Err(_) => tokio::time::sleep(Duration::from_millis(200)).await,
                    }
                }
            });
            Ok::<_, std::io::Error>(format!("http://127.0.0.1:{port}{key}"))
        })
        .await
        .map_err(|e| e.to_string())?;
    let mut local = Url::parse(base).map_err(|e| e.to_string())?;
    local.query_pairs_mut().append_pair("u", url);
    Ok(local.into())
}

fn random() -> u64 {
    RandomState::new().build_hasher().finish()
}

enum Body {
    Http(reqwest::Response),
    /// Direkte Verbindung zu einem ICY-Server, samt bereits gelesener Musikdaten.
    Raw(TcpStream, Vec<u8>),
}

async fn serve(mut conn: TcpStream, path: &str) -> std::io::Result<()> {
    let (head, _) = match timeout(CONNECT_TIMEOUT, read_head(&mut conn)).await {
        Ok(r) => r?,
        Err(_) => return Ok(()),
    };
    let mut first = head.lines().next().unwrap_or("").split(' ');
    let (method, target) = (first.next().unwrap_or(""), first.next().unwrap_or(""));
    let url = Url::parse("http://127.0.0.1")
        .and_then(|b| b.join(target))
        .ok()
        .filter(|u| u.path() == path && (method == "GET" || method == "HEAD"))
        .and_then(|u| u.query_pairs().find(|(k, _)| k == "u").map(|(_, v)| v.into_owned()));
    let Some(url) = url else {
        return conn.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
    };

    match open(&url).await {
        Err(_) => {
            conn.write_all(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await
        }
        Ok((content_type, body)) => {
            conn.write_all(
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nAccess-Control-Allow-Origin: *\r\n\
                     Cache-Control: no-store\r\nConnection: close\r\n\r\n"
                )
                .as_bytes(),
            )
            .await?;
            if method == "HEAD" {
                return Ok(());
            }
            match body {
                Body::Http(resp) => {
                    let mut stream = resp.bytes_stream();
                    while let Some(Ok(chunk)) = stream.next().await {
                        conn.write_all(&chunk).await?;
                    }
                }
                Body::Raw(mut upstream, start) => {
                    conn.write_all(&start).await?;
                    let mut buf = vec![0u8; 16 * 1024];
                    while let Ok(Ok(n)) = timeout(READ_TIMEOUT, upstream.read(&mut buf)).await {
                        if n == 0 {
                            break;
                        }
                        conn.write_all(&buf[..n]).await?;
                    }
                }
            }
            Ok(())
        }
    }
}

/// Öffnet den Stream; Playlists werden aufgelöst.
async fn open(url: &str) -> Result<(String, Body), String> {
    let client = reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(READ_TIMEOUT)
        .build()
        .map_err(|e| e.to_string())?;
    let mut url = url.to_string();
    for _ in 0..3 {
        let (content_type, body) = match client.get(&url).send().await {
            Ok(resp) if resp.status().is_success() => {
                let ct = resp
                    .headers()
                    .get("content-type")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                (ct, Body::Http(resp))
            }
            Ok(resp) => return Err(format!("HTTP {}", resp.status())),
            // Alte Server antworten mit "ICY 200 OK", das versteht ein HTTP-Client nicht.
            Err(e) if url.starts_with("http://") && !e.is_connect() && !e.is_timeout() => open_icy(&url).await?,
            Err(e) => return Err(e.to_string()),
        };
        let path = url.split('?').next().unwrap_or("").to_ascii_lowercase();
        let playlist = content_type.contains("mpegurl")
            || content_type.contains("scpls")
            || path.ends_with(".pls")
            || path.ends_with(".m3u");
        if !playlist {
            if content_type.starts_with("text/") {
                return Err("Webseite statt Musik".into());
            }
            let content_type = match content_type.split(';').next().unwrap_or("").trim() {
                "" | "application/octet-stream" => "audio/mpeg".to_string(),
                "audio/aacp" => "audio/aac".to_string(),
                other => other.to_string(),
            };
            return Ok((content_type, body));
        }
        let Body::Http(resp) = body else { return Err("Playlist nicht lesbar".into()) };
        let text = read_text(resp).await;
        if text.contains("#EXT-X-") {
            return Err("HLS spielt der Player selbst".into());
        }
        url = playlist_entry(&text).ok_or("leere Playlist")?;
    }
    Err("zu viele Weiterleitungen".into())
}

async fn read_text(resp: reqwest::Response) -> String {
    let mut data = Vec::new();
    let mut stream = resp.bytes_stream();
    while let Some(Ok(chunk)) = stream.next().await {
        data.extend_from_slice(&chunk);
        if data.len() > MAX_PLAYLIST {
            break;
        }
    }
    String::from_utf8_lossy(&data).into_owned()
}

/// Erste Stream-Adresse aus einer .pls- oder .m3u-Datei.
fn playlist_entry(text: &str) -> Option<String> {
    text.lines()
        .map(str::trim)
        .map(|l| if l.to_ascii_lowercase().starts_with("file") { l.split_once('=').map_or(l, |x| x.1.trim()) } else { l })
        .find(|l| l.starts_with("http://") || l.starts_with("https://"))
        .map(str::to_string)
}

async fn open_icy(url: &str) -> Result<(String, Body), String> {
    let u = Url::parse(url).map_err(|e| e.to_string())?;
    let host = u.host_str().ok_or("keine Adresse")?.to_string();
    let port = u.port_or_known_default().unwrap_or(80);
    let target = match u.query() {
        Some(q) => format!("{}?{}", u.path(), q),
        None => u.path().to_string(),
    };
    let request = format!("GET {target} HTTP/1.0\r\nHost: {host}:{port}\r\nUser-Agent: {USER_AGENT}\r\nAccept: */*\r\n\r\n");
    let connect = async {
        let mut conn = TcpStream::connect((host.trim_matches(['[', ']']), port)).await?;
        conn.write_all(request.as_bytes()).await?;
        let (head, rest) = read_head(&mut conn).await?;
        Ok::<_, std::io::Error>((conn, head, rest))
    };
    let (conn, head, rest) = timeout(CONNECT_TIMEOUT, connect)
        .await
        .map_err(|_| "Zeitüberschreitung".to_string())?
        .map_err(|e| e.to_string())?;
    if head.lines().next().and_then(|l| l.split(' ').nth(1)) != Some("200") {
        return Err("Sender lehnt ab".into());
    }
    let content_type = head
        .lines()
        .filter_map(|l| l.split_once(':'))
        .find(|(k, _)| k.trim().eq_ignore_ascii_case("content-type"))
        .map(|(_, v)| v.trim().to_ascii_lowercase())
        .unwrap_or_default();
    Ok((content_type, Body::Raw(conn, rest)))
}

/// Liest bis zur Leerzeile; gibt Kopf und bereits mitgelesene Daten zurück.
async fn read_head(conn: &mut TcpStream) -> std::io::Result<(String, Vec<u8>)> {
    let mut data = Vec::new();
    let mut buf = [0u8; 2048];
    loop {
        if let Some(end) = data.windows(4).position(|w| w == b"\r\n\r\n") {
            let rest = data.split_off(end + 4);
            return Ok((String::from_utf8_lossy(&data).into_owned(), rest));
        }
        let n = conn.read(&mut buf).await?;
        if n == 0 || data.len() > MAX_HEAD {
            return Err(std::io::ErrorKind::InvalidData.into());
        }
        data.extend_from_slice(&buf[..n]);
    }
}
