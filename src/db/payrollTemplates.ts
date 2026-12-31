import type { SqlDb } from "./profiles";
import type { DeductionCategory, DeductionType, EarningType } from "./types";

export async function listEarningTypes(
  db: SqlDb,
  payerProfileId: number,
  includeInactive = false
): Promise<EarningType[]> {
  return db.select<EarningType[]>(
    `SELECT * FROM earning_types
     WHERE payer_profile_id = $1 ${includeInactive ? "" : "AND is_active = 1"}
     ORDER BY sort_order ASC, id ASC`,
    [payerProfileId]
  );
}

export async function createEarningType(
  db: SqlDb,
  payerProfileId: number,
  name: string,
  code?: string
): Promise<number> {
  const cleanName = name.trim();
  const cleanCode = (
    code?.trim() ||
    cleanName
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/^_|_$/g, "")
  ).slice(0, 32);

  const result = await db.execute(
    `INSERT INTO earning_types (payer_profile_id, code, name, is_system, sort_order, is_active)
     VALUES ($1, $2, $3, 0, 100, 1)`,
    [payerProfileId, cleanCode || `CUSTOM_${Date.now()}`, cleanName]
  );
  return Number(result.lastInsertId);
}

export async function toggleEarningTypeActive(
  db: SqlDb,
  id: number,
  isActive: boolean
): Promise<void> {
  await db.execute(
    `UPDATE earning_types SET is_active = $1 WHERE id = $2 AND is_system = 0`,
    [isActive ? 1 : 0, id]
  );
}

export async function listDeductionTypes(
  db: SqlDb,
  payerProfileId: number,
  includeInactive = false
): Promise<DeductionType[]> {
  return db.select<DeductionType[]>(
    `SELECT * FROM deduction_types
     WHERE payer_profile_id = $1 ${includeInactive ? "" : "AND is_active = 1"}
     ORDER BY sort_order ASC, id ASC`,
    [payerProfileId]
  );
}

export async function createDeductionType(
  db: SqlDb,
  payerProfileId: number,
  input: {
    name: string;
    category: DeductionCategory;
    default_rate_bp: number;
    code?: string;
  }
): Promise<number> {
  const cleanName = input.name.trim();
  const cleanCode = (
    input.code?.trim() ||
    cleanName
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/^_|_$/g, "")
  ).slice(0, 32);

  const result = await db.execute(
    `INSERT INTO deduction_types
      (payer_profile_id, code, name, category, default_rate_bp, is_system, sort_order, is_active)
     VALUES ($1, $2, $3, $4, $5, 0, 100, 1)`,
    [
      payerProfileId,
      cleanCode || `DED_${Date.now()}`,
      cleanName,
      input.category,
      Math.max(0, Math.round(input.default_rate_bp)),
    ]
  );
  return Number(result.lastInsertId);
}

export async function toggleDeductionTypeActive(
  db: SqlDb,
  id: number,
  isActive: boolean
): Promise<void> {
  await db.execute(
    `UPDATE deduction_types SET is_active = $1 WHERE id = $2`,
    [isActive ? 1 : 0, id]
  );
}

export async function updateDeductionTypeDefaultRate(
  db: SqlDb,
  id: number,
  defaultRateBp: number
): Promise<void> {
  const safeBp = Math.max(0, Math.min(10000, Math.round(defaultRateBp)));
  await db.execute(
    `UPDATE deduction_types SET default_rate_bp = $1 WHERE id = $2`,
    [safeBp, id]
  );
}
