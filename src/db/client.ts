import { invoke } from "@tauri-apps/api/core";
import Database from "@tauri-apps/plugin-sql";
import initialSql from "../../src-tauri/migrations/0001_initial.sql?raw";
import rateHistorySql from "../../src-tauri/migrations/0002_employee_rate_history.sql?raw";
import checkProSql from "../../src-tauri/migrations/0003_check_pro_fields.sql?raw";
import categories1099Sql from "../../src-tauri/migrations/0004_categories_and_1099.sql?raw";
import timecardsSql from "../../src-tauri/migrations/0005_timecards.sql?raw";
import backfillRateHistorySql from "../../src-tauri/migrations/0006_backfill_employee_rate_history.sql?raw";
import { createMemorySqliteDb } from "./browserSqlite";
import type { SqlDb } from "./profiles";

export const DB_URL = "sqlite:ac_check_writer.db";

let dbPromise: Promise<SqlDb> | null = null;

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
        return db;
      }
      return createMemorySqliteDb({
        initialSql: `${initialSql}\n${rateHistorySql}\n${checkProSql}\n${categories1099Sql}\n${timecardsSql}\n${backfillRateHistorySql}`,
        wasmUrl: "/sql-wasm.wasm",
      });
    })();
  }
  return dbPromise;
}

export function resetDbClientForTests(): void {
  dbPromise = null;
}
