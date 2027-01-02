-- 0007: Phase 2 additive foundation
-- 1. Employer EIN on payer_profiles (for W-2/1099/pay stub compliance)
ALTER TABLE payer_profiles ADD COLUMN ein TEXT NOT NULL DEFAULT '';

-- 2. Immutable check render snapshot on checks (NULL for legacy rows -> fallback to live master tables)
ALTER TABLE checks ADD COLUMN render_snapshot_json TEXT;

-- 3. Stable deduction_code snapshot on paycheck_deductions
ALTER TABLE paycheck_deductions ADD COLUMN deduction_code TEXT NOT NULL DEFAULT '';

-- Backfill deduction_code for existing paycheck_deductions from deduction_types
UPDATE paycheck_deductions
SET deduction_code = COALESCE(
    (SELECT dt.code FROM deduction_types dt WHERE dt.id = paycheck_deductions.deduction_type_id),
    ''
)
WHERE deduction_code = '' AND deduction_type_id IS NOT NULL;

-- 4. Customizable per-profile expense categories
CREATE TABLE IF NOT EXISTS expense_categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    payer_profile_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    is_system INTEGER NOT NULL DEFAULT 0 CHECK (is_system IN (0, 1)),
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (payer_profile_id, name COLLATE NOCASE),
    FOREIGN KEY (payer_profile_id) REFERENCES payer_profiles(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_expense_categories_profile
    ON expense_categories(payer_profile_id, is_active DESC, sort_order ASC, name COLLATE NOCASE ASC);

-- Seed the 14 default expense categories for every existing payer profile
INSERT OR IGNORE INTO expense_categories (payer_profile_id, name, is_system, sort_order, is_active)
SELECT p.id, d.name, 1, d.sort_order, 1
FROM payer_profiles p
CROSS JOIN (
    SELECT 'Rent' AS name, 10 AS sort_order
    UNION ALL SELECT 'Utilities', 20
    UNION ALL SELECT 'Contractor / Subcontractor', 30
    UNION ALL SELECT 'Supplies', 40
    UNION ALL SELECT 'Insurance', 50
    UNION ALL SELECT 'Professional Services', 60
    UNION ALL SELECT 'Repairs & Maintenance', 70
    UNION ALL SELECT 'Equipment', 80
    UNION ALL SELECT 'Shipping & Freight', 90
    UNION ALL SELECT 'Software & Subscriptions', 100
    UNION ALL SELECT 'Travel & Meals', 110
    UNION ALL SELECT 'Taxes & Licenses', 120
    UNION ALL SELECT 'Owner Draw', 130
    UNION ALL SELECT 'Other', 140
) d;

-- Preserve any distinct custom category strings already used on historical checks or payees
INSERT OR IGNORE INTO expense_categories (payer_profile_id, name, is_system, sort_order, is_active)
SELECT DISTINCT payer_profile_id, trim(category), 0, 200, 1
FROM checks
WHERE trim(category) != '';

INSERT OR IGNORE INTO expense_categories (payer_profile_id, name, is_system, sort_order, is_active)
SELECT DISTINCT payer_profile_id, trim(default_category), 0, 200, 1
FROM payees
WHERE trim(default_category) != '';

-- 5. Persisted payroll wizard drafts (one active draft per company profile)
CREATE TABLE IF NOT EXISTS payroll_drafts (
    payer_profile_id INTEGER PRIMARY KEY,
    draft_json TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (payer_profile_id) REFERENCES payer_profiles(id) ON DELETE CASCADE
);
