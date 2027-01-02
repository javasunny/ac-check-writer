import { invoke } from "@tauri-apps/api/core";
import Database from "@tauri-apps/plugin-sql";
import { createMemorySqliteDb } from "./browserSqlite";
import { ALL_MIGRATIONS_SQL } from "./migrations";
import type { SqlDb } from "./profiles";

export const DB_URL = "sqlite:ac_check_writer.db";

let dbPromise: Promise<SqlDb> | null = null;
let activeTauriDb: Database | null = null;

export function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    ("__TAURI_INTERNALS__" in window || "__TAURI__" in window)
  );
}

export async function getDb(): Promise<SqlDb> {
  if (!dbPromise) {
    dbPromise = (async () => {
      if (isTauriRuntime()) {
        const dbUrl = await invoke<string>("get_db_url");
        const db = await Database.load(dbUrl);
        await db.execute("PRAGMA foreign_keys = ON;");
        activeTauriDb = db;
        return db;
      }
      return createMemorySqliteDb({
        initialSql: ALL_MIGRATIONS_SQL,
        wasmUrl: "/sql-wasm.wasm",
      });
    })();
  }
  return dbPromise;
}

export async function closeDb(): Promise<void> {
  const current = activeTauriDb;
  activeTauriDb = null;
  dbPromise = null;
  if (current) {
    await current.close();
  }
}

export function resetDbClientForTests(): void {
  activeTauriDb = null;
  dbPromise = null;
}
