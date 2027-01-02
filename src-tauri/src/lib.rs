mod email;
mod lan_upload;

use serde::Serialize;
use std::fs;
use std::path::PathBuf;
#[cfg(not(target_os = "macos"))]
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use tauri_plugin_sql::{Migration, MigrationKind};

#[cfg(debug_assertions)]
const DB_FILENAME: &str = "ac_check_writer_dev.db";
#[cfg(debug_assertions)]
const DB_URL: &str = "sqlite:ac_check_writer_dev.db";
#[cfg(debug_assertions)]
const BACKUPS_DIR_NAME: &str = "backups-dev";

#[cfg(not(debug_assertions))]
const DB_FILENAME: &str = "ac_check_writer.db";
#[cfg(not(debug_assertions))]
const DB_URL: &str = "sqlite:ac_check_writer.db";
#[cfg(not(debug_assertions))]
const BACKUPS_DIR_NAME: &str = "backups";

const SQLITE_MAGIC: &[u8] = b"SQLite format 3\0";

#[derive(Debug, Serialize)]
pub struct BackupFileInfo {
    pub file_name: String,
    pub size_bytes: u64,
    pub modified_epoch_secs: u64,
}

fn db_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(dir.join(DB_FILENAME))
}

fn backups_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(dir.join(BACKUPS_DIR_NAME))
}

#[tauri::command]
fn get_db_url() -> String {
    DB_URL.to_string()
}

fn now_stamp() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[tauri::command]
fn auto_backup_db(app: AppHandle, keep_count: usize) -> Result<Option<String>, String> {
    let src = db_path(&app)?;
    if !src.exists() {
        return Ok(None);
    }

    let dir = backups_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let file_name = format!("ac_check_writer_backup_{}.db", now_stamp());
    let dest = dir.join(&file_name);
    fs::copy(&src, &dest).map_err(|e| e.to_string())?;

    let keep = keep_count.max(1);
    let mut entries: Vec<(u64, PathBuf)> = fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let p = e.path();
            if p.extension().and_then(|s| s.to_str()) != Some("db") {
                return None;
            }
            let modified = e
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            Some((modified, p))
        })
        .collect();

    entries.sort_by_key(|a| std::cmp::Reverse(a.0));
    for (_, old_path) in entries.into_iter().skip(keep) {
        let _ = fs::remove_file(old_path);
    }

    Ok(Some(file_name))
}

#[tauri::command]
fn list_auto_backups(app: AppHandle) -> Result<Vec<BackupFileInfo>, String> {
    let dir = backups_dir(&app)?;
    if !dir.exists() {
        return Ok(Vec::new());
    }

    let mut out: Vec<BackupFileInfo> = fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let p = e.path();
            if p.extension().and_then(|s| s.to_str()) != Some("db") {
                return None;
            }
            let meta = e.metadata().ok()?;
            let modified_epoch_secs = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            Some(BackupFileInfo {
                file_name: p.file_name()?.to_string_lossy().to_string(),
                size_bytes: meta.len(),
                modified_epoch_secs,
            })
        })
        .collect();

    out.sort_by_key(|a| std::cmp::Reverse(a.modified_epoch_secs));
    Ok(out)
}

#[tauri::command]
fn export_db_backup(app: AppHandle, dest_path: String) -> Result<(), String> {
    let src = db_path(&app)?;
    if !src.exists() {
        return Err("Database file does not exist yet.".to_string());
    }
    fs::copy(&src, dest_path).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn import_db_backup(app: AppHandle, src_path: String) -> Result<String, String> {
    let src = PathBuf::from(&src_path);
    if !src.exists() {
        return Err("Selected backup file does not exist.".to_string());
    }
    let bytes = fs::read(&src).map_err(|e| e.to_string())?;
    if bytes.len() < SQLITE_MAGIC.len() || &bytes[..SQLITE_MAGIC.len()] != SQLITE_MAGIC {
        return Err("Selected file is not a valid SQLite database.".to_string());
    }

    let dest = db_path(&app)?;
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    let mut safety_name = String::new();
    if dest.exists() {
        let dir = backups_dir(&app)?;
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        safety_name = format!("pre_restore_safety_{}.db", now_stamp());
        fs::copy(&dest, dir.join(&safety_name)).map_err(|e| e.to_string())?;
    }

    fs::write(&dest, bytes).map_err(|e| e.to_string())?;
    Ok(safety_name)
}

#[cfg(target_os = "macos")]
extern "C" {
    fn macos_print_pdf_bytes(
        bytes: *const u8,
        len: usize,
        ns_window_ptr: *mut std::ffi::c_void,
    ) -> i32;
}

#[tauri::command]
async fn print_pdf(
    window: tauri::WebviewWindow,
    file_name: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        let _ = file_name;
        let (tx, rx) = std::sync::mpsc::channel::<Result<(), String>>();
        let win = window.clone();
        window
            .run_on_main_thread(move || {
                let ns_win = win.ns_window().unwrap_or(std::ptr::null_mut());
                let code = unsafe { macos_print_pdf_bytes(bytes.as_ptr(), bytes.len(), ns_win) };
                let res = if code == 0 {
                    Ok(())
                } else {
                    Err(format!("Failed to open native print dialog (code {code})"))
                };
                let _ = tx.send(res);
            })
            .map_err(|e| format!("Failed to dispatch print dialog on main thread: {e}"))?;

        rx.recv()
            .map_err(|e| format!("Print dialog channel closed unexpectedly: {e}"))??;
        Ok("native".to_string())
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = window;
        let base = std::path::Path::new(&file_name)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("document.pdf");
        let mut safe_name: String = base
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        if safe_name.is_empty() || safe_name == "." || safe_name == ".." {
            safe_name = "document.pdf".to_string();
        }
        if !safe_name.to_ascii_lowercase().ends_with(".pdf") {
            safe_name.push_str(".pdf");
        }

        let dir = std::env::temp_dir().join("ac-check-writer");
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let dest = dir.join(format!("{}_{}", now_stamp(), safe_name));
        fs::write(&dest, bytes).map_err(|e| e.to_string())?;

        #[cfg(target_os = "windows")]
        {
            let dest_str = dest.to_string_lossy().to_string();
            let escaped = dest_str.replace('\'', "''");
            let ps_script = format!("Start-Process -FilePath '{escaped}' -Verb Print");
            if Command::new("powershell")
                .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &ps_script])
                .spawn()
                .is_ok()
            {
                return Ok("native".to_string());
            }
            Command::new("cmd")
                .args(["/C", "start", "", &dest_str])
                .spawn()
                .map_err(|e| format!("Failed to open PDF viewer: {e}"))?;
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            Command::new("xdg-open")
                .arg(&dest)
                .spawn()
                .map_err(|e| format!("Failed to open PDF viewer: {e}"))?;
        }

        Ok("external".to_string())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let migrations = vec![
        Migration {
            version: 1,
            description: "initial_schema",
            sql: include_str!("../migrations/0001_initial.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "employee_rate_history",
            sql: include_str!("../migrations/0002_employee_rate_history.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "check_pro_fields",
            sql: include_str!("../migrations/0003_check_pro_fields.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "categories_and_1099",
            sql: include_str!("../migrations/0004_categories_and_1099.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "paycheck_timecards",
            sql: include_str!("../migrations/0005_timecards.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 6,
            description: "backfill_employee_rate_history",
            sql: include_str!("../migrations/0006_backfill_employee_rate_history.sql"),
            kind: MigrationKind::Up,
        },
    ];

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(DB_URL, migrations)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            get_db_url,
            auto_backup_db,
            list_auto_backups,
            export_db_backup,
            import_db_backup,
            print_pdf,
            lan_upload::start_lan_upload_session,
            lan_upload::stop_lan_upload_session,
            email::send_smtp_email,
            email::draft_email_in_mail_app
        ])
        .run(tauri::generate_context!())
        .expect("error while running AC Check Writer");
}
