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
      payer_profile_id, name, address_line1, address_line2, city, state, zip, default_memo
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      payerProfileId,
      input.name.trim(),
      input.address_line1.trim(),
      input.address_line2.trim(),
      input.city.trim(),
      input.state.trim(),
      input.zip.trim(),
      input.default_memo.trim(),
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
         default_memo = $7
     WHERE id = $8`,
    [
      input.name.trim(),
      input.address_line1.trim(),
      input.address_line2.trim(),
      input.city.trim(),
      input.state.trim(),
      input.zip.trim(),
      input.default_memo.trim(),
      id,
    ]
  );
}

export async function deletePayee(db: SqlDb, id: number): Promise<void> {
  await db.execute(`DELETE FROM payees WHERE id = $1`, [id]);
}
