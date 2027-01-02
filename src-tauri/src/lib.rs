mod email;
mod lan_upload;
mod ocr;

use serde::Serialize;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
#[cfg(not(target_os = "macos"))]
use std::process::Command;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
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

fn unique_nanos() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0)
}

fn set_owner_only_file_perms(path: &Path) {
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

fn set_owner_only_dir_perms(path: &Path) {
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

fn remove_sqlite_sidecars(db_file: &Path) {
    for suffix in ["-wal", "-shm"] {
        let mut sidecar = OsString::from(db_file.as_os_str());
        sidecar.push(suffix);
        let sidecar_path = PathBuf::from(sidecar);
        if sidecar_path.exists() {
            let _ = fs::remove_file(sidecar_path);
        }
    }
}

fn is_safe_backup_filename(name: &str) -> bool {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        return false;
    }
    if trimmed.contains('/') || trimmed.contains('\\') || trimmed.contains("..") {
        return false;
    }
    let path = Path::new(trimmed);
    path.file_name().and_then(|s| s.to_str()) == Some(trimmed)
        && path.extension().and_then(|s| s.to_str()) == Some("db")
}

fn resolve_auto_backup_path(dir: &Path, file_name: &str) -> Result<PathBuf, String> {
    if !is_safe_backup_filename(file_name) {
        return Err("Invalid backup file name.".to_string());
    }
    Ok(dir.join(file_name.trim()))
}

fn prune_auto_backups(dir: &Path, keep_count: usize) -> Result<(), String> {
    let keep = keep_count.max(1);
    let mut entries: Vec<(u64, PathBuf)> = fs::read_dir(dir)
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
    Ok(())
}

fn replace_file_atomically(tmp_path: &Path, dest_path: &Path) -> Result<(), String> {
    set_owner_only_file_perms(tmp_path);
    if fs::rename(tmp_path, dest_path).is_ok() {
        return Ok(());
    }
    fs::copy(tmp_path, dest_path).map_err(|e| e.to_string())?;
    set_owner_only_file_perms(dest_path);
    let _ = fs::remove_file(tmp_path);
    Ok(())
}

#[tauri::command]
fn prepare_auto_backup_path(app: AppHandle) -> Result<Option<String>, String> {
    let src = db_path(&app)?;
    if !src.exists() {
        return Ok(None);
    }

    let dir = backups_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    set_owner_only_dir_perms(&dir);

    let file_name = format!("ac_check_writer_backup_{}.db", now_stamp());
    let dest = dir.join(file_name);
    if dest.exists() {
        let _ = fs::remove_file(&dest);
    }
    Ok(Some(dest.to_string_lossy().to_string()))
}

#[tauri::command]
fn finalize_auto_backup(
    app: AppHandle,
    file_path: String,
    keep_count: usize,
) -> Result<String, String> {
    let dir = backups_dir(&app)?;
    let target = PathBuf::from(&file_path);
    if target.parent() != Some(dir.as_path()) {
        return Err("Backup path must reside inside the backups directory.".to_string());
    }
    let file_name = target
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "Invalid backup file name.".to_string())?
        .to_string();
    if !is_safe_backup_filename(&file_name) || !target.exists() {
        return Err("Backup file was not created.".to_string());
    }

    set_owner_only_dir_perms(&dir);
    set_owner_only_file_perms(&target);
    if let Ok(main_db) = db_path(&app) {
        if main_db.exists() {
            set_owner_only_file_perms(&main_db);
        }
    }
    prune_auto_backups(&dir, keep_count)?;
    Ok(file_name)
}

#[tauri::command]
fn auto_backup_db(app: AppHandle, keep_count: usize) -> Result<Option<String>, String> {
    let src = db_path(&app)?;
    if !src.exists() {
        return Ok(None);
    }

    let dir = backups_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    set_owner_only_dir_perms(&dir);

    let file_name = format!("ac_check_writer_backup_{}.db", now_stamp());
    let dest = dir.join(&file_name);
    fs::copy(&src, &dest).map_err(|e| e.to_string())?;
    set_owner_only_file_perms(&dest);
    set_owner_only_file_perms(&src);
    prune_auto_backups(&dir, keep_count)?;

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
fn prepare_export_backup_path(dest_path: String) -> Result<String, String> {
    let dest = PathBuf::from(&dest_path);
    let parent = dest
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| "Invalid export destination path.".to_string())?;
    if !parent.exists() {
        return Err("Export destination directory does not exist.".to_string());
    }
    let tmp_name = format!(
        "{}.tmp.{}",
        dest.file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("backup.db"),
        unique_nanos()
    );
    let tmp_path = parent.join(tmp_name);
    if tmp_path.exists() {
        let _ = fs::remove_file(&tmp_path);
    }
    Ok(tmp_path.to_string_lossy().to_string())
}

#[tauri::command]
fn finalize_export_backup(tmp_path: String, dest_path: String) -> Result<(), String> {
    let tmp = PathBuf::from(&tmp_path);
    if !tmp.exists() {
        return Err("Exported temporary backup file was not created.".to_string());
    }
    let dest = PathBuf::from(&dest_path);
    replace_file_atomically(&tmp, &dest)
}

#[tauri::command]
fn read_backup_file_bytes(
    app: AppHandle,
    src_path: Option<String>,
    auto_backup_name: Option<String>,
) -> Result<Vec<u8>, String> {
    let target = match (src_path, auto_backup_name) {
        (Some(p), None) => PathBuf::from(p),
        (None, Some(name)) => {
            let dir = backups_dir(&app)?;
            resolve_auto_backup_path(&dir, &name)?
        }
        _ => return Err("Provide either src_path or auto_backup_name.".to_string()),
    };
    if !target.exists() {
        return Err("Selected backup file does not exist.".to_string());
    }
    fs::read(&target).map_err(|e| e.to_string())
}

fn restore_db_from_path(app: &AppHandle, src: &Path) -> Result<String, String> {
    if !src.exists() {
        return Err("Selected backup file does not exist.".to_string());
    }
    let bytes = fs::read(src).map_err(|e| e.to_string())?;
    if bytes.len() < SQLITE_MAGIC.len() || &bytes[..SQLITE_MAGIC.len()] != SQLITE_MAGIC {
        return Err("Selected file is not a valid SQLite database.".to_string());
    }

    let dest = db_path(app)?;
    let parent = dest
        .parent()
        .ok_or_else(|| "Unable to determine database directory.".to_string())?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;

    let mut safety_name = String::new();
    if dest.exists() {
        let dir = backups_dir(app)?;
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        set_owner_only_dir_perms(&dir);
        safety_name = format!("pre_restore_safety_{}.db", now_stamp());
        let safety_dest = dir.join(&safety_name);
        fs::copy(&dest, &safety_dest).map_err(|e| e.to_string())?;
        set_owner_only_file_perms(&safety_dest);
    }

    let tmp_path = parent.join(format!("{}.restore.{}", DB_FILENAME, unique_nanos()));
    fs::write(&tmp_path, &bytes).map_err(|e| e.to_string())?;
    set_owner_only_file_perms(&tmp_path);

    // Clear stale WAL/SHM sidecars before swapping in the restored database
    remove_sqlite_sidecars(&dest);
    if let Err(err) = replace_file_atomically(&tmp_path, &dest) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }
    Ok(safety_name)
}

#[tauri::command]
fn export_db_backup(app: AppHandle, dest_path: String) -> Result<(), String> {
    let src = db_path(&app)?;
    if !src.exists() {
        return Err("Database file does not exist yet.".to_string());
    }
    fs::copy(&src, &dest_path).map_err(|e| e.to_string())?;
    set_owner_only_file_perms(Path::new(&dest_path));
    Ok(())
}

#[tauri::command]
fn import_db_backup(app: AppHandle, src_path: String) -> Result<String, String> {
    let src = PathBuf::from(&src_path);
    restore_db_from_path(&app, &src)
}

#[tauri::command]
fn restore_auto_backup(app: AppHandle, file_name: String) -> Result<String, String> {
    let dir = backups_dir(&app)?;
    let src = resolve_auto_backup_path(&dir, &file_name)?;
    restore_db_from_path(&app, &src)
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
        set_owner_only_dir_perms(&dir);
        let dest = dir.join(format!("{}_{}", now_stamp(), safe_name));
        fs::write(&dest, bytes).map_err(|e| e.to_string())?;
        set_owner_only_file_perms(&dest);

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

fn cleanup_stale_temp_files_in_dir(dir: &Path, max_age: Duration) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let now = SystemTime::now();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            cleanup_stale_temp_files_in_dir(&path, max_age);
            continue;
        }
        let is_stale = entry
            .metadata()
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|modified| now.duration_since(modified).ok())
            .map(|age| age >= max_age)
            .unwrap_or(false);
        if is_stale {
            let _ = fs::remove_file(path);
        }
    }
}

fn cleanup_stale_temp_files(max_age: Duration) {
    let tmp = std::env::temp_dir();
    for sub in ["ac-check-writer", "ac-check-writer-mail", "ac-check-writer-ocr"] {
        cleanup_stale_temp_files_in_dir(&tmp.join(sub), max_age);
    }
}

fn build_migrations() -> Vec<Migration> {
    vec![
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
        Migration {
            version: 7,
            description: "phase2_foundation",
            sql: include_str!("../migrations/0007_phase2_foundation.sql"),
            kind: MigrationKind::Up,
        },
    ]
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let migrations = build_migrations();

    tauri::Builder::default()
        .setup(|_app| {
            cleanup_stale_temp_files(Duration::from_secs(3600));
            Ok(())
        })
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
            prepare_auto_backup_path,
            finalize_auto_backup,
            auto_backup_db,
            list_auto_backups,
            prepare_export_backup_path,
            finalize_export_backup,
            export_db_backup,
            read_backup_file_bytes,
            import_db_backup,
            restore_auto_backup,
            print_pdf,
            lan_upload::start_lan_upload_session,
            lan_upload::stop_lan_upload_session,
            email::send_smtp_email,
            email::draft_email_in_mail_app,
            ocr::run_timecard_ocr
        ])
        .run(tauri::generate_context!())
        .expect("error while running AC Check Writer");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrations_match_directory_files_and_sequence() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
        let mut files: Vec<(String, PathBuf)> = fs::read_dir(&dir)
            .expect("migrations directory should exist")
            .filter_map(|e| e.ok())
            .filter_map(|e| {
                let p = e.path();
                if p.extension().and_then(|s| s.to_str()) != Some("sql") {
                    return None;
                }
                let name = p.file_name()?.to_str()?.to_string();
                Some((name, p))
            })
            .collect();
        files.sort_by(|a, b| a.0.cmp(&b.0));

        let registered = build_migrations();
        assert_eq!(
            registered.len(),
            files.len(),
            "Every SQL file in src-tauri/migrations/ must be registered in build_migrations()"
        );

        for (idx, (mig, (file_name, path))) in registered.iter().zip(files.iter()).enumerate() {
            assert_eq!(
                mig.version,
                (idx + 1) as i64,
                "Migration {file_name} should have sequential version {}",
                idx + 1
            );
            let disk_sql = fs::read_to_string(path).expect("should read migration SQL file");
            assert_eq!(
                mig.sql, disk_sql,
                "Registered SQL for version {} must match {file_name}",
                mig.version
            );
        }
    }

    #[test]
    fn is_safe_backup_filename_rejects_traversal_and_non_db() {
        assert!(is_safe_backup_filename("ac_check_writer_backup_12345.db"));
        assert!(is_safe_backup_filename("pre_restore_safety_123.db"));
        assert!(!is_safe_backup_filename(""));
        assert!(!is_safe_backup_filename("."));
        assert!(!is_safe_backup_filename(".."));
        assert!(!is_safe_backup_filename("../evil.db"));
        assert!(!is_safe_backup_filename("sub/backup.db"));
        assert!(!is_safe_backup_filename(r"sub\backup.db"));
        assert!(!is_safe_backup_filename("backup.sqlite"));
        assert!(!is_safe_backup_filename("backup.db.txt"));
    }

    #[test]
    fn remove_sqlite_sidecars_removes_wal_and_shm_only() {
        let dir = std::env::temp_dir().join(format!(
            "ac-check-writer-sidecars-{}-{}",
            std::process::id(),
            unique_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        let db = dir.join("test.db");
        let wal = dir.join("test.db-wal");
        let shm = dir.join("test.db-shm");
        fs::write(&db, b"main").unwrap();
        fs::write(&wal, b"wal").unwrap();
        fs::write(&shm, b"shm").unwrap();

        remove_sqlite_sidecars(&db);
        assert!(db.exists());
        assert!(!wal.exists());
        assert!(!shm.exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn prune_auto_backups_keeps_newest_db_files() {
        let dir = std::env::temp_dir().join(format!(
            "ac-check-writer-prune-{}-{}",
            std::process::id(),
            unique_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        let non_db = dir.join("notes.txt");
        fs::write(&non_db, b"keep").unwrap();

        for i in 0..4 {
            let p = dir.join(format!("b_{i}.db"));
            fs::write(&p, b"db").unwrap();
            std::thread::sleep(std::time::Duration::from_millis(20));
        }

        prune_auto_backups(&dir, 2).unwrap();
        let remaining_db: Vec<String> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| n.ends_with(".db"))
            .collect();
        assert_eq!(remaining_db.len(), 2);
        assert!(non_db.exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn cleanup_stale_temp_files_in_dir_removes_expired_entries_recursively() {
        let dir = std::env::temp_dir().join(format!(
            "ac-check-writer-cleanup-{}-{}",
            std::process::id(),
            unique_nanos()
        ));
        let sub = dir.join("email-attachments");
        fs::create_dir_all(&sub).unwrap();
        let old_file = dir.join("old.pdf");
        let nested_old = sub.join("report.xlsx");
        fs::write(&old_file, b"pdf").unwrap();
        fs::write(&nested_old, b"xlsx").unwrap();

        std::thread::sleep(Duration::from_millis(30));
        let fresh_file = dir.join("fresh.pdf");
        fs::write(&fresh_file, b"new").unwrap();

        cleanup_stale_temp_files_in_dir(&dir, Duration::from_millis(20));
        assert!(!old_file.exists());
        assert!(!nested_old.exists());
        assert!(fresh_file.exists());

        let _ = fs::remove_dir_all(&dir);
    }
}
