-- Backfill initial pay rate history for any employee without existing history rows
INSERT INTO employee_rate_history (
    employee_id,
    pay_type,
    pay_frequency,
    hourly_rate_cents,
    annual_salary_cents,
    overtime_multiplier_bp,
    effective_date,
    reason
)
SELECT
    e.id,
    e.pay_type,
    e.pay_frequency,
    e.hourly_rate_cents,
    e.annual_salary_cents,
    e.overtime_multiplier_bp,
    CASE
        WHEN length(e.created_at) >= 10 THEN substr(e.created_at, 1, 10)
        ELSE date('now')
    END,
    'Initial rate'
FROM employees e
WHERE NOT EXISTS (
    SELECT 1 FROM employee_rate_history h WHERE h.employee_id = e.id
);
