export type PayerProfileType = "company" | "personal";
export type CheckType = "regular" | "payroll";
export type PrintMode = "blank" | "preprinted";
export type CheckStatus = "printed" | "voided" | "cleared";
export type PayFrequency = "weekly" | "biweekly" | "semimonthly" | "monthly";
export type PayType = "hourly" | "salary";
export type DeductionCategory = "tax" | "pretax" | "posttax";
export type CalcMode = "fixed" | "percent";
export type PayRunStatus = "draft" | "finalized";
export type YtdItemKind = "earning" | "deduction";

export type LayoutKey =
  | "check-top"
  | "check-middle"
  | "check-bottom"
  | "personal-top"
  | "three-per-page";

export interface PayerProfile {
  id: number;
  type: PayerProfileType;
  name: string;
  ein: string;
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
  logo_path: string | null;
  void_after_days: number;
  created_at: string;
  updated_at: string;
}

export interface BankAccount {
  id: number;
  payer_profile_id: number;
  bank_name: string;
  bank_address: string;
  routing_number: string;
  fractional_number: string;
  account_number: string;
  next_check_number: number;
  is_default: 0 | 1;
  created_at: string;
}

export interface Payee {
  id: number;
  payer_profile_id: number;
  name: string;
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  zip: string;
  default_memo: string;
  tax_id: string;
  is_1099_eligible: 0 | 1;
  default_category: string;
  created_at: string;
}

export interface CheckRenderSnapshot {
  version: 1;
  payer: {
    type: PayerProfileType;
    name: string;
    ein?: string;
    addressLine1: string;
    addressLine2: string;
    cityStateZip: string;
    phone: string;
    voidAfterDays: number;
  };
  bank: {
    bankName: string;
    bankAddress: string;
    routingNumber: string;
    fractionalNumber: string;
    accountNumber: string;
  };
  payeeAddressLines?: string[];
}

export interface CheckRecord {
  id: number;
  payer_profile_id: number;
  bank_account_id: number;
  check_number: string;
  check_date: string;
  payee_name: string;
  payee_id: number | null;
  amount_cents: number;
  amount_words: string;
  memo: string;
  category: string;
  check_type: CheckType;
  paycheck_id: number | null;
  print_mode: PrintMode;
  layout_key: LayoutKey;
  status: CheckStatus;
  voided_at: string | null;
  void_reason: string | null;
  reprinted_from_check_id: number | null;
  render_snapshot_json: string | null;
  created_at: string;
}

export interface Employee {
  id: number;
  payer_profile_id: number;
  first_name: string;
  last_name: string;
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  zip: string;
  ssn: string;
  pay_frequency: PayFrequency;
  pay_type: PayType;
  hourly_rate_cents: number;
  annual_salary_cents: number;
  overtime_multiplier_bp: number;
  is_active: 0 | 1;
  created_at: string;
}

export interface EmployeeRateHistory {
  id: number;
  employee_id: number;
  pay_type: PayType;
  pay_frequency: PayFrequency;
  hourly_rate_cents: number;
  annual_salary_cents: number;
  overtime_multiplier_bp: number;
  effective_date: string;
  reason: string;
  created_at: string;
}

export interface EarningType {
  id: number;
  payer_profile_id: number;
  code: string;
  name: string;
  is_system: 0 | 1;
  sort_order: number;
  is_active: 0 | 1;
}

export interface DeductionType {
  id: number;
  payer_profile_id: number;
  code: string;
  name: string;
  category: DeductionCategory;
  default_rate_bp: number;
  is_system: 0 | 1;
  sort_order: number;
  is_active: 0 | 1;
}

export interface EmployeeDeductionDefault {
  id: number;
  employee_id: number;
  deduction_type_id: number;
  calc_mode: CalcMode;
  fixed_amount_cents: number;
  rate_bp: number;
  is_enabled: 0 | 1;
}

export interface PayRun {
  id: number;
  payer_profile_id: number;
  bank_account_id: number;
  period_start: string;
  period_end: string;
  pay_date: string;
  status: PayRunStatus;
  created_at: string;
}

export interface Paycheck {
  id: number;
  pay_run_id: number;
  employee_id: number;
  check_id: number | null;
  tax_year: number;
  period_start: string;
  period_end: string;
  pay_date: string;
  gross_cents: number;
  total_deductions_cents: number;
  net_cents: number;
  is_voided: 0 | 1;
  created_at: string;
}

export interface PaycheckEarning {
  id: number;
  paycheck_id: number;
  earning_type_id: number | null;
  label: string;
  hours_hundredths: number;
  rate_cents: number;
  amount_cents: number;
}

export interface PaycheckDeduction {
  id: number;
  paycheck_id: number;
  deduction_type_id: number | null;
  deduction_code: string;
  label: string;
  calc_mode: CalcMode;
  rate_bp: number;
  amount_cents: number;
}

export interface ExpenseCategory {
  id: number;
  payer_profile_id: number;
  name: string;
  is_system: 0 | 1;
  sort_order: number;
  is_active: 0 | 1;
  created_at: string;
}

export interface PayrollDraftRecord {
  payer_profile_id: number;
  draft_json: string;
  updated_at: string;
}

export interface PaycheckTimecard {
  id: number;
  paycheck_id: number;
  work_date: string;
  time_in: string;
  time_out: string;
  deduct_lunch: 0 | 1;
  lunch_minutes: number;
  worked_minutes: number;
  notes: string;
  created_at: string;
}

export interface YtdOpeningBalance {
  id: number;
  employee_id: number;
  tax_year: number;
  item_kind: YtdItemKind;
  item_type_id: number;
  amount_cents: number;
  created_at: string;
}

export interface SettingRecord {
  key: string;
  value: string;
  updated_at: string;
}
