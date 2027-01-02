use serde::Deserialize;
use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

const B64_TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn base64_encode_wrapped(input: &[u8]) -> String {
    let mut out = String::with_capacity((input.len() / 3 + 1) * 4 + input.len() / 57);
    let mut col = 0usize;
    let mut i = 0usize;
    while i < input.len() {
        let b0 = input[i] as u32;
        let b1 = if i + 1 < input.len() { input[i + 1] as u32 } else { 0 };
        let b2 = if i + 2 < input.len() { input[i + 2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;

        let chars = [
            B64_TABLE[((n >> 18) & 0x3f) as usize] as char,
            B64_TABLE[((n >> 12) & 0x3f) as usize] as char,
            if i + 1 < input.len() {
                B64_TABLE[((n >> 6) & 0x3f) as usize] as char
            } else {
                '='
            },
            if i + 2 < input.len() {
                B64_TABLE[(n & 0x3f) as usize] as char
            } else {
                '='
            },
        ];

        for ch in chars {
            out.push(ch);
            col += 1;
            if col >= 76 {
                out.push_str("\r\n");
                col = 0;
            }
        }
        i += 3;
    }
    if col > 0 {
        out.push_str("\r\n");
    }
    out
}

fn sanitize_header(value: &str) -> String {
    value.replace(['\r', '\n'], " ").trim().to_string()
}

fn sanitize_filename(name: &str) -> String {
    let base = std::path::Path::new(name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("attachment.xlsx");
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        "attachment.xlsx".to_string()
    } else {
        trimmed.to_string()
    }
}

fn unique_stamp() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0)
}

fn set_owner_only_perms(path: &PathBuf) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = fs::metadata(path) {
            let mut perms = meta.permissions();
            perms.set_mode(0o600);
            let _ = fs::set_permissions(path, perms);
        }
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
}

struct TempFileGuard(PathBuf);

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn set_owner_only_dir_perms(path: &PathBuf) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = fs::metadata(path) {
            let mut perms = meta.permissions();
            perms.set_mode(0o700);
            let _ = fs::set_permissions(path, perms);
        }
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
}

fn validate_smtp_host(host: &str) -> Result<(), String> {
    if host.is_empty()
        || host.starts_with('-')
        || host.chars().any(|c| c.is_whitespace() || c.is_control())
        || !host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '[' | ']'))
    {
        return Err("Invalid SMTP host.".to_string());
    }
    Ok(())
}

fn validate_email_address(addr: &str) -> Result<(), String> {
    let trimmed = addr.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('-')
        || trimmed.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err(format!("Invalid email address: {trimmed}"));
    }
    let Some((local, domain)) = trimmed.split_once('@') else {
        return Err(format!("Invalid email address: {trimmed}"));
    };
    if local.is_empty() || domain.is_empty() || domain.contains('@') || !domain.contains('.') {
        return Err(format!("Invalid email address: {trimmed}"));
    }
    Ok(())
}

fn parse_and_validate_email_list(raw: &str, required: bool) -> Result<Vec<String>, String> {
    let addrs: Vec<String> = raw
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if required && addrs.is_empty() {
        return Err("From Email and To Email are required.".to_string());
    }
    for addr in &addrs {
        validate_email_address(addr)?;
    }
    Ok(addrs)
}

fn escape_curl_config_value(raw: &str) -> String {
    raw.replace('\\', "\\\\").replace('"', "\\\"")
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendSmtpEmailInput {
    pub host: String,
    pub port: u16,
    pub security: String, // "starttls" | "smtps"
    pub username: String,
    pub password: String,
    pub from_email: String,
    pub from_name: String,
    pub to_email: String,
    pub cc_email: String,
    pub subject: String,
    pub body: String,
    pub attachment_name: String,
    pub attachment_bytes: Vec<u8>,
}

fn mime_type_for_filename(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".xlsx") {
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    } else if lower.ends_with(".csv") {
        "text/csv; charset=utf-8"
    } else if lower.ends_with(".pdf") {
        "application/pdf"
    } else {
        "application/octet-stream"
    }
}

fn send_smtp_email_blocking(input: SendSmtpEmailInput) -> Result<(), String> {
    let host = sanitize_header(&input.host);
    let from_email = sanitize_header(&input.from_email);
    let from_name = sanitize_header(&input.from_name);
    let to_email = sanitize_header(&input.to_email);
    let cc_email = sanitize_header(&input.cc_email);
    let subject = sanitize_header(&input.subject);

    if host.is_empty() || input.port == 0 {
        return Err("SMTP host and port are required.".to_string());
    }
    validate_smtp_host(&host)?;
    validate_email_address(&from_email)?;
    let to_list = parse_and_validate_email_list(&to_email, true)?;
    let cc_list = parse_and_validate_email_list(&cc_email, false)?;

    let safe_attachment = sanitize_filename(&input.attachment_name);
    let boundary = format!("----=_ACCheckWriter_{}", unique_stamp());
    let from_header = if from_name.is_empty() {
        from_email.clone()
    } else {
        format!("\"{}\" <{}>", from_name.replace('"', ""), from_email)
    };

    let mut mime = String::new();
    mime.push_str(&format!("From: {from_header}\r\n"));
    mime.push_str(&format!("To: {to_email}\r\n"));
    if !cc_email.is_empty() {
        mime.push_str(&format!("Cc: {cc_email}\r\n"));
    }
    mime.push_str(&format!("Subject: {subject}\r\n"));
    mime.push_str("MIME-Version: 1.0\r\n");

    if input.attachment_bytes.is_empty() {
        mime.push_str("Content-Type: text/plain; charset=UTF-8\r\n");
        mime.push_str("Content-Transfer-Encoding: 8bit\r\n\r\n");
        mime.push_str(&input.body.replace("\r\n", "\n").replace('\n', "\r\n"));
        mime.push_str("\r\n");
    } else {
        mime.push_str(&format!(
            "Content-Type: multipart/mixed; boundary=\"{boundary}\"\r\n\r\n"
        ));
        mime.push_str(&format!("--{boundary}\r\n"));
        mime.push_str("Content-Type: text/plain; charset=UTF-8\r\n");
        mime.push_str("Content-Transfer-Encoding: 8bit\r\n\r\n");
        mime.push_str(&input.body.replace("\r\n", "\n").replace('\n', "\r\n"));
        mime.push_str("\r\n\r\n");

        mime.push_str(&format!("--{boundary}\r\n"));
        mime.push_str(&format!(
            "Content-Type: {}; name=\"{safe_attachment}\"\r\n",
            mime_type_for_filename(&safe_attachment)
        ));
        mime.push_str("Content-Transfer-Encoding: base64\r\n");
        mime.push_str(&format!(
            "Content-Disposition: attachment; filename=\"{safe_attachment}\"\r\n\r\n"
        ));
        mime.push_str(&base64_encode_wrapped(&input.attachment_bytes));
        mime.push_str(&format!("--{boundary}--\r\n"));
    }

    let tmp_dir = std::env::temp_dir().join("ac-check-writer-mail");
    fs::create_dir_all(&tmp_dir).map_err(|e| e.to_string())?;
    set_owner_only_dir_perms(&tmp_dir);
    let stamp = unique_stamp();
    let mime_path = tmp_dir.join(format!("msg_{stamp}.eml"));
    let cfg_path = tmp_dir.join(format!("cfg_{stamp}.txt"));

    fs::write(&mime_path, mime.as_bytes()).map_err(|e| e.to_string())?;
    set_owner_only_perms(&mime_path);
    let _mime_guard = TempFileGuard(mime_path.clone());

    let mut cfg = String::new();
    if !input.username.trim().is_empty() || !input.password.is_empty() {
        let userpass = format!("{}:{}", input.username.trim(), input.password);
        cfg.push_str(&format!(
            "user = \"{}\"\n",
            escape_curl_config_value(&userpass)
        ));
    }
    fs::write(&cfg_path, cfg.as_bytes()).map_err(|e| e.to_string())?;
    set_owner_only_perms(&cfg_path);
    let _cfg_guard = TempFileGuard(cfg_path.clone());

    let use_smtps = input.security.eq_ignore_ascii_case("smtps") || input.port == 465;
    let url = if use_smtps {
        format!("smtps://{host}:{}", input.port)
    } else {
        format!("smtp://{host}:{}", input.port)
    };

    let mut cmd = Command::new("curl");
    cmd.args([
        "--silent",
        "--show-error",
        "--fail-with-body",
        "--connect-timeout",
        "15",
        "--max-time",
        "45",
        "--url",
        &url,
    ]);
    if !use_smtps {
        cmd.arg("--ssl-reqd");
    }
    cmd.args(["--mail-from", &from_email]);
    for addr in &to_list {
        cmd.args(["--mail-rcpt", addr]);
    }
    for addr in &cc_list {
        cmd.args(["--mail-rcpt", addr]);
    }
    cmd.arg("--upload-file").arg(&mime_path);
    if !cfg.is_empty() {
        cmd.arg("-K").arg(&cfg_path);
    }

    let output = cmd
        .output()
        .map_err(|e| format!("Failed to invoke curl for SMTP sending: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let detail = if !stderr.is_empty() { stderr } else { stdout };
        return Err(format!("SMTP send failed: {detail}"));
    }

    Ok(())
}

#[tauri::command]
pub async fn send_smtp_email(input: SendSmtpEmailInput) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || send_smtp_email_blocking(input))
        .await
        .map_err(|e| format!("Email task failed: {e}"))?
}

#[cfg(target_os = "macos")]
fn escape_applescript_string(raw: &str) -> String {
    raw.replace('\\', "\\\\").replace('"', "\\\"")
}

fn draft_email_in_mail_app_blocking(
    to_email: String,
    cc_email: String,
    subject: String,
    body: String,
    attachment_name: String,
    attachment_bytes: Vec<u8>,
) -> Result<String, String> {
    let dir = std::env::temp_dir()
        .join("ac-check-writer")
        .join("email-attachments");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    set_owner_only_dir_perms(&dir);
    let safe_name = sanitize_filename(&attachment_name);
    let attach_path = dir.join(&safe_name);
    fs::write(&attach_path, &attachment_bytes).map_err(|e| e.to_string())?;
    set_owner_only_perms(&attach_path);

    #[cfg(target_os = "macos")]
    {
        let mut script = format!(
            "tell application \"Mail\"\n\
             set newMsg to make new outgoing message with properties {{subject:\"{}\", content:\"{}\\n\\n\", visible:true}}\n\
             tell newMsg\n",
            escape_applescript_string(&subject),
            escape_applescript_string(&body)
        );
        for addr in to_email.split(',').map(|s| s.trim()).filter(|s| !s.is_empty()) {
            script.push_str(&format!(
                "make new to recipient at end of to recipients with properties {{address:\"{}\"}}\n",
                escape_applescript_string(addr)
            ));
        }
        for addr in cc_email.split(',').map(|s| s.trim()).filter(|s| !s.is_empty()) {
            script.push_str(&format!(
                "make new cc recipient at end of cc recipients with properties {{address:\"{}\"}}\n",
                escape_applescript_string(addr)
            ));
        }
        if !attachment_bytes.is_empty() {
            script.push_str(&format!(
                "make new attachment with properties {{file name:(POSIX file \"{}\")}} at after the last paragraph\n",
                escape_applescript_string(&attach_path.to_string_lossy())
            ));
        }
        script.push_str("end tell\nactivate\nend tell");

        let output = Command::new("osascript")
            .args(["-e", &script])
            .output()
            .map_err(|e| format!("Failed to open Mail app: {e}"))?;
        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(format!("Could not draft email in Mail app: {err}"));
        }
        Ok(attach_path.to_string_lossy().to_string())
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = (to_email, cc_email, subject, body);
        Err("Opening Mail.app is only supported on macOS. Please configure SMTP in Settings → AI OCR & CPA Email.".to_string())
    }
}

#[tauri::command]
pub async fn draft_email_in_mail_app(
    to_email: String,
    cc_email: String,
    subject: String,
    body: String,
    attachment_name: String,
    attachment_bytes: Vec<u8>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        draft_email_in_mail_app_blocking(
            to_email,
            cc_email,
            subject,
            body,
            attachment_name,
            attachment_bytes,
        )
    })
    .await
    .map_err(|e| format!("Mail app task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_smtp_input() -> SendSmtpEmailInput {
        SendSmtpEmailInput {
            host: "smtp.example.com".to_string(),
            port: 587,
            security: "starttls".to_string(),
            username: String::new(),
            password: String::new(),
            from_email: "sender@example.com".to_string(),
            from_name: "AC Check Writer".to_string(),
            to_email: "cpa@example.com".to_string(),
            cc_email: String::new(),
            subject: "Quarterly Report".to_string(),
            body: "See attached.".to_string(),
            attachment_name: "report.xlsx".to_string(),
            attachment_bytes: Vec::new(),
        }
    }

    #[test]
    fn base64_encode_wrapped_handles_empty_padding_and_wrapping() {
        assert_eq!(base64_encode_wrapped(b""), "");
        assert_eq!(base64_encode_wrapped(b"a"), "YQ==\r\n");
        assert_eq!(base64_encode_wrapped(b"ab"), "YWI=\r\n");
        assert_eq!(base64_encode_wrapped(b"abc"), "YWJj\r\n");

        // 60 bytes encodes to 80 base64 characters -> wraps at 76 columns + 4 remaining
        let input = vec![b'x'; 60];
        let encoded = base64_encode_wrapped(&input);
        let lines: Vec<&str> = encoded.split("\r\n").collect();
        assert_eq!(lines.len(), 3);
        assert_eq!(lines[0].len(), 76);
        assert_eq!(lines[1].len(), 4);
        assert_eq!(lines[2], "");
    }

    #[test]
    fn sanitize_header_strips_crlf_and_trims() {
        assert_eq!(
            sanitize_header("  Hello\r\nBcc: attacker@evil.example \n"),
            "Hello  Bcc: attacker@evil.example"
        );
    }

    #[test]
    fn sanitize_filename_strips_traversal_and_invalid_chars() {
        assert_eq!(sanitize_filename("../../secret.pdf"), "secret.pdf");
        assert_eq!(sanitize_filename("Q1 report (final)?.xlsx"), "Q1 report _final__.xlsx");
        assert_eq!(sanitize_filename(""), "attachment.xlsx");
        assert_eq!(sanitize_filename("."), "attachment.xlsx");
        assert_eq!(sanitize_filename(".."), "attachment.xlsx");
    }

    #[test]
    fn escape_curl_config_value_escapes_backslashes_and_quotes() {
        assert_eq!(
            escape_curl_config_value(r#"user\"pass\n"#),
            r#"user\\\"pass\\n"#
        );
    }

    #[test]
    fn mime_type_for_filename_matches_known_extensions() {
        assert_eq!(
            mime_type_for_filename("report.xlsx"),
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );
        assert_eq!(
            mime_type_for_filename("REPORT.XLSX"),
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );
        assert_eq!(mime_type_for_filename("checks.csv"), "text/csv; charset=utf-8");
        assert_eq!(mime_type_for_filename("stub.pdf"), "application/pdf");
        assert_eq!(
            mime_type_for_filename("archive.bin"),
            "application/octet-stream"
        );
    }

    #[test]
    fn send_smtp_email_blocking_rejects_missing_required_fields() {
        let mut empty_host = sample_smtp_input();
        empty_host.host = "  \r\n ".to_string();
        assert!(send_smtp_email_blocking(empty_host).is_err());

        let mut zero_port = sample_smtp_input();
        zero_port.port = 0;
        assert!(send_smtp_email_blocking(zero_port).is_err());

        let mut empty_from = sample_smtp_input();
        empty_from.from_email = " ".to_string();
        assert!(send_smtp_email_blocking(empty_from).is_err());

        let mut empty_to = sample_smtp_input();
        empty_to.to_email = "\n".to_string();
        assert!(send_smtp_email_blocking(empty_to).is_err());

        let mut flag_host = sample_smtp_input();
        flag_host.host = "--config".to_string();
        assert!(send_smtp_email_blocking(flag_host).is_err());

        let mut flag_from = sample_smtp_input();
        flag_from.from_email = "-evil@example.com".to_string();
        assert!(send_smtp_email_blocking(flag_from).is_err());

        let mut bad_cc = sample_smtp_input();
        bad_cc.cc_email = "good@example.com, not-an-email".to_string();
        assert!(send_smtp_email_blocking(bad_cc).is_err());
    }

    #[test]
    fn validate_smtp_host_and_email_address_reject_injection() {
        assert!(validate_smtp_host("smtp.gmail.com").is_ok());
        assert!(validate_smtp_host("-oProxyCommand=id").is_err());
        assert!(validate_smtp_host("smtp.gmail.com/path").is_err());
        assert!(validate_email_address("cpa@example.com").is_ok());
        assert!(validate_email_address("-a@example.com").is_err());
        assert!(validate_email_address("missing-at.example.com").is_err());
    }

    #[test]
    fn temp_file_guard_removes_file_on_drop() {
        let path = std::env::temp_dir().join(format!(
            "ac-check-writer-email-guard-{}-{}.tmp",
            std::process::id(),
            unique_stamp()
        ));
        fs::write(&path, b"temp").expect("should create temp file");
        assert!(path.exists());
        {
            let _guard = TempFileGuard(path.clone());
            assert!(path.exists());
        }
        assert!(!path.exists());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn escape_applescript_string_escapes_backslashes_and_quotes() {
        assert_eq!(
            escape_applescript_string(r#"Say "hi" \ bye"#),
            r#"Say \"hi\" \\ bye"#
        );
    }
}
