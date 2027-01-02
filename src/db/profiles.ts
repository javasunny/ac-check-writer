import { seedExpenseCategoriesForProfile } from "./categories";
import type { SqlExecutor } from "./seedDefaults";
import { seedCompanyProfileDefaults } from "./seedDefaults";
import { withTransaction } from "./transactions";
import type { BankAccount, LayoutKey, PayerProfile, PayerProfileType } from "./types";

export interface SqlDb extends SqlExecutor {
  select<T>(query: string, bindValues?: unknown[]): Promise<T>;
}

export interface ProfileInput {
  type: PayerProfileType;
  name: string;
  ein?: string;
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  zip: string;
  phone: string;
  default_layout: LayoutKey;
  offset_x_pt: number;
  offset_y_pt: number;
  signature_path: string | null;
  logo_path?: string | null;
  void_after_days?: number;
}

export interface BankAccountInput {
  bank_name: string;
  bank_address: string;
  routing_number: string;
  fractional_number?: string;
  account_number: string;
  next_check_number: number;
  is_default?: 0 | 1;
}

export async function listPayerProfiles(db: SqlDb): Promise<PayerProfile[]> {
  return db.select<PayerProfile[]>(
    `SELECT * FROM payer_profiles ORDER BY id ASC`
  );
}

export async function createPayerProfile(
  db: SqlDb,
  profile: ProfileInput,
  initialBank: BankAccountInput
): Promise<number> {
  const result = await db.execute(
    `INSERT INTO payer_profiles (
      type, name, ein, address_line1, address_line2, city, state, zip, phone,
      default_layout, offset_x_pt, offset_y_pt, signature_path,
      logo_path, void_after_days
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
      profile.type,
      profile.name.trim(),
      (profile.ein ?? "").trim(),
      profile.address_line1.trim(),
      profile.address_line2.trim(),
      profile.city.trim(),
      profile.state.trim(),
      profile.zip.trim(),
      profile.phone.trim(),
      profile.default_layout,
      profile.offset_x_pt,
      profile.offset_y_pt,
      profile.signature_path,
      profile.logo_path ?? null,
      Math.max(0, Math.round(profile.void_after_days ?? 0)),
    ]
  );

  const profileId = result.lastInsertId;
  if (typeof profileId !== "number") {
    throw new Error("Failed to get inserted payer_profile id.");
  }

  await createBankAccount(db, profileId, { ...initialBank, is_default: 1 });
  await seedExpenseCategoriesForProfile(db, profileId);

  if (profile.type === "company") {
    await seedCompanyProfileDefaults(db, profileId);
  }

  return profileId;
}

export async function updatePayerProfile(
  db: SqlDb,
  id: number,
  profile: Omit<ProfileInput, "type">
): Promise<void> {
  await db.execute(
    `UPDATE payer_profiles
     SET name = $1,
         ein = $2,
         address_line1 = $3,
         address_line2 = $4,
         city = $5,
         state = $6,
         zip = $7,
         phone = $8,
         default_layout = $9,
         offset_x_pt = $10,
         offset_y_pt = $11,
         signature_path = $12,
         logo_path = $13,
         void_after_days = $14,
         updated_at = datetime('now')
     WHERE id = $15`,
    [
      profile.name.trim(),
      (profile.ein ?? "").trim(),
      profile.address_line1.trim(),
      profile.address_line2.trim(),
      profile.city.trim(),
      profile.state.trim(),
      profile.zip.trim(),
      profile.phone.trim(),
      profile.default_layout,
      profile.offset_x_pt,
      profile.offset_y_pt,
      profile.signature_path,
      profile.logo_path ?? null,
      Math.max(0, Math.round(profile.void_after_days ?? 0)),
      id,
    ]
  );
}

export async function deletePayerProfile(db: SqlDb, id: number): Promise<void> {
  await db.execute(`DELETE FROM payer_profiles WHERE id = $1`, [id]);
}

export async function listBankAccounts(
  db: SqlDb,
  payerProfileId: number
): Promise<BankAccount[]> {
  return db.select<BankAccount[]>(
    `SELECT * FROM bank_accounts WHERE payer_profile_id = $1 ORDER BY is_default DESC, id ASC`,
    [payerProfileId]
  );
}

export async function createBankAccount(
  db: SqlDb,
  payerProfileId: number,
  bank: BankAccountInput
): Promise<number> {
  const result = await db.execute(
    `INSERT INTO bank_accounts (
      payer_profile_id, bank_name, bank_address, routing_number,
      fractional_number, account_number, next_check_number, is_default
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      payerProfileId,
      bank.bank_name.trim(),
      bank.bank_address.trim(),
      bank.routing_number.trim(),
      (bank.fractional_number ?? "").trim(),
      bank.account_number.trim(),
      bank.next_check_number,
      bank.is_default ?? 0,
    ]
  );
  return Number(result.lastInsertId);
}

export async function updateBankAccount(
  db: SqlDb,
  id: number,
  bank: BankAccountInput
): Promise<void> {
  await db.execute(
    `UPDATE bank_accounts
     SET bank_name = $1,
         bank_address = $2,
         routing_number = $3,
         fractional_number = $4,
         account_number = $5,
         next_check_number = $6
     WHERE id = $7`,
    [
      bank.bank_name.trim(),
      bank.bank_address.trim(),
      bank.routing_number.trim(),
      (bank.fractional_number ?? "").trim(),
      bank.account_number.trim(),
      bank.next_check_number,
      id,
    ]
  );
}

export async function setDefaultBankAccount(
  db: SqlDb,
  payerProfileId: number,
  bankAccountId: number
): Promise<void> {
  await withTransaction(db, async () => {
    await db.execute(
      `UPDATE bank_accounts SET is_default = 0 WHERE payer_profile_id = $1`,
      [payerProfileId]
    );
    await db.execute(
      `UPDATE bank_accounts SET is_default = 1 WHERE id = $1 AND payer_profile_id = $2`,
      [bankAccountId, payerProfileId]
    );
  });
}

export async function deleteBankAccount(db: SqlDb, id: number): Promise<void> {
  const rows = await db.select<BankAccount[]>(
    `SELECT * FROM bank_accounts WHERE id = $1`,
    [id]
  );
  const target = rows[0];
  if (!target) {
    throw new Error("Bank account not found.");
  }

  const allBanks = await listBankAccounts(db, target.payer_profile_id);
  if (allBanks.length <= 1) {
    throw new Error("Cannot delete the only bank account for this profile.");
  }

  const checkRefs = await db.select<{ cnt: number }[]>(
    `SELECT COUNT(*) AS cnt FROM checks WHERE bank_account_id = $1`,
    [id]
  );
  if (Number(checkRefs[0]?.cnt ?? 0) > 0) {
    throw new Error(
      "This bank account has existing checks and cannot be deleted. Add another account and set it as default instead."
    );
  }

  const runRefs = await db.select<{ cnt: number }[]>(
    `SELECT COUNT(*) AS cnt FROM pay_runs WHERE bank_account_id = $1`,
    [id]
  );
  if (Number(runRefs[0]?.cnt ?? 0) > 0) {
    throw new Error(
      "This bank account is referenced by payroll runs and cannot be deleted."
    );
  }

  await withTransaction(db, async () => {
    await db.execute(`DELETE FROM bank_accounts WHERE id = $1`, [id]);
    if (target.is_default === 1) {
      const replacement = allBanks.find((b) => b.id !== id);
      if (replacement) {
        await db.execute(
          `UPDATE bank_accounts SET is_default = 1 WHERE id = $1`,
          [replacement.id]
        );
      }
    }
  });
}

export async function advanceNextCheckNumber(
  db: SqlDb,
  bankAccountId: number,
  usedCheckNumber: string
): Promise<void> {
  const numeric = Number.parseInt(usedCheckNumber.trim(), 10);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return;
  }
  await db.execute(
    `UPDATE bank_accounts
     SET next_check_number = CASE
       WHEN next_check_number <= $1 THEN $1 + 1
       ELSE next_check_number
     END
     WHERE id = $2`,
    [numeric, bankAccountId]
  );
}
