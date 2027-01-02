use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream, UdpSocket};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

const MAX_BODY_BYTES: usize = 15 * 1024 * 1024; // 15 MB
const SESSION_TIMEOUT: Duration = Duration::from_secs(10 * 60);
const MAX_CONCURRENT_CLIENTS: usize = 4;
const MAX_INVALID_REQUESTS: usize = 20;

fn normalize_allowed_image_mime(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "image/jpeg" | "image/jpg" => Some("image/jpeg"),
        "image/png" => Some("image/png"),
        _ => None,
    }
}

fn decode_base64_prefix(input: &str, max_bytes: usize) -> Option<Vec<u8>> {
    let clean: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if clean.is_empty() {
        return None;
    }
    let val = |b: u8| -> Option<u8> {
        match b {
            b'A'..=b'Z' => Some(b - b'A'),
            b'a'..=b'z' => Some(b - b'a' + 26),
            b'0'..=b'9' => Some(b - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    };
    let mut out = Vec::with_capacity(max_bytes);
    let mut i = 0;
    while i + 3 < clean.len() && out.len() < max_bytes {
        let c0 = val(clean[i])?;
        let c1 = val(clean[i + 1])?;
        out.push((c0 << 2) | (c1 >> 4));
        if clean[i + 2] != b'=' && out.len() < max_bytes {
            let c2 = val(clean[i + 2])?;
            out.push((c1 << 4) | (c2 >> 2));
            if clean[i + 3] != b'=' && out.len() < max_bytes {
                let c3 = val(clean[i + 3])?;
                out.push((c2 << 6) | c3);
            }
        }
        i += 4;
    }
    Some(out)
}

fn has_valid_image_magic(mime: &str, data_base64: &str) -> bool {
    let Some(prefix) = decode_base64_prefix(data_base64, 8) else {
        return false;
    };
    match mime {
        "image/jpeg" => prefix.len() >= 3 && prefix[0] == 0xff && prefix[1] == 0xd8 && prefix[2] == 0xff,
        "image/png" => prefix.len() >= 8 && prefix[..8] == [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
        _ => false,
    }
}

struct ActiveClientGuard(Arc<AtomicUsize>);

impl Drop for ActiveClientGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

struct ActiveSession {
    token: String,
    stop_flag: Arc<AtomicBool>,
}

static SESSION_STATE: OnceLock<Mutex<Option<ActiveSession>>> = OnceLock::new();

fn session_mutex() -> &'static Mutex<Option<ActiveSession>> {
    SESSION_STATE.get_or_init(|| Mutex::new(None))
}

#[derive(Debug, Clone, Serialize)]
pub struct LanUploadSessionInfo {
    pub url: String,
    pub port: u16,
    pub token: String,
    pub candidate_ips: Vec<String>,
    pub expires_in_secs: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimecardPhotoPayload {
    pub file_name: String,
    pub mime: String,
    pub data_base64: String,
}

fn is_usable_lan_ipv4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    if ip.is_loopback() || ip.is_link_local() || ip.is_unspecified() || ip.is_multicast() {
        return false;
    }
    // Exclude RFC 2544 benchmarking range (198.18.0.0/15), commonly used by TUN/fake-IP proxies
    if o[0] == 198 && (o[1] == 18 || o[1] == 19) {
        return false;
    }
    true
}

fn is_rfc1918_private(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    o[0] == 10 || (o[0] == 192 && o[1] == 168) || (o[0] == 172 && (16..=31).contains(&o[1]))
}

fn push_unique_ip(out: &mut Vec<String>, ip: Ipv4Addr) {
    if !is_usable_lan_ipv4(ip) {
        return;
    }
    let s = ip.to_string();
    if !out.contains(&s) {
        out.push(s);
    }
}

#[cfg(target_os = "macos")]
fn collect_platform_lan_ips(out: &mut Vec<String>) {
    // Prefer standard macOS physical interfaces (Wi-Fi / Ethernet)
    for iface in ["en0", "en1", "en2", "en3"] {
        if let Ok(output) = Command::new("ipconfig").args(["getifaddr", iface]).output() {
            if output.status.success() {
                let text = String::from_utf8_lossy(&output.stdout);
                if let Ok(ip) = text.trim().parse::<Ipv4Addr>() {
                    push_unique_ip(out, ip);
                }
            }
        }
    }

    // Also inspect ifconfig for any other non-virtual interfaces
    if let Ok(output) = Command::new("ifconfig").output() {
        if output.status.success() {
            let text = String::from_utf8_lossy(&output.stdout);
            let mut skip_iface = false;
            for line in text.lines() {
                if !line.starts_with('\t') && !line.starts_with(' ') && line.contains(':') {
                    let name = line.split(':').next().unwrap_or("").trim();
                    skip_iface = [
                        "lo", "utun", "tun", "tap", "awdl", "llw", "bridge", "gif", "stf", "anpi",
                    ]
                    .iter()
                    .any(|prefix| name.starts_with(prefix));
                    continue;
                }
                if skip_iface {
                    continue;
                }
                let trimmed = line.trim();
                if let Some(rest) = trimmed.strip_prefix("inet ") {
                    if let Some(addr_str) = rest.split_whitespace().next() {
                        if let Ok(ip) = addr_str.parse::<Ipv4Addr>() {
                            push_unique_ip(out, ip);
                        }
                    }
                }
            }
        }
    }
}

#[cfg(target_os = "linux")]
fn collect_platform_lan_ips(out: &mut Vec<String>) {
    if let Ok(output) = Command::new("ip")
        .args(["-4", "-o", "addr", "show", "scope", "global"])
        .output()
    {
        if output.status.success() {
            let text = String::from_utf8_lossy(&output.stdout);
            for line in text.lines() {
                let parts: Vec<&str> = line.split_whitespace().collect();
                if parts.len() < 4 {
                    continue;
                }
                let iface = parts[1];
                if ["tun", "tap", "docker", "virbr", "wg", "tailscale", "veth", "br-"]
                    .iter()
                    .any(|p| iface.starts_with(p))
                {
                    continue;
                }
                let addr_str = parts[3].split('/').next().unwrap_or("");
                if let Ok(ip) = addr_str.parse::<Ipv4Addr>() {
                    push_unique_ip(out, ip);
                }
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn collect_platform_lan_ips(out: &mut Vec<String>) {
    if let Ok(output) = Command::new("ipconfig").output() {
        if output.status.success() {
            let text = String::from_utf8_lossy(&output.stdout);
            for line in text.lines() {
                let lower = line.to_ascii_lowercase();
                if !lower.contains("ipv4") {
                    continue;
                }
                if let Some((_, rhs)) = line.split_once(':') {
                    let clean = rhs.trim().trim_end_matches("(Preferred)").trim();
                    if let Ok(ip) = clean.parse::<Ipv4Addr>() {
                        if is_rfc1918_private(ip) {
                            push_unique_ip(out, ip);
                        }
                    }
                }
            }
        }
    }
}

#[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
fn collect_platform_lan_ips(_out: &mut Vec<String>) {}

fn detect_lan_ips() -> Vec<String> {
    let mut ips = Vec::new();
    collect_platform_lan_ips(&mut ips);

    // Fallback to UDP routing probe only if it yields a usable non-TUN IPv4
    if let Ok(socket) = UdpSocket::bind("0.0.0.0:0") {
        if socket.connect("8.8.8.8:80").is_ok() {
            if let Ok(local) = socket.local_addr() {
                if let std::net::IpAddr::V4(ip) = local.ip() {
                    push_unique_ip(&mut ips, ip);
                }
            }
        }
    }

    // Prefer RFC 1918 private LAN addresses (192.168.*, 10.*, 172.16-31.*) while preserving order
    ips.sort_by_key(|s| {
        s.parse::<Ipv4Addr>()
            .map(|ip| if is_rfc1918_private(ip) { 0 } else { 1 })
            .unwrap_or(2)
    });

    if ips.is_empty() {
        ips.push("127.0.0.1".to_string());
    }
    ips
}

fn generate_token() -> String {
    let mut bytes = [0u8; 16];
    #[cfg(unix)]
    {
        if let Ok(mut f) = std::fs::File::open("/dev/urandom") {
            if f.read_exact(&mut bytes).is_ok() {
                return bytes.iter().map(|b| format!("{b:02x}")).collect();
            }
        }
    }
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id() as u128;
    let mixed = nanos ^ (pid.rotate_left(37));
    for (i, b) in bytes.iter_mut().enumerate() {
        *b = ((mixed >> ((i % 16) * 8)) & 0xff) as u8;
    }
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn build_mobile_html(token: &str) -> String {
    let upload_url = format!("/u/{token}/upload");
    format!(
        r#"<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
<title>Upload Timecard Photo</title>
<style>
  * {{ box-sizing: border-box; }}
  body {{
    margin: 0; padding: 20px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    background: #f4f7f5; color: #1b2a22;
  }}
  .card {{
    max-width: 440px; margin: 24px auto; background: #fff; border-radius: 16px;
    padding: 24px; box-shadow: 0 8px 28px rgba(0,0,0,0.08);
  }}
  h1 {{ font-size: 20px; margin: 0 0 8px; color: #1f4d32; }}
  p {{ font-size: 14px; color: #4f6357; margin: 0 0 20px; line-height: 1.5; }}
  .btn {{
    display: block; width: 100%; text-align: center; padding: 14px 16px;
    border: none; border-radius: 12px; font-size: 16px; font-weight: 600;
    background: #2e6b46; color: #fff; cursor: pointer;
  }}
  .btn:disabled {{ opacity: 0.6; }}
  input[type="file"] {{ display: none; }}
  #status {{
    margin-top: 16px; font-size: 14px; padding: 10px 12px; border-radius: 10px;
    background: #eef4f0; color: #244a34; display: none;
  }}
  #status.err {{ background: #fdecec; color: #8c1d18; }}
  #preview {{ margin-top: 16px; display: grid; gap: 10px; }}
  #preview img {{ width: 100%; border-radius: 10px; border: 1px solid #d7e3dc; }}
</style>
</head>
<body>
  <div class="card">
    <h1>AC Check Writer</h1>
    <p>Take a clear photo of the employee timecard or select one from your library. It will be sent straight to your computer over local Wi-Fi.</p>
    <label class="btn" id="pickLabel">
      Take / Choose Timecard Photo
      <input id="fileInput" type="file" accept="image/*" capture="environment" multiple />
    </label>
    <div id="status"></div>
    <div id="preview"></div>
  </div>
<script>
const UPLOAD_URL = "{upload_url}";
const fileInput = document.getElementById("fileInput");
const statusEl = document.getElementById("status");
const previewEl = document.getElementById("preview");

function setStatus(msg, isErr) {{
  statusEl.style.display = "block";
  statusEl.textContent = msg;
  statusEl.className = isErr ? "err" : "";
}}

function resizeToJpegBase64(file) {{
  return new Promise((resolve, reject) => {{
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read file."));
    reader.onload = () => {{
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image file."));
      img.onload = () => {{
        const maxSide = 1800;
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (w > maxSide || h > maxSide) {{
          const scale = maxSide / Math.max(w, h);
          w = Math.round(w * scale);
          h = Math.round(h * scale);
        }}
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
        const comma = dataUrl.indexOf(",");
        resolve({{
          mime: "image/jpeg",
          dataUrl,
          dataBase64: dataUrl.slice(comma + 1),
        }});
      }};
      img.src = String(reader.result);
    }};
    reader.readAsDataURL(file);
  }});
}}

fileInput.addEventListener("change", async () => {{
  const files = Array.from(fileInput.files || []);
  if (!files.length) return;
  let uploaded = 0;
  for (const file of files) {{
    try {{
      setStatus("Preparing " + file.name + "...", false);
      const resized = await resizeToJpegBase64(file);
      setStatus("Uploading " + file.name + "...", false);
      const resp = await fetch(UPLOAD_URL, {{
        method: "POST",
        headers: {{ "Content-Type": "application/json" }},
        body: JSON.stringify({{
          fileName: file.name || "timecard.jpg",
          mime: resized.mime,
          dataBase64: resized.dataBase64,
        }}),
      }});
      if (!resp.ok) {{
        throw new Error("Server returned " + resp.status);
      }}
      const img = document.createElement("img");
      img.src = resized.dataUrl;
      previewEl.prepend(img);
      uploaded++;
      setStatus("Sent " + uploaded + " of " + files.length + " photo(s) to your desktop app!", false);
    }} catch (err) {{
      setStatus("Upload failed: " + (err && err.message ? err.message : String(err)), true);
    }}
  }}
  fileInput.value = "";
}});
</script>
</body>
</html>"#
    )
}

fn write_http_response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    body: &[u8],
) {
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(body);
    let _ = stream.flush();
}

fn handle_client(
    mut stream: TcpStream,
    expected_token: &str,
    app: &AppHandle,
    invalid_count: &AtomicUsize,
    stop_flag: &AtomicBool,
) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(20)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));

    let mut buf = Vec::with_capacity(4096);
    let mut tmp = [0u8; 4096];
    let header_end;

    loop {
        match stream.read(&mut tmp) {
            Ok(0) => return,
            Ok(n) => {
                buf.extend_from_slice(&tmp[..n]);
                if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                    header_end = pos + 4;
                    break;
                }
                if buf.len() > 64 * 1024 {
                    write_http_response(
                        &mut stream,
                        "431 Request Header Fields Too Large",
                        "text/plain",
                        b"Headers too large",
                    );
                    return;
                }
            }
            Err(_) => return,
        }
    }

    let header_str = String::from_utf8_lossy(&buf[..header_end]);
    let mut lines = header_str.lines();
    let request_line = match lines.next() {
        Some(l) => l,
        None => return,
    };
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let path = parts.next().unwrap_or("").split('?').next().unwrap_or("");

    let mut content_length: usize = 0;
    let mut expect_continue = false;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim();
            if key == "content-length" {
                content_length = val.parse::<usize>().unwrap_or(0);
            } else if key == "expect" && val.eq_ignore_ascii_case("100-continue") {
                expect_continue = true;
            }
        }
    }

    let page_path = format!("/u/{expected_token}");
    let upload_path = format!("/u/{expected_token}/upload");

    if method == "GET" && path == page_path {
        let html = build_mobile_html(expected_token);
        write_http_response(
            &mut stream,
            "200 OK",
            "text/html; charset=utf-8",
            html.as_bytes(),
        );
        return;
    }

    if method == "POST" && path == upload_path {
        if content_length == 0 || content_length > MAX_BODY_BYTES {
            write_http_response(
                &mut stream,
                "413 Payload Too Large",
                "application/json",
                br#"{"ok":false,"error":"Invalid payload size"}"#,
            );
            return;
        }

        if expect_continue {
            let _ = stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n");
            let _ = stream.flush();
        }

        let mut body = buf[header_end..].to_vec();
        while body.len() < content_length {
            let remaining = content_length - body.len();
            let to_read = remaining.min(tmp.len());
            match stream.read(&mut tmp[..to_read]) {
                Ok(0) => break,
                Ok(n) => body.extend_from_slice(&tmp[..n]),
                Err(_) => {
                    write_http_response(
                        &mut stream,
                        "408 Request Timeout",
                        "application/json",
                        br#"{"ok":false,"error":"Upload timed out"}"#,
                    );
                    return;
                }
            }
        }

        match serde_json::from_slice::<TimecardPhotoPayload>(&body) {
            Ok(mut payload) if !payload.data_base64.trim().is_empty() => {
                let Some(safe_mime) = normalize_allowed_image_mime(&payload.mime) else {
                    write_http_response(
                        &mut stream,
                        "415 Unsupported Media Type",
                        "application/json",
                        br#"{"ok":false,"error":"Only JPEG and PNG images are allowed"}"#,
                    );
                    return;
                };
                if !has_valid_image_magic(safe_mime, &payload.data_base64) {
                    write_http_response(
                        &mut stream,
                        "400 Bad Request",
                        "application/json",
                        br#"{"ok":false,"error":"Image file signature does not match MIME type"}"#,
                    );
                    return;
                }
                payload.mime = safe_mime.to_string();
                let _ = app.emit("timecard-photo-received", payload);
                write_http_response(
                    &mut stream,
                    "200 OK",
                    "application/json",
                    br#"{"ok":true}"#,
                );
            }
            _ => {
                write_http_response(
                    &mut stream,
                    "400 Bad Request",
                    "application/json",
                    br#"{"ok":false,"error":"Invalid JSON photo payload"}"#,
                );
            }
        }
        return;
    }

    let misses = invalid_count.fetch_add(1, Ordering::SeqCst) + 1;
    if misses >= MAX_INVALID_REQUESTS {
        stop_flag.store(true, Ordering::SeqCst);
    }
    write_http_response(&mut stream, "404 Not Found", "text/plain", b"Not Found");
}

fn stop_existing_session(expected_token: Option<&str>) {
    if let Ok(mut guard) = session_mutex().lock() {
        let should_stop = match (&*guard, expected_token) {
            (Some(_), None) => true,
            (Some(active), Some(tok)) => active.token == tok,
            (None, _) => false,
        };
        if should_stop {
            if let Some(prev) = guard.take() {
                prev.stop_flag.store(true, Ordering::SeqCst);
            }
        }
    }
}

#[tauri::command]
pub fn start_lan_upload_session(app: AppHandle) -> Result<LanUploadSessionInfo, String> {
    stop_existing_session(None);

    let listener = TcpListener::bind("0.0.0.0:0")
        .map_err(|e| format!("Failed to start local upload server: {e}"))?;
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Failed to configure upload server: {e}"))?;

    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read server port: {e}"))?
        .port();
    let candidate_ips = detect_lan_ips();
    let ip = candidate_ips[0].clone();
    let token = generate_token();
    let url = format!("http://{ip}:{port}/u/{token}");

    let stop_flag = Arc::new(AtomicBool::new(false));
    let active_clients = Arc::new(AtomicUsize::new(0));
    let invalid_requests = Arc::new(AtomicUsize::new(0));
    let thread_stop = Arc::clone(&stop_flag);
    let thread_token = token.clone();
    let start_time = Instant::now();

    thread::spawn(move || {
        while !thread_stop.load(Ordering::SeqCst) && start_time.elapsed() < SESSION_TIMEOUT {
            match listener.accept() {
                Ok((mut stream, _addr)) => {
                    let _ = stream.set_nonblocking(false);
                    if active_clients.load(Ordering::SeqCst) >= MAX_CONCURRENT_CLIENTS {
                        write_http_response(
                            &mut stream,
                            "503 Service Unavailable",
                            "text/plain",
                            b"Too many concurrent uploads",
                        );
                        continue;
                    }
                    active_clients.fetch_add(1, Ordering::SeqCst);
                    let guard_counter = Arc::clone(&active_clients);
                    let inv_counter = Arc::clone(&invalid_requests);
                    let sf = Arc::clone(&thread_stop);
                    let app_clone = app.clone();
                    let tok = thread_token.clone();
                    thread::spawn(move || {
                        let _guard = ActiveClientGuard(guard_counter);
                        handle_client(stream, &tok, &app_clone, &inv_counter, &sf);
                    });
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(80));
                }
                Err(_) => break,
            }
        }
    });

    if let Ok(mut guard) = session_mutex().lock() {
        *guard = Some(ActiveSession {
            token: token.clone(),
            stop_flag,
        });
    }

    Ok(LanUploadSessionInfo {
        url,
        port,
        token,
        candidate_ips,
        expires_in_secs: SESSION_TIMEOUT.as_secs(),
    })
}

#[tauri::command]
pub fn stop_lan_upload_session(token: Option<String>) -> Result<(), String> {
    stop_existing_session(token.as_deref());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn is_usable_lan_ipv4_filters_non_lan_and_fake_ip_ranges() {
        for rejected in [
            "127.0.0.1",
            "169.254.1.1",
            "0.0.0.0",
            "224.0.0.1",
            "198.18.0.1",
            "198.19.255.254",
        ] {
            let ip: Ipv4Addr = rejected.parse().unwrap();
            assert!(!is_usable_lan_ipv4(ip), "expected {rejected} to be rejected");
        }

        for accepted in ["192.168.1.10", "10.0.0.5", "172.16.0.1", "198.20.0.1"] {
            let ip: Ipv4Addr = accepted.parse().unwrap();
            assert!(is_usable_lan_ipv4(ip), "expected {accepted} to be accepted");
        }
    }

    #[test]
    fn is_rfc1918_private_matches_exact_private_blocks() {
        for private in ["10.0.0.1", "192.168.0.1", "172.16.0.1", "172.31.255.254"] {
            let ip: Ipv4Addr = private.parse().unwrap();
            assert!(is_rfc1918_private(ip), "expected {private} to be private");
        }

        for non_private in ["172.15.0.1", "172.32.0.1", "8.8.8.8"] {
            let ip: Ipv4Addr = non_private.parse().unwrap();
            assert!(
                !is_rfc1918_private(ip),
                "expected {non_private} to not be private"
            );
        }
    }

    #[test]
    fn push_unique_ip_skips_unusable_and_deduplicates() {
        let mut ips = Vec::new();
        push_unique_ip(&mut ips, "127.0.0.1".parse().unwrap());
        push_unique_ip(&mut ips, "198.18.0.10".parse().unwrap());
        push_unique_ip(&mut ips, "192.168.1.20".parse().unwrap());
        push_unique_ip(&mut ips, "192.168.1.20".parse().unwrap());
        push_unique_ip(&mut ips, "10.0.0.2".parse().unwrap());
        assert_eq!(ips, vec!["192.168.1.20", "10.0.0.2"]);
    }

    #[test]
    fn generate_token_returns_distinct_32_char_lowercase_hex() {
        let t1 = generate_token();
        let t2 = generate_token();
        assert_eq!(t1.len(), 32);
        assert_eq!(t2.len(), 32);
        assert!(t1.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
        assert!(t2.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
        assert_ne!(t1, t2);
    }

    #[test]
    fn build_mobile_html_contains_upload_endpoint_and_file_input() {
        let token = "abcdef0123456789abcdef0123456789";
        let html = build_mobile_html(token);
        assert!(html.contains(&format!("/u/{token}/upload")));
        assert!(html.contains(r#"type="file""#));
    }

    #[test]
    fn timecard_photo_payload_deserializes_camel_case_json() {
        let json = r#"{"fileName":"card.jpg","mime":"image/jpeg","dataBase64":"YWJj"}"#;
        let payload: TimecardPhotoPayload = serde_json::from_str(json).unwrap();
        assert_eq!(payload.file_name, "card.jpg");
        assert_eq!(payload.mime, "image/jpeg");
        assert_eq!(payload.data_base64, "YWJj");
    }

    #[test]
    fn image_mime_and_magic_validation_enforce_jpeg_and_png() {
        assert_eq!(normalize_allowed_image_mime("image/jpeg"), Some("image/jpeg"));
        assert_eq!(normalize_allowed_image_mime("IMAGE/PNG"), Some("image/png"));
        assert_eq!(normalize_allowed_image_mime("image/svg+xml"), None);
        assert_eq!(normalize_allowed_image_mime("text/html"), None);

        // FF D8 FF E0 -> "/9j/"
        assert!(has_valid_image_magic("image/jpeg", "/9j/AA=="));
        assert!(!has_valid_image_magic("image/jpeg", "YWJjZA=="));

        // 89 50 4E 47 0D 0A 1A 0A -> "iVBORw0KGgo="
        assert!(has_valid_image_magic("image/png", "iVBORw0KGgo="));
        assert!(!has_valid_image_magic("image/png", "/9j/AA=="));
    }

    #[test]
    fn stop_existing_session_respects_token_matching() {
        // Keep all SESSION_STATE checks in one test to avoid races between parallel tests.
        let flag1 = Arc::new(AtomicBool::new(false));
        {
            let mut guard = session_mutex().lock().unwrap();
            *guard = Some(ActiveSession {
                token: "tok-a".to_string(),
                stop_flag: Arc::clone(&flag1),
            });
        }

        // Wrong token leaves session active
        stop_existing_session(Some("tok-wrong"));
        assert!(!flag1.load(Ordering::SeqCst));
        assert!(session_mutex().lock().unwrap().is_some());

        // Matching token stops and clears session
        stop_existing_session(Some("tok-a"));
        assert!(flag1.load(Ordering::SeqCst));
        assert!(session_mutex().lock().unwrap().is_none());

        // Passing None stops any active session
        let flag2 = Arc::new(AtomicBool::new(false));
        {
            let mut guard = session_mutex().lock().unwrap();
            *guard = Some(ActiveSession {
                token: "tok-b".to_string(),
                stop_flag: Arc::clone(&flag2),
            });
        }
        stop_existing_session(None);
        assert!(flag2.load(Ordering::SeqCst));
        assert!(session_mutex().lock().unwrap().is_none());
    }
}
