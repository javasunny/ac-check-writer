import initSqlJs, { type Database as SqlJsDatabase, type SqlJsStatic } from "sql.js";
import type { SqlDb } from "./profiles";

function convertPgPlaceholdersToSqlite(sql: string): string {
  // Replace $1, $2, ... with ?1, ?2, ... outside single-quoted string literals
  let out = "";
  let inSingleQuote = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      out += ch;
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "'";
        i++;
      } else {
        inSingleQuote = !inSingleQuote;
      }
      continue;
    }
    if (!inSingleQuote && ch === "$" && /\d/.test(sql[i + 1] ?? "")) {
      let j = i + 1;
      while (j < sql.length && /\d/.test(sql[j])) {
        j++;
      }
      out += `?${sql.slice(i + 1, j)}`;
      i = j - 1;
      continue;
    }
    out += ch;
  }
  return out;
}

function normalizeBindValues(bindValues?: unknown[]): (string | number | null | Uint8Array)[] {
  if (!bindValues) return [];
  return bindValues.map((v) => {
    if (v === undefined || v === null) return null;
    if (typeof v === "boolean") return v ? 1 : 0;
    if (typeof v === "number" || typeof v === "string" || v instanceof Uint8Array) {
      return v;
    }
    return String(v);
  });
}

class SqlJsAdapter implements SqlDb {
  private readonly db: SqlJsDatabase;

  constructor(db: SqlJsDatabase) {
    this.db = db;
  }

  async execute(
    query: string,
    bindValues?: unknown[]
  ): Promise<{ rowsAffected: number; lastInsertId?: number }> {
    const sql = convertPgPlaceholdersToSqlite(query);
    const params = normalizeBindValues(bindValues);

    if (params.length > 0) {
      this.db.run(sql, params);
    } else {
      this.db.run(sql);
    }

    const changesRes = this.db.exec("SELECT changes()");
    const rowsAffected = Number(changesRes[0]?.values[0]?.[0] ?? 0);
    const idRes = this.db.exec("SELECT last_insert_rowid()");
    const lastInsertId = Number(idRes[0]?.values[0]?.[0] ?? 0);

    return { rowsAffected, lastInsertId };
  }

  async select<T>(query: string, bindValues?: unknown[]): Promise<T> {
    const sql = convertPgPlaceholdersToSqlite(query);
    const params = normalizeBindValues(bindValues);
    const stmt = this.db.prepare(sql);
    try {
      if (params.length > 0) {
        stmt.bind(params);
      }
      const rows: Record<string, unknown>[] = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject());
      }
      return rows as unknown as T;
    } finally {
      stmt.free();
    }
  }
}

export interface MemorySqliteOptions {
  initialSql: string;
  wasmUrl?: string;
  wasmBinary?: ArrayBuffer;
}

export async function createMemorySqliteDb(
  options: MemorySqliteOptions
): Promise<SqlDb> {
  const initArgs: Parameters<SqlJsStatic["Database"] extends never ? never : typeof initSqlJs>[0] = {};
  if (options.wasmBinary) {
    initArgs.wasmBinary = options.wasmBinary;
  } else if (options.wasmUrl) {
    initArgs.locateFile = () => options.wasmUrl!;
  }

  const SQL = await initSqlJs(initArgs);
  const db = new SQL.Database();
  db.run("PRAGMA foreign_keys = ON;");
  db.exec(options.initialSql);
  return new SqlJsAdapter(db);
}
