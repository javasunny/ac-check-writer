CREATE TABLE IF NOT EXISTS paycheck_timecards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  paycheck_id INTEGER NOT NULL REFERENCES paychecks(id) ON DELETE CASCADE,
  work_date TEXT NOT NULL,
  time_in TEXT NOT NULL DEFAULT '',
  time_out TEXT NOT NULL DEFAULT '',
  deduct_lunch INTEGER NOT NULL DEFAULT 0 CHECK (deduct_lunch IN (0, 1)),
  lunch_minutes INTEGER NOT NULL DEFAULT 30,
  worked_minutes INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_paycheck_timecards_paycheck_id
  ON paycheck_timecards(paycheck_id);
