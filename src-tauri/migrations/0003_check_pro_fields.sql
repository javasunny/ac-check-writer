-- 0003: Professional check fields (optional company logo, void-after notice, bank fractional routing number)
ALTER TABLE payer_profiles ADD COLUMN logo_path TEXT;
ALTER TABLE payer_profiles ADD COLUMN void_after_days INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bank_accounts ADD COLUMN fractional_number TEXT NOT NULL DEFAULT '';
