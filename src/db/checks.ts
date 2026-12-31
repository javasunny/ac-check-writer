import { amountToWords } from "../utils/amountToWords";
import { advanceNextCheckNumber, type SqlDb } from "./profiles";
import type { CheckRecord, LayoutKey, PrintMode } from "./types";

export interface CreateRegularCheckInput {
  payer_profile_id: number;
  bank_account_id: number;
  check_number: string;
  check_date: string;
  payee_name: string;
  payee_id: number | null;
  amount_cents: number;
  memo: string;
  category?: string;
  print_mode: PrintMode;
  layout_key: LayoutKey;
}

export async function hasDuplicateCheckNumber(
  db: SqlDb,
  payerProfileId: number,
  checkNumber: string
): Promise<boolean> {
  const rows = await db.select<{ cnt: number }[]>(
    `SELECT COUNT(*) AS cnt FROM checks WHERE payer_profile_id = $1 AND check_number = $2`,
    [payerProfileId, checkNumber.trim()]
  );
  return (rows[0]?.cnt ?? 0) > 0;
}

export async function createRegularCheck(
  db: SqlDb,
  input: CreateRegularCheckInput
): Promise<number> {
  const words = amountToWords(input.amount_cents);
  const result = await db.execute(
    `INSERT INTO checks (
      payer_profile_id, bank_account_id, check_number, check_date,
      payee_name, payee_id, amount_cents, amount_words, memo, category,
      check_type, paycheck_id, print_mode, layout_key, status
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'regular', NULL, $11, $12, 'printed')`,
    [
      input.payer_profile_id,
      input.bank_account_id,
      input.check_number.trim(),
      input.check_date.trim(),
      input.payee_name.trim(),
      input.payee_id,
      input.amount_cents,
      words,
      input.memo.trim(),
      (input.category ?? "").trim(),
      input.print_mode,
      input.layout_key,
    ]
  );

  await advanceNextCheckNumber(db, input.bank_account_id, input.check_number);
  return Number(result.lastInsertId);
}

export async function listRecentChecks(
  db: SqlDb,
  payerProfileId: number,
  limit = 10
): Promise<CheckRecord[]> {
  return db.select<CheckRecord[]>(
    `SELECT * FROM checks WHERE payer_profile_id = $1 ORDER BY id DESC LIMIT $2`,
    [payerProfileId, limit]
  );
}
