import { advanceNextCheckNumber, type SqlDb } from "./profiles";
import { withTransaction } from "./transactions";
import type { CheckRecord, CheckStatus, CheckType } from "./types";

export interface CheckRegisterFilter {
  payerProfileId: number;
  bankAccountId?: number | "all";
  category?: string;
  status?: CheckStatus | "all";
  checkType?: CheckType | "all";
  startDate?: string;
  endDate?: string;
  search?: string;
}

export async function listChecks(
  db: SqlDb,
  filter: CheckRegisterFilter
): Promise<CheckRecord[]> {
  const conditions: string[] = ["payer_profile_id = $1"];
  const params: unknown[] = [filter.payerProfileId];
  let idx = 2;

  if (filter.bankAccountId && filter.bankAccountId !== "all") {
    conditions.push(`bank_account_id = $${idx++}`);
    params.push(filter.bankAccountId);
  }
  if (filter.category === "__uncategorized__") {
    conditions.push(`trim(category) = ''`);
  } else if (filter.category && filter.category !== "all") {
    conditions.push(`category = $${idx++}`);
    params.push(filter.category);
  }
  if (filter.status && filter.status !== "all") {
    conditions.push(`status = $${idx++}`);
    params.push(filter.status);
  }
  if (filter.checkType && filter.checkType !== "all") {
    conditions.push(`check_type = $${idx++}`);
    params.push(filter.checkType);
  }
  if (filter.startDate?.trim()) {
    conditions.push(`check_date >= $${idx++}`);
    params.push(filter.startDate.trim());
  }
  if (filter.endDate?.trim()) {
    conditions.push(`check_date <= $${idx++}`);
    params.push(filter.endDate.trim());
  }
  if (filter.search?.trim()) {
    const like = `%${filter.search.trim()}%`;
    conditions.push(`(check_number LIKE $${idx} OR payee_name LIKE $${idx} OR memo LIKE $${idx})`);
    params.push(like);
    idx++;
  }

  return db.select<CheckRecord[]>(
    `SELECT * FROM checks
     WHERE ${conditions.join(" AND ")}
     ORDER BY check_date DESC, id DESC`,
    params
  );
}

export async function updateCheckMetadata(
  db: SqlDb,
  checkId: number,
  input: { category: string; memo: string }
): Promise<void> {
  await db.execute(
    `UPDATE checks
     SET category = $1,
         memo = $2
     WHERE id = $3`,
    [input.category.trim(), input.memo.trim(), checkId]
  );
}

export async function setCheckCleared(
  db: SqlDb,
  checkId: number,
  cleared: boolean
): Promise<void> {
  await db.execute(
    `UPDATE checks
     SET status = $1
     WHERE id = $2 AND status != 'voided'`,
    [cleared ? "cleared" : "printed", checkId]
  );
}

export async function setChecksClearedBatch(
  db: SqlDb,
  checkIds: number[],
  cleared: boolean
): Promise<number> {
  if (checkIds.length === 0) return 0;
  const placeholders = checkIds.map((_, i) => `$${i + 2}`).join(", ");
  const res = await db.execute(
    `UPDATE checks
     SET status = $1
     WHERE status != 'voided' AND id IN (${placeholders})`,
    [cleared ? "cleared" : "printed", ...checkIds]
  );
  return res.rowsAffected;
}

export interface VoidCheckInput {
  checkId: number;
  reason: string;
  reprintWithCheckNumber?: string;
}

export interface VoidCheckResult {
  voidedCheckId: number;
  voidedPaycheckId: number | null;
  reprintedCheckId: number | null;
  reprintedPaycheckId: number | null;
}

export async function voidCheck(
  db: SqlDb,
  input: VoidCheckInput
): Promise<VoidCheckResult> {
  return withTransaction(db, async () => {
    const rows = await db.select<CheckRecord[]>(
      `SELECT * FROM checks WHERE id = $1`,
      [input.checkId]
    );
    const original = rows[0];
    if (!original) {
      throw new Error(`Check #${input.checkId} not found.`);
    }
    if (original.status === "voided") {
      throw new Error(`Check #${original.check_number} is already voided.`);
    }

    const bankRows = await db.select<{ next_check_number: number }[]>(
      `SELECT next_check_number FROM bank_accounts WHERE id = $1`,
      [original.bank_account_id]
    );
    const originalNextCheckNumber = bankRows[0]?.next_check_number ?? null;

    let reprintedCheckId: number | null = null;
    let reprintedPaycheckId: number | null = null;
    let markedVoided = false;

    try {
      await db.execute(
        `UPDATE checks
         SET status = 'voided',
             voided_at = datetime('now'),
             void_reason = $1
         WHERE id = $2`,
        [input.reason.trim() || "Voided", original.id]
      );
      markedVoided = true;

      if (original.paycheck_id !== null) {
        await db.execute(
          `UPDATE paychecks SET is_voided = 1 WHERE id = $1`,
          [original.paycheck_id]
        );
      }

      const newCheckNo = input.reprintWithCheckNumber?.trim();

      if (newCheckNo) {
        const newCheckRes = await db.execute(
          `INSERT INTO checks (
            payer_profile_id, bank_account_id, check_number, check_date,
            payee_name, payee_id, amount_cents, amount_words, memo, category,
            check_type, paycheck_id, print_mode, layout_key, status,
            reprinted_from_check_id, render_snapshot_json
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NULL, $12, $13, 'printed', $14, $15)`,
          [
            original.payer_profile_id,
            original.bank_account_id,
            newCheckNo,
            original.check_date,
            original.payee_name,
            original.payee_id,
            original.amount_cents,
            original.amount_words,
            original.memo,
            original.category ?? "",
            original.check_type,
            original.print_mode,
            original.layout_key,
            original.id,
            original.render_snapshot_json ?? null,
          ]
        );
        reprintedCheckId = Number(newCheckRes.lastInsertId);

        if (original.paycheck_id !== null) {
          const pcRows = await db.select<
            {
              pay_run_id: number;
              employee_id: number;
              tax_year: number;
              period_start: string;
              period_end: string;
              pay_date: string;
              gross_cents: number;
              total_deductions_cents: number;
              net_cents: number;
            }[]
          >(`SELECT * FROM paychecks WHERE id = $1`, [original.paycheck_id]);

          const pc = pcRows[0];
          if (pc) {
            const newPcRes = await db.execute(
              `INSERT INTO paychecks (
                pay_run_id, employee_id, check_id, tax_year,
                period_start, period_end, pay_date,
                gross_cents, total_deductions_cents, net_cents, is_voided
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 0)`,
              [
                pc.pay_run_id,
                pc.employee_id,
                reprintedCheckId,
                pc.tax_year,
                pc.period_start,
                pc.period_end,
                pc.pay_date,
                pc.gross_cents,
                pc.total_deductions_cents,
                pc.net_cents,
              ]
            );
            reprintedPaycheckId = Number(newPcRes.lastInsertId);

            await db.execute(
              `UPDATE checks SET paycheck_id = $1 WHERE id = $2`,
              [reprintedPaycheckId, reprintedCheckId]
            );

            const earnings = await db.select<
              {
                earning_type_id: number | null;
                label: string;
                hours_hundredths: number;
                rate_cents: number;
                amount_cents: number;
              }[]
            >(`SELECT * FROM paycheck_earnings WHERE paycheck_id = $1`, [original.paycheck_id]);

            for (const e of earnings) {
              await db.execute(
                `INSERT INTO paycheck_earnings
                  (paycheck_id, earning_type_id, label, hours_hundredths, rate_cents, amount_cents)
                 VALUES ($1, $2, $3, $4, $5, $6)`,
                [
                  reprintedPaycheckId,
                  e.earning_type_id,
                  e.label,
                  e.hours_hundredths,
                  e.rate_cents,
                  e.amount_cents,
                ]
              );
            }

            const deductions = await db.select<
              {
                deduction_type_id: number | null;
                deduction_code: string;
                label: string;
                calc_mode: "fixed" | "percent";
                rate_bp: number;
                amount_cents: number;
              }[]
            >(`SELECT * FROM paycheck_deductions WHERE paycheck_id = $1`, [original.paycheck_id]);

            for (const d of deductions) {
              await db.execute(
                `INSERT INTO paycheck_deductions
                  (paycheck_id, deduction_type_id, deduction_code, label, calc_mode, rate_bp, amount_cents)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                [
                  reprintedPaycheckId,
                  d.deduction_type_id,
                  d.deduction_code ?? "",
                  d.label,
                  d.calc_mode,
                  d.rate_bp,
                  d.amount_cents,
                ]
              );
            }

            const timecards = await db.select<
              {
                work_date: string;
                time_in: string;
                time_out: string;
                deduct_lunch: 0 | 1;
                lunch_minutes: number;
                worked_minutes: number;
                notes: string;
              }[]
            >(
              `SELECT * FROM paycheck_timecards WHERE paycheck_id = $1 ORDER BY id ASC`,
              [original.paycheck_id]
            );

            for (const tc of timecards) {
              await db.execute(
                `INSERT INTO paycheck_timecards
                  (paycheck_id, work_date, time_in, time_out, deduct_lunch, lunch_minutes, worked_minutes, notes)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
                [
                  reprintedPaycheckId,
                  tc.work_date,
                  tc.time_in,
                  tc.time_out,
                  tc.deduct_lunch,
                  tc.lunch_minutes,
                  tc.worked_minutes,
                  tc.notes,
                ]
              );
            }
          }
        }

        await advanceNextCheckNumber(db, original.bank_account_id, newCheckNo);
      }

      return {
        voidedCheckId: original.id,
        voidedPaycheckId: original.paycheck_id,
        reprintedCheckId,
        reprintedPaycheckId,
      };
    } catch (err) {
      // Compensating cleanup for Tauri pooled SQLite runtime
      if (reprintedPaycheckId !== null) {
        try {
          await db.execute(`DELETE FROM paychecks WHERE id = $1`, [reprintedPaycheckId]);
        } catch {
          // Best-effort cleanup
        }
      }
      if (reprintedCheckId !== null) {
        try {
          await db.execute(`DELETE FROM checks WHERE id = $1`, [reprintedCheckId]);
        } catch {
          // Best-effort cleanup
        }
      }
      if (markedVoided) {
        try {
          await db.execute(
            `UPDATE checks SET status = $1, voided_at = $2, void_reason = $3 WHERE id = $4`,
            [original.status, original.voided_at, original.void_reason, original.id]
          );
          if (original.paycheck_id !== null) {
            await db.execute(
              `UPDATE paychecks SET is_voided = 0 WHERE id = $1`,
              [original.paycheck_id]
            );
          }
        } catch {
          // Best-effort cleanup
        }
      }
      if (originalNextCheckNumber !== null) {
        try {
          await db.execute(
            `UPDATE bank_accounts SET next_check_number = $1 WHERE id = $2`,
            [originalNextCheckNumber, original.bank_account_id]
          );
        } catch {
          // Best-effort cleanup
        }
      }
      throw err;
    }
  });
}
