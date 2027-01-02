use serde::Deserialize;
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

const DEFAULT_GEMINI_MODEL: &str = "gemini-2.5-flash";
const DEFAULT_OPENAI_MODEL: &str = "gpt-4o-mini";
const DEFAULT_OPENAI_BASE_URL: &str = "https://api.openai.com/v1";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunTimecardOcrInput {
    pub provider: String, // "gemini" | "openai"
    pub api_key: String,
    pub model: String,
    pub base_url: String,
    pub prompt: String,
    pub image_mime: String,
    pub image_base64: String,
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

struct TempFileGuard(PathBuf);

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn escape_curl_config_value(raw: &str) -> String {
    raw.replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace(['\r', '\n'], "")
}

fn validate_model_name(raw: &str, fallback: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    let candidate = if trimmed.is_empty() { fallback } else { trimmed };
    if candidate.len() > 128
        || !candidate
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':'))
    {
        return Err("Invalid OCR model name.".to_string());
    }
    Ok(candidate.to_string())
}

fn validate_openai_base_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    let candidate = if trimmed.is_empty() {
        DEFAULT_OPENAI_BASE_URL
    } else {
        trimmed
    };
    if candidate.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Invalid OCR base URL.".to_string());
    }
    let lower = candidate.to_ascii_lowercase();
    let allowed = lower.starts_with("https://")
        || lower.starts_with("http://localhost")
        || lower.starts_with("http://127.0.0.1");
    if !allowed {
        return Err(
            "OCR Base URL must use https:// (or http://localhost / http://127.0.0.1)."
                .to_string(),
        );
    }
    Ok(candidate.to_string())
}

fn extract_gemini_text(raw_json: &str) -> Result<String, String> {
    let data: Value = serde_json::from_str(raw_json)
        .map_err(|e| format!("Invalid JSON returned by Gemini OCR: {e}"))?;
    let text = data
        .get("candidates")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("content"))
        .and_then(|c| c.get("parts"))
        .and_then(|p| p.get(0))
        .and_then(|p| p.get("text"))
        .and_then(|t| t.as_str())
        .unwrap_or("");
    if text.trim().is_empty() {
        return Err("Gemini returned an empty OCR response.".to_string());
    }
    Ok(text.to_string())
}

fn extract_openai_text(raw_json: &str) -> Result<String, String> {
    let data: Value = serde_json::from_str(raw_json)
        .map_err(|e| format!("Invalid JSON returned by Vision OCR: {e}"))?;
    let text = data
        .get("choices")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|t| t.as_str())
        .unwrap_or("");
    if text.trim().is_empty() {
        return Err("Vision model returned an empty OCR response.".to_string());
    }
    Ok(text.to_string())
}

fn validate_image_mime(raw: &str) -> Result<&'static str, String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "image/jpeg" | "image/jpg" => Ok("image/jpeg"),
        "image/png" => Ok("image/png"),
        "image/webp" => Ok("image/webp"),
        _ => Err("Unsupported image MIME type for OCR.".to_string()),
    }
}

fn run_timecard_ocr_blocking(input: RunTimecardOcrInput) -> Result<String, String> {
    let api_key = input.api_key.trim();
    if api_key.is_empty() {
        return Err(
            "AI OCR API Key is not configured. Open Settings → AI OCR & CPA Email to add your key."
                .to_string(),
        );
    }
    if api_key.chars().any(|c| c == '\r' || c == '\n') {
        return Err("Invalid API key characters.".to_string());
    }
    if input.image_base64.trim().is_empty() {
        return Err("Timecard image data is empty.".to_string());
    }
    let mime = validate_image_mime(&input.image_mime)?;
    let is_openai = input.provider.trim().eq_ignore_ascii_case("openai");

    let (url, auth_header, payload_json) = if !is_openai {
        let model = validate_model_name(&input.model, DEFAULT_GEMINI_MODEL)?;
        let endpoint = format!(
            "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        );
        let body = json!({
            "contents": [{
                "parts": [
                    { "text": input.prompt },
                    { "inline_data": { "mime_type": mime, "data": input.image_base64.trim() } }
                ]
            }],
            "generationConfig": {
                "temperature": 0,
                "responseMimeType": "application/json"
            }
        });
        (
            endpoint,
            format!("x-goog-api-key: {api_key}"),
            serde_json::to_vec(&body).map_err(|e| e.to_string())?,
        )
    } else {
        let base_url = validate_openai_base_url(&input.base_url)?;
        let model = validate_model_name(&input.model, DEFAULT_OPENAI_MODEL)?;
        let endpoint = format!("{base_url}/chat/completions");
        let data_url = format!("data:{mime};base64,{}", input.image_base64.trim());
        let body = json!({
            "model": model,
            "temperature": 0,
            "response_format": { "type": "json_object" },
            "messages": [{
                "role": "user",
                "content": [
                    { "type": "text", "text": input.prompt },
                    { "type": "image_url", "image_url": { "url": data_url } }
                ]
            }]
        });
        (
            endpoint,
            format!("Authorization: Bearer {api_key}"),
            serde_json::to_vec(&body).map_err(|e| e.to_string())?,
        )
    };

    let tmp_dir = std::env::temp_dir().join("ac-check-writer-ocr");
    fs::create_dir_all(&tmp_dir).map_err(|e| e.to_string())?;
    set_owner_only_dir_perms(&tmp_dir);

    let stamp = unique_stamp();
    let cfg_path = tmp_dir.join(format!("cfg_{stamp}.txt"));
    let body_path = tmp_dir.join(format!("body_{stamp}.json"));

    let cfg = format!(
        "header = \"Content-Type: application/json\"\nheader = \"{}\"\n",
        escape_curl_config_value(&auth_header)
    );
    fs::write(&cfg_path, cfg.as_bytes()).map_err(|e| e.to_string())?;
    set_owner_only_perms(&cfg_path);
    let _cfg_guard = TempFileGuard(cfg_path.clone());

    fs::write(&body_path, &payload_json).map_err(|e| e.to_string())?;
    set_owner_only_perms(&body_path);
    let _body_guard = TempFileGuard(body_path.clone());

    let output = Command::new("curl")
        .args([
            "--silent",
            "--show-error",
            "--connect-timeout",
            "15",
            "--max-time",
            "60",
            "--write-out",
            "\n%{http_code}",
            "-X",
            "POST",
            "--url",
            &url,
            "-K",
        ])
        .arg(&cfg_path)
        .arg("--data-binary")
        .arg(format!("@{}", body_path.to_string_lossy()))
        .output()
        .map_err(|e| format!("Failed to invoke curl for OCR request: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!("OCR request failed: {stderr}"));
    }

    let raw = String::from_utf8_lossy(&output.stdout);
    let (resp_body, status_str) = match raw.rsplit_once('\n') {
        Some((b, code)) => (b, code.trim()),
        None => (raw.as_ref(), ""),
    };
    let status_code: u16 = status_str.parse().unwrap_or(0);
    if !(200..300).contains(&status_code) {
        let snippet: String = resp_body.chars().take(240).collect();
        let label = if is_openai { "Vision OCR" } else { "Gemini OCR" };
        return Err(format!("{label} failed ({status_code}): {snippet}"));
    }

    if is_openai {
        extract_openai_text(resp_body)
    } else {
        extract_gemini_text(resp_body)
    }
}

#[tauri::command]
pub async fn run_timecard_ocr(input: RunTimecardOcrInput) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || run_timecard_ocr_blocking(input))
        .await
        .map_err(|e| format!("OCR task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_model_name_accepts_standard_models_and_rejects_injection() {
        assert_eq!(
            validate_model_name("", DEFAULT_GEMINI_MODEL).unwrap(),
            DEFAULT_GEMINI_MODEL
        );
        assert_eq!(
            validate_model_name("gemini-2.5-flash", DEFAULT_GEMINI_MODEL).unwrap(),
            "gemini-2.5-flash"
        );
        assert_eq!(
            validate_model_name("gpt-4o-mini:2024", DEFAULT_OPENAI_MODEL).unwrap(),
            "gpt-4o-mini:2024"
        );
        assert!(validate_model_name("../other", DEFAULT_GEMINI_MODEL).is_err());
        assert!(validate_model_name("model?key=abc", DEFAULT_GEMINI_MODEL).is_err());
        assert!(validate_model_name("bad model", DEFAULT_GEMINI_MODEL).is_err());
    }

    #[test]
    fn validate_openai_base_url_enforces_https_or_loopback() {
        assert_eq!(
            validate_openai_base_url("").unwrap(),
            DEFAULT_OPENAI_BASE_URL
        );
        assert_eq!(
            validate_openai_base_url("https://api.example.com/v1/").unwrap(),
            "https://api.example.com/v1"
        );
        assert_eq!(
            validate_openai_base_url("http://localhost:11434/v1").unwrap(),
            "http://localhost:11434/v1"
        );
        assert_eq!(
            validate_openai_base_url("http://127.0.0.1:8080/v1").unwrap(),
            "http://127.0.0.1:8080/v1"
        );
        assert!(validate_openai_base_url("http://evil.example/v1").is_err());
        assert!(validate_openai_base_url("file:///etc/passwd").is_err());
        assert!(validate_openai_base_url("https://api.openai.com/v1\nfoo").is_err());
    }

    #[test]
    fn extract_texts_parse_gemini_and_openai_payloads() {
        let gemini = r#"{"candidates":[{"content":{"parts":[{"text":"{\"entries\":[]}"}]}}]}"#;
        assert_eq!(extract_gemini_text(gemini).unwrap(), r#"{"entries":[]}"#);
        assert!(extract_gemini_text(r#"{"candidates":[]}"#).is_err());

        let openai = r#"{"choices":[{"message":{"content":"{\"entries\":[]}"}}]}"#;
        assert_eq!(extract_openai_text(openai).unwrap(), r#"{"entries":[]}"#);
        assert!(extract_openai_text(r#"{"choices":[]}"#).is_err());
    }

    #[test]
    fn validate_image_mime_allowlists_supported_formats() {
        assert_eq!(validate_image_mime("image/jpeg").unwrap(), "image/jpeg");
        assert_eq!(validate_image_mime("IMAGE/PNG").unwrap(), "image/png");
        assert_eq!(validate_image_mime("image/webp").unwrap(), "image/webp");
        assert!(validate_image_mime("image/svg+xml").is_err());
        assert!(validate_image_mime("text/html").is_err());
    }
}
