import { amountToWords } from "../utils/amountToWords";
import type { ParsedCheckCsvRow } from "../utils/csvImport";
import type { SqlDb } from "./profiles";
import { withTransaction } from "./transactions";
import type { LayoutKey } from "./types";

export interface ImportChecksOptions {
  payerProfileId: number;
  bankAccountId: number;
  layoutKey: LayoutKey;
  rows: ParsedCheckCsvRow[];
  skipDuplicates: boolean;
  extractPayees: boolean;
  updateNextCheckNumber: boolean;
}

export interface ImportChecksSummary {
  importedCount: number;
  skippedDuplicateCount: number;
  addedPayeesCount: number;
  suggestedNextCheckNumber: number | null;
  updatedNextCheckNumber: number | null;
}

export async function importChecksFromCsvRows(
  db: SqlDb,
  options: ImportChecksOptions
): Promise<ImportChecksSummary> {
  return withTransaction(db, async () => {
    const existingChecks = await db.select<{ check_number: string }[]>(
      `SELECT check_number FROM checks WHERE bank_account_id = $1`,
      [options.bankAccountId]
    );
    const existingSet = new Set(existingChecks.map((c) => c.check_number.trim()));

    const existingPayees = await db.select<{ id: number; name: string }[]>(
      `SELECT id, name FROM payees WHERE payer_profile_id = $1`,
      [options.payerProfileId]
    );
    const payeeMap = new Map<string, number>();
    for (const p of existingPayees) {
      payeeMap.set(p.name.trim().toLowerCase(), p.id);
    }

    let importedCount = 0;
    let skippedDuplicateCount = 0;
    let addedPayeesCount = 0;
    let maxCheckNum: number | null = null;

    for (const row of options.rows) {
      if (options.skipDuplicates && existingSet.has(row.checkNumber)) {
        skippedDuplicateCount++;
        continue;
      }

      const payeeKey = row.payeeName.trim().toLowerCase();
      let payeeId = payeeMap.get(payeeKey) ?? null;

      if (payeeId === null && options.extractPayees) {
        const pRes = await db.execute(
          `INSERT INTO payees
            (payer_profile_id, name, address_line1, address_line2, city, state, zip, default_memo)
           VALUES ($1, $2, '', '', '', '', '', '')`,
          [options.payerProfileId, row.payeeName.trim()]
        );
        payeeId = Number(pRes.lastInsertId);
        payeeMap.set(payeeKey, payeeId);
        addedPayeesCount++;
      }

      const words = amountToWords(row.amountCents);
      const category = (row.category ?? "").trim();
      if (category) {
        await db.execute(
          `INSERT OR IGNORE INTO expense_categories
            (payer_profile_id, name, is_system, sort_order, is_active)
           VALUES ($1, $2, 0, 200, 1)`,
          [options.payerProfileId, category]
        );
      }
      await db.execute(
        `INSERT INTO checks (
          payer_profile_id, bank_account_id, check_number, check_date,
          payee_name, payee_id, amount_cents, amount_words, memo, category,
          check_type, paycheck_id, print_mode, layout_key, status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'regular', NULL, 'blank', $11, 'printed')`,
        [
          options.payerProfileId,
          options.bankAccountId,
          row.checkNumber,
          row.checkDate,
          row.payeeName,
          payeeId,
          row.amountCents,
          words,
          row.memo,
          category,
          options.layoutKey,
        ]
      );

      existingSet.add(row.checkNumber);
      importedCount++;

      if (/^\d+$/.test(row.checkNumber)) {
        const n = Number.parseInt(row.checkNumber, 10);
        if (maxCheckNum === null || n > maxCheckNum) {
          maxCheckNum = n;
        }
      }
    }

    const suggestedNextCheckNumber = maxCheckNum !== null ? maxCheckNum + 1 : null;
    let updatedNextCheckNumber: number | null = null;

    if (options.updateNextCheckNumber && suggestedNextCheckNumber !== null) {
      await db.execute(
        `UPDATE bank_accounts
         SET next_check_number = CASE
           WHEN next_check_number < $1 THEN $1
           ELSE next_check_number
         END
         WHERE id = $2`,
        [suggestedNextCheckNumber, options.bankAccountId]
      );
      const updated = await db.select<{ next_check_number: number }[]>(
        `SELECT next_check_number FROM bank_accounts WHERE id = $1`,
        [options.bankAccountId]
      );
      updatedNextCheckNumber = updated[0]?.next_check_number ?? suggestedNextCheckNumber;
    }

    return {
      importedCount,
      skippedDuplicateCount,
      addedPayeesCount,
      suggestedNextCheckNumber,
      updatedNextCheckNumber,
    };
  });
}
