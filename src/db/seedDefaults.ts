import type Database from "@tauri-apps/plugin-sql";
import type { DeductionCategory } from "./types";

export interface SystemEarningTypeSeed {
  code: string;
  name: string;
  sort_order: number;
}

export interface SystemDeductionTypeSeed {
  code: string;
  name: string;
  category: DeductionCategory;
  default_rate_bp: number;
  sort_order: number;
}

export const SYSTEM_EARNING_TYPES: readonly SystemEarningTypeSeed[] = [
  { code: "REGULAR", name: "Regular", sort_order: 10 },
  { code: "OVERTIME", name: "Overtime", sort_order: 20 },
];

export const SYSTEM_DEDUCTION_TYPES: readonly SystemDeductionTypeSeed[] = [
  {
    code: "FED_TAX",
    name: "Federal Income Tax",
    category: "tax",
    default_rate_bp: 0,
    sort_order: 10,
  },
  {
    code: "SS_TAX",
    name: "Social Security",
    category: "tax",
    default_rate_bp: 620,
    sort_order: 20,
  },
  {
    code: "MEDICARE",
    name: "Medicare",
    category: "tax",
    default_rate_bp: 145,
    sort_order: 30,
  },
  {
    code: "STATE_TAX",
    name: "State Tax",
    category: "tax",
    default_rate_bp: 0,
    sort_order: 40,
  },
  {
    code: "LOCAL_TAX",
    name: "Local Tax",
    category: "tax",
    default_rate_bp: 0,
    sort_order: 50,
  },
  {
    code: "401K",
    name: "401k",
    category: "pretax",
    default_rate_bp: 0,
    sort_order: 60,
  },
  {
    code: "HEALTH_INS",
    name: "Health Insurance",
    category: "pretax",
    default_rate_bp: 0,
    sort_order: 70,
  },
];

export type SqlExecutor = Pick<Database, "execute">;

export async function seedCompanyProfileDefaults(
  db: SqlExecutor,
  payerProfileId: number
): Promise<void> {
  for (const earning of SYSTEM_EARNING_TYPES) {
    await db.execute(
      `INSERT OR IGNORE INTO earning_types
        (payer_profile_id, code, name, is_system, sort_order, is_active)
       VALUES ($1, $2, $3, 1, $4, 1)`,
      [payerProfileId, earning.code, earning.name, earning.sort_order]
    );
  }

  for (const deduction of SYSTEM_DEDUCTION_TYPES) {
    await db.execute(
      `INSERT OR IGNORE INTO deduction_types
        (payer_profile_id, code, name, category, default_rate_bp, is_system, sort_order, is_active)
       VALUES ($1, $2, $3, $4, $5, 1, $6, 1)`,
      [
        payerProfileId,
        deduction.code,
        deduction.name,
        deduction.category,
        deduction.default_rate_bp,
        deduction.sort_order,
      ]
    );
  }
}
