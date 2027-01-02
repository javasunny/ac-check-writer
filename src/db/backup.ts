import { invoke } from "@tauri-apps/api/core";
import initSqlJs, { type SqlJsStatic } from "sql.js";
import { closeDb, isTauriRuntime } from "./client";
import { LATEST_MIGRATION_VERSION } from "./migrations";
import type { SqlDb } from "./profiles";
import type { SettingRecord } from "./types";

const SQLITE_MAGIC_BYTES = new TextEncoder().encode("SQLite format 3\0");

export interface BackupFileInfo {
  file_name: string;
  size_bytes: number;
  modified_epoch_secs: number;
}

export interface BackupValidationResult {
  ok: boolean;
  schemaVersion: number | null;
  error?: string;
}

export async function validateBackupSqliteBytes(
  bytes: Uint8Array,
  wasmOptions?: { wasmUrl?: string; wasmBinary?: ArrayBuffer }
): Promise<BackupValidationResult> {
  if (bytes.byteLength < SQLITE_MAGIC_BYTES.byteLength) {
    return {
      ok: false,
      schemaVersion: null,
      error: "Selected file is not a valid SQLite database.",
    };
  }
  for (let i = 0; i < SQLITE_MAGIC_BYTES.byteLength; i++) {
    if (bytes[i] !== SQLITE_MAGIC_BYTES[i]) {
      return {
        ok: false,
        schemaVersion: null,
        error: "Selected file is not a valid SQLite database.",
      };
    }
  }

  const initArgs: Parameters<
    SqlJsStatic["Database"] extends never ? never : typeof initSqlJs
  >[0] = {};
  if (wasmOptions?.wasmBinary) {
    initArgs.wasmBinary = wasmOptions.wasmBinary;
  } else {
    initArgs.locateFile = () => wasmOptions?.wasmUrl ?? "/sql-wasm.wasm";
  }

  const SQL = await initSqlJs(initArgs);
  let tempDb: InstanceType<SqlJsStatic["Database"]> | null = null;
  try {
    tempDb = new SQL.Database(bytes);
    const integrityRes = tempDb.exec("PRAGMA integrity_check;");
    const integrityVal = String(integrityRes[0]?.values[0]?.[0] ?? "").toLowerCase();
    if (integrityVal !== "ok") {
      return {
        ok: false,
        schemaVersion: null,
        error: `Backup integrity check failed: ${integrityVal || "unknown error"}.`,
      };
    }

    const coreTableRes = tempDb.exec(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'payer_profiles';"
    );
    if ((coreTableRes[0]?.values.length ?? 0) === 0) {
      return {
        ok: false,
        schemaVersion: null,
        error: "Selected SQLite file is not an AC Check Writer database (missing payer_profiles table).",
      };
    }

    let schemaVersion: number | null = null;
    const migTableRes = tempDb.exec(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = '_sqlx_migrations';"
    );
    if ((migTableRes[0]?.values.length ?? 0) > 0) {
      const maxRes = tempDb.exec("SELECT MAX(version) FROM _sqlx_migrations;");
      const rawMax = maxRes[0]?.values[0]?.[0];
      if (rawMax !== null && rawMax !== undefined) {
        const parsed = Number(rawMax);
        if (Number.isFinite(parsed)) {
          schemaVersion = parsed;
        }
      }
    }

    if (schemaVersion !== null && schemaVersion > LATEST_MIGRATION_VERSION) {
      return {
        ok: false,
        schemaVersion,
        error: `This backup was created by a newer version of AC Check Writer (schema v${schemaVersion} > app schema v${LATEST_MIGRATION_VERSION}). Please update the app first.`,
      };
    }

    return { ok: true, schemaVersion };
  } catch (err) {
    return {
      ok: false,
      schemaVersion: null,
      error: `Failed to validate backup file: ${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    tempDb?.close();
  }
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
    const destPath = await invoke<string | null>("prepare_auto_backup_path");
    if (!destPath) return null;
    try {
      await db.execute("VACUUM INTO $1", [destPath]);
      return await invoke<string>("finalize_auto_backup", {
        filePath: destPath,
        keepCount,
      });
    } catch {
      return await invoke<string | null>("auto_backup_db", { keepCount });
    }
  } catch {
    return null;
  }
}

export async function listAutoBackups(): Promise<BackupFileInfo[]> {
  if (!isTauriRuntime()) return [];
  return invoke<BackupFileInfo[]>("list_auto_backups");
}

export async function exportDatabaseBackup(
  db: SqlDb,
  destPath: string
): Promise<void> {
  const tmpPath = await invoke<string>("prepare_export_backup_path", { destPath });
  await db.execute("VACUUM INTO $1", [tmpPath]);
  await invoke("finalize_export_backup", { tmpPath, destPath });
}

export async function importDatabaseBackup(srcPath: string): Promise<string> {
  const rawBytes = await invoke<number[]>("read_backup_file_bytes", {
    srcPath,
    autoBackupName: null,
  });
  const validation = await validateBackupSqliteBytes(new Uint8Array(rawBytes));
  if (!validation.ok) {
    throw new Error(validation.error ?? "Backup validation failed.");
  }
  await closeDb();
  return invoke<string>("import_db_backup", { srcPath });
}

export async function restoreAutoBackup(fileName: string): Promise<string> {
  const rawBytes = await invoke<number[]>("read_backup_file_bytes", {
    srcPath: null,
    autoBackupName: fileName,
  });
  const validation = await validateBackupSqliteBytes(new Uint8Array(rawBytes));
  if (!validation.ok) {
    throw new Error(validation.error ?? "Backup validation failed.");
  }
  await closeDb();
  return invoke<string>("restore_auto_backup", { fileName });
}
