import { isTauriRuntime } from "./client";
import type { SqlDb } from "./profiles";

let txQueue: Promise<void> = Promise.resolve();

/**
 * Serializes multi-statement write operations across callers.
 *
 * - In the browser/Vitest `sql.js` single-connection runtime, wraps `fn` in
 *   `BEGIN IMMEDIATE` / `COMMIT` (rolling back on error) for true atomicity.
 * - In Tauri's pooled `sqlx::SqlitePool` runtime, `BEGIN` and `COMMIT` cannot
 *   safely span separate `db.execute()` calls because each call may borrow a
 *   different pooled connection. Instead, callers execute serially under this
 *   queue and perform explicit compensating cleanup in their `catch` blocks.
 */
export async function withTransaction<T>(
  db: SqlDb,
  fn: () => Promise<T>
): Promise<T> {
  const prev = txQueue;
  let release!: () => void;
  txQueue = new Promise<void>((resolve) => {
    release = resolve;
  });

  await prev;
  try {
    if (!isTauriRuntime()) {
      await db.execute("BEGIN IMMEDIATE;");
      try {
        const result = await fn();
        await db.execute("COMMIT;");
        return result;
      } catch (err) {
        try {
          await db.execute("ROLLBACK;");
        } catch {
          // Ignore rollback error so original failure is surfaced
        }
        throw err;
      }
    }
    return await fn();
  } finally {
    release();
  }
}
