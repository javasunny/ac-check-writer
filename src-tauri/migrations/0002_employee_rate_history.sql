-- 15. Employee Pay Rate History
CREATE TABLE IF NOT EXISTS employee_rate_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER NOT NULL,
    pay_type TEXT NOT NULL CHECK (pay_type IN ('hourly', 'salary')),
    pay_frequency TEXT NOT NULL CHECK (pay_frequency IN ('weekly', 'biweekly', 'semimonthly', 'monthly')),
    hourly_rate_cents INTEGER NOT NULL DEFAULT 0 CHECK (hourly_rate_cents >= 0),
    annual_salary_cents INTEGER NOT NULL DEFAULT 0 CHECK (annual_salary_cents >= 0),
    overtime_multiplier_bp INTEGER NOT NULL DEFAULT 15000 CHECK (overtime_multiplier_bp >= 10000),
    effective_date TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_employee_rate_history_emp
    ON employee_rate_history(employee_id, effective_date DESC, id DESC);
