import type { SqlDb } from "./profiles";
import type { Payee } from "./types";

export interface PayeeInput {
  name: string;
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  zip: string;
  default_memo: string;
  tax_id?: string;
  is_1099_eligible?: 0 | 1;
  default_category?: string;
}

export async function listPayees(
  db: SqlDb,
  payerProfileId: number,
  search?: string
): Promise<Payee[]> {
  const term = search?.trim();
  if (term) {
    return db.select<Payee[]>(
      `SELECT * FROM payees
       WHERE payer_profile_id = $1 AND (name LIKE $2 OR default_memo LIKE $2)
       ORDER BY name COLLATE NOCASE ASC`,
      [payerProfileId, `%${term}%`]
    );
  }
  return db.select<Payee[]>(
    `SELECT * FROM payees
     WHERE payer_profile_id = $1
     ORDER BY name COLLATE NOCASE ASC`,
    [payerProfileId]
  );
}

export async function createPayee(
  db: SqlDb,
  payerProfileId: number,
  input: PayeeInput
): Promise<number> {
  const result = await db.execute(
    `INSERT INTO payees (
      payer_profile_id, name, address_line1, address_line2, city, state, zip,
      default_memo, tax_id, is_1099_eligible, default_category
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      payerProfileId,
      input.name.trim(),
      input.address_line1.trim(),
      input.address_line2.trim(),
      input.city.trim(),
      input.state.trim(),
      input.zip.trim(),
      input.default_memo.trim(),
      (input.tax_id ?? "").trim(),
      input.is_1099_eligible ?? 0,
      (input.default_category ?? "").trim(),
    ]
  );
  return Number(result.lastInsertId);
}

export async function updatePayee(
  db: SqlDb,
  id: number,
  input: PayeeInput
): Promise<void> {
  await db.execute(
    `UPDATE payees
     SET name = $1,
         address_line1 = $2,
         address_line2 = $3,
         city = $4,
         state = $5,
         zip = $6,
         default_memo = $7,
         tax_id = $8,
         is_1099_eligible = $9,
         default_category = $10
     WHERE id = $11`,
    [
      input.name.trim(),
      input.address_line1.trim(),
      input.address_line2.trim(),
      input.city.trim(),
      input.state.trim(),
      input.zip.trim(),
      input.default_memo.trim(),
      (input.tax_id ?? "").trim(),
      input.is_1099_eligible ?? 0,
      (input.default_category ?? "").trim(),
      id,
    ]
  );
}

export async function deletePayee(db: SqlDb, id: number): Promise<void> {
  await db.execute(`DELETE FROM payees WHERE id = $1`, [id]);
}
