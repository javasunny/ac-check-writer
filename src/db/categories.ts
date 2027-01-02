import { EXPENSE_CATEGORIES } from "../utils/formatters";
import type { SqlDb } from "./profiles";
import type { SqlExecutor } from "./seedDefaults";
import { withTransaction } from "./transactions";
import type { ExpenseCategory } from "./types";

export async function seedExpenseCategoriesForProfile(
  db: SqlExecutor,
  payerProfileId: number
): Promise<void> {
  for (let i = 0; i < EXPENSE_CATEGORIES.length; i++) {
    await db.execute(
      `INSERT OR IGNORE INTO expense_categories
        (payer_profile_id, name, is_system, sort_order, is_active)
       VALUES ($1, $2, 1, $3, 1)`,
      [payerProfileId, EXPENSE_CATEGORIES[i], (i + 1) * 10]
    );
  }
}

export async function listExpenseCategories(
  db: SqlDb,
  payerProfileId: number,
  includeInactive = false
): Promise<ExpenseCategory[]> {
  return db.select<ExpenseCategory[]>(
    `SELECT * FROM expense_categories
     WHERE payer_profile_id = $1 ${includeInactive ? "" : "AND is_active = 1"}
     ORDER BY is_active DESC, sort_order ASC, name COLLATE NOCASE ASC`,
    [payerProfileId]
  );
}

export async function createExpenseCategory(
  db: SqlDb,
  payerProfileId: number,
  name: string
): Promise<number> {
  const clean = name.trim();
  if (!clean) {
    throw new Error("Category name is required.");
  }
  const existing = await db.select<{ id: number }[]>(
    `SELECT id FROM expense_categories
     WHERE payer_profile_id = $1 AND name = $2 COLLATE NOCASE`,
    [payerProfileId, clean]
  );
  if (existing.length > 0) {
    throw new Error(`Category "${clean}" already exists.`);
  }
  const res = await db.execute(
    `INSERT INTO expense_categories
      (payer_profile_id, name, is_system, sort_order, is_active)
     VALUES ($1, $2, 0, 200, 1)`,
    [payerProfileId, clean]
  );
  return Number(res.lastInsertId);
}

export async function renameExpenseCategory(
  db: SqlDb,
  id: number,
  newName: string,
  updateExistingRecords = true
): Promise<void> {
  const clean = newName.trim();
  if (!clean) {
    throw new Error("Category name cannot be empty.");
  }

  await withTransaction(db, async () => {
    const rows = await db.select<ExpenseCategory[]>(
      `SELECT * FROM expense_categories WHERE id = $1`,
      [id]
    );
    const current = rows[0];
    if (!current) {
      throw new Error("Category not found.");
    }

    const dup = await db.select<{ id: number }[]>(
      `SELECT id FROM expense_categories
       WHERE payer_profile_id = $1 AND name = $2 COLLATE NOCASE AND id != $3`,
      [current.payer_profile_id, clean, id]
    );
    if (dup.length > 0) {
      throw new Error(`Category "${clean}" already exists.`);
    }

    await db.execute(
      `UPDATE expense_categories SET name = $1 WHERE id = $2`,
      [clean, id]
    );

    if (updateExistingRecords && current.name !== clean) {
      await db.execute(
        `UPDATE checks
         SET category = $1
         WHERE payer_profile_id = $2 AND category = $3`,
        [clean, current.payer_profile_id, current.name]
      );
      await db.execute(
        `UPDATE payees
         SET default_category = $1
         WHERE payer_profile_id = $2 AND default_category = $3`,
        [clean, current.payer_profile_id, current.name]
      );
    }
  });
}

export async function toggleExpenseCategoryActive(
  db: SqlDb,
  id: number,
  isActive: boolean
): Promise<void> {
  await db.execute(
    `UPDATE expense_categories SET is_active = $1 WHERE id = $2`,
    [isActive ? 1 : 0, id]
  );
}
