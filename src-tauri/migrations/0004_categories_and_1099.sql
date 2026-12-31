-- 0004: Expense categories on checks/payees and 1099-NEC contractor tracking
ALTER TABLE payees ADD COLUMN tax_id TEXT NOT NULL DEFAULT '';
ALTER TABLE payees ADD COLUMN is_1099_eligible INTEGER NOT NULL DEFAULT 0 CHECK (is_1099_eligible IN (0, 1));
ALTER TABLE payees ADD COLUMN default_category TEXT NOT NULL DEFAULT '';
ALTER TABLE checks ADD COLUMN category TEXT NOT NULL DEFAULT '';
