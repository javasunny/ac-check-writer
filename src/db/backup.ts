import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "./client";
import type { SqlDb } from "./profiles";
import type { SettingRecord } from "./types";

export interface BackupFileInfo {
  file_name: string;
  size_bytes: number;
  modified_epoch_secs: number;
}

export async function listSettings(db: SqlDb): Promise<SettingRecord[]> {
  return db.select<SettingRecord[]>(`SELECT * FROM settings ORDER BY key ASC`);
}

export async function setSetting(
  db: SqlDb,
  key: string,
  value: string
): Promise<void> {
  await db.execute(
    `INSERT INTO settings (key, value, updated_at)
     VALUES ($1, $2, datetime('now'))
     ON CONFLICT (key) DO UPDATE SET
       value = excluded.value,
       updated_at = datetime('now')`,
    [key, value]
  );
}

export async function getBackupRetentionCount(db: SqlDb): Promise<number> {
  const rows = await db.select<{ value: string }[]>(
    `SELECT value FROM settings WHERE key = 'backup_retention_count'`
  );
  const parsed = Number.parseInt(rows[0]?.value ?? "10", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 10;
}

export async function runAutoBackupOnStartup(db: SqlDb): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  try {
    const keepCount = await getBackupRetentionCount(db);
    return await invoke<string | null>("auto_backup_db", { keepCount });
  } catch {
    return null;
  }
}

export async function listAutoBackups(): Promise<BackupFileInfo[]> {
  if (!isTauriRuntime()) return [];
  return invoke<BackupFileInfo[]>("list_auto_backups");
}

export async function exportDatabaseBackup(destPath: string): Promise<void> {
  await invoke("export_db_backup", { destPath });
}

export async function importDatabaseBackup(srcPath: string): Promise<string> {
  return invoke<string>("import_db_backup", { srcPath });
}
