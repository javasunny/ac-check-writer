-- ac-check-writer initial SQLite schema (14 tables)
-- Monetary amounts are stored strictly as INTEGER cents.
-- Tax rates / multipliers are stored strictly as INTEGER basis points (1% = 100 bp, 6.2% = 620 bp, 1.5x = 15000 bp).
-- Hours are stored strictly as INTEGER hundredths of an hour (1.50 hrs = 150).

-- 1. Payer Profiles (company or personal)
CREATE TABLE IF NOT EXISTS payer_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL CHECK (type IN ('company', 'personal')),
    name TEXT NOT NULL,
    address_line1 TEXT NOT NULL DEFAULT '',
    address_line2 TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL DEFAULT '',
    zip TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    default_layout TEXT NOT NULL DEFAULT 'check-top',
    offset_x_pt REAL NOT NULL DEFAULT 0,
    offset_y_pt REAL NOT NULL DEFAULT 0,
    signature_path TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2. Bank Accounts
CREATE TABLE IF NOT EXISTS bank_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    payer_profile_id INTEGER NOT NULL,
    bank_name TEXT NOT NULL,
    bank_address TEXT NOT NULL DEFAULT '',
    routing_number TEXT NOT NULL,
    account_number TEXT NOT NULL,
    next_check_number INTEGER NOT NULL DEFAULT 1001,
    is_default INTEGER NOT NULL DEFAULT 1 CHECK (is_default IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (payer_profile_id) REFERENCES payer_profiles(id) ON DELETE CASCADE
);

-- 3. Payees
CREATE TABLE IF NOT EXISTS payees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    payer_profile_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    address_line1 TEXT NOT NULL DEFAULT '',
    address_line2 TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL DEFAULT '',
    zip TEXT NOT NULL DEFAULT '',
    default_memo TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (payer_profile_id) REFERENCES payer_profiles(id) ON DELETE CASCADE
);

-- 4. Checks (Check Register)
CREATE TABLE IF NOT EXISTS checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    payer_profile_id INTEGER NOT NULL,
    bank_account_id INTEGER NOT NULL,
    check_number TEXT NOT NULL,
    check_date TEXT NOT NULL,
    payee_name TEXT NOT NULL,
    payee_id INTEGER,
    amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
    amount_words TEXT NOT NULL DEFAULT '',
    memo TEXT NOT NULL DEFAULT '',
    check_type TEXT NOT NULL DEFAULT 'regular' CHECK (check_type IN ('regular', 'payroll')),
    paycheck_id INTEGER,
    print_mode TEXT NOT NULL DEFAULT 'blank' CHECK (print_mode IN ('blank', 'preprinted')),
    layout_key TEXT NOT NULL DEFAULT 'check-top',
    status TEXT NOT NULL DEFAULT 'printed' CHECK (status IN ('printed', 'voided', 'cleared')),
    voided_at TEXT,
    void_reason TEXT,
    reprinted_from_check_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (payer_profile_id) REFERENCES payer_profiles(id) ON DELETE CASCADE,
    FOREIGN KEY (bank_account_id) REFERENCES bank_accounts(id) ON DELETE RESTRICT,
    FOREIGN KEY (payee_id) REFERENCES payees(id) ON DELETE SET NULL,
    FOREIGN KEY (reprinted_from_check_id) REFERENCES checks(id) ON DELETE SET NULL
);

-- 5. Employees (company profiles only)
CREATE TABLE IF NOT EXISTS employees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    payer_profile_id INTEGER NOT NULL,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL,
    address_line1 TEXT NOT NULL DEFAULT '',
    address_line2 TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL DEFAULT '',
    zip TEXT NOT NULL DEFAULT '',
    ssn TEXT NOT NULL DEFAULT '',
    pay_frequency TEXT NOT NULL CHECK (pay_frequency IN ('weekly', 'biweekly', 'semimonthly', 'monthly')),
    pay_type TEXT NOT NULL CHECK (pay_type IN ('hourly', 'salary')),
    hourly_rate_cents INTEGER NOT NULL DEFAULT 0 CHECK (hourly_rate_cents >= 0),
    annual_salary_cents INTEGER NOT NULL DEFAULT 0 CHECK (annual_salary_cents >= 0),
    overtime_multiplier_bp INTEGER NOT NULL DEFAULT 15000 CHECK (overtime_multiplier_bp >= 10000),
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (payer_profile_id) REFERENCES payer_profiles(id) ON DELETE CASCADE
);

-- 6. Earning Types (Regular, Overtime, and custom)
CREATE TABLE IF NOT EXISTS earning_types (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    payer_profile_id INTEGER NOT NULL,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    is_system INTEGER NOT NULL DEFAULT 0 CHECK (is_system IN (0, 1)),
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    UNIQUE (payer_profile_id, code),
    FOREIGN KEY (payer_profile_id) REFERENCES payer_profiles(id) ON DELETE CASCADE
);

-- 7. Deduction Types (taxes, pre-tax, post-tax templates)
CREATE TABLE IF NOT EXISTS deduction_types (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    payer_profile_id INTEGER NOT NULL,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('tax', 'pretax', 'posttax')),
    default_rate_bp INTEGER NOT NULL DEFAULT 0 CHECK (default_rate_bp >= 0),
    is_system INTEGER NOT NULL DEFAULT 0 CHECK (is_system IN (0, 1)),
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    UNIQUE (payer_profile_id, code),
    FOREIGN KEY (payer_profile_id) REFERENCES payer_profiles(id) ON DELETE CASCADE
);

-- 8. Employee Deduction Defaults
CREATE TABLE IF NOT EXISTS employee_deduction_defaults (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER NOT NULL,
    deduction_type_id INTEGER NOT NULL,
    calc_mode TEXT NOT NULL CHECK (calc_mode IN ('fixed', 'percent')),
    fixed_amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (fixed_amount_cents >= 0),
    rate_bp INTEGER NOT NULL DEFAULT 0 CHECK (rate_bp >= 0),
    is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
    UNIQUE (employee_id, deduction_type_id),
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
    FOREIGN KEY (deduction_type_id) REFERENCES deduction_types(id) ON DELETE CASCADE
);

-- 9. Pay Runs (payroll batches)
CREATE TABLE IF NOT EXISTS pay_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    payer_profile_id INTEGER NOT NULL,
    bank_account_id INTEGER NOT NULL,
    period_start TEXT NOT NULL,
    period_end TEXT NOT NULL,
    pay_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'finalized')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (payer_profile_id) REFERENCES payer_profiles(id) ON DELETE CASCADE,
    FOREIGN KEY (bank_account_id) REFERENCES bank_accounts(id) ON DELETE RESTRICT
);

-- 10. Paychecks
CREATE TABLE IF NOT EXISTS paychecks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pay_run_id INTEGER NOT NULL,
    employee_id INTEGER NOT NULL,
    check_id INTEGER,
    tax_year INTEGER NOT NULL,
    period_start TEXT NOT NULL,
    period_end TEXT NOT NULL,
    pay_date TEXT NOT NULL,
    gross_cents INTEGER NOT NULL CHECK (gross_cents >= 0),
    total_deductions_cents INTEGER NOT NULL CHECK (total_deductions_cents >= 0),
    net_cents INTEGER NOT NULL CHECK (net_cents >= 0),
    is_voided INTEGER NOT NULL DEFAULT 0 CHECK (is_voided IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (pay_run_id) REFERENCES pay_runs(id) ON DELETE CASCADE,
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE RESTRICT,
    FOREIGN KEY (check_id) REFERENCES checks(id) ON DELETE SET NULL
);

-- 11. Paycheck Earnings
CREATE TABLE IF NOT EXISTS paycheck_earnings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    paycheck_id INTEGER NOT NULL,
    earning_type_id INTEGER,
    label TEXT NOT NULL,
    hours_hundredths INTEGER NOT NULL DEFAULT 0 CHECK (hours_hundredths >= 0),
    rate_cents INTEGER NOT NULL DEFAULT 0 CHECK (rate_cents >= 0),
    amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
    FOREIGN KEY (paycheck_id) REFERENCES paychecks(id) ON DELETE CASCADE,
    FOREIGN KEY (earning_type_id) REFERENCES earning_types(id) ON DELETE SET NULL
);

-- 12. Paycheck Deductions
CREATE TABLE IF NOT EXISTS paycheck_deductions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    paycheck_id INTEGER NOT NULL,
    deduction_type_id INTEGER,
    label TEXT NOT NULL,
    calc_mode TEXT NOT NULL CHECK (calc_mode IN ('fixed', 'percent')),
    rate_bp INTEGER NOT NULL DEFAULT 0 CHECK (rate_bp >= 0),
    amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
    FOREIGN KEY (paycheck_id) REFERENCES paychecks(id) ON DELETE CASCADE,
    FOREIGN KEY (deduction_type_id) REFERENCES deduction_types(id) ON DELETE SET NULL
);

-- 13. YTD Opening Balances
CREATE TABLE IF NOT EXISTS ytd_opening_balances (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER NOT NULL,
    tax_year INTEGER NOT NULL,
    item_kind TEXT NOT NULL CHECK (item_kind IN ('earning', 'deduction')),
    item_type_id INTEGER NOT NULL,
    amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (amount_cents >= 0),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (employee_id, tax_year, item_kind, item_type_id),
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
);

-- 14. Settings
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_bank_accounts_profile ON bank_accounts(payer_profile_id);
CREATE INDEX IF NOT EXISTS idx_payees_profile ON payees(payer_profile_id);
CREATE INDEX IF NOT EXISTS idx_checks_profile_number ON checks(payer_profile_id, check_number);
CREATE INDEX IF NOT EXISTS idx_checks_profile_date ON checks(payer_profile_id, check_date);
CREATE INDEX IF NOT EXISTS idx_checks_paycheck ON checks(paycheck_id);
CREATE INDEX IF NOT EXISTS idx_employees_profile ON employees(payer_profile_id);
CREATE INDEX IF NOT EXISTS idx_pay_runs_profile ON pay_runs(payer_profile_id);
CREATE INDEX IF NOT EXISTS idx_paychecks_employee_year ON paychecks(employee_id, tax_year);
CREATE INDEX IF NOT EXISTS idx_paychecks_run ON paychecks(pay_run_id);
CREATE INDEX IF NOT EXISTS idx_paycheck_earnings_paycheck ON paycheck_earnings(paycheck_id);
CREATE INDEX IF NOT EXISTS idx_paycheck_deductions_paycheck ON paycheck_deductions(paycheck_id);
CREATE INDEX IF NOT EXISTS idx_ytd_opening_employee_year ON ytd_opening_balances(employee_id, tax_year);

-- Seed default settings
INSERT OR IGNORE INTO settings (key, value) VALUES
    ('backup_retention_count', '10'),
    ('ss_wage_base_2025', '17610000'),
    ('ss_wage_base_2026', '18450000');
