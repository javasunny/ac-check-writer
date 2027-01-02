import { useState } from "react";
import { DatePickerInput } from "./DatePickerInput";
import { useFeedback } from "./FeedbackProvider";
import { getDb } from "../db/client";
import {
  deleteEmployeeRateHistory,
  employeeFullName,
  updateEmployeeRateHistory,
} from "../db/employees";
import type { Employee, EmployeeRateHistory } from "../db/types";
import { formatCurrency } from "../utils/amountToWords";
import { useEscapeKey } from "../utils/useEscapeKey";

interface EmployeeRateHistoryModalProps {
  employee: Employee;
  rows: EmployeeRateHistory[];
  onClose: () => void;
  onChanged: () => Promise<void>;
}

export function EmployeeRateHistoryModal({
  employee,
  rows,
  onClose,
  onChanged,
}: EmployeeRateHistoryModalProps) {
  const { toast, confirm } = useFeedback();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [editingRowId, setEditingRowId] = useState<number | null>(null);
  const [editDate, setEditDate] = useState("");
  const [editReason, setEditReason] = useState("");

  useEscapeKey(true, () => {
    if (editingRowId !== null) {
      setEditingRowId(null);
      return;
    }
    onClose();
  });

  function startEditRow(row: EmployeeRateHistory) {
    setError(null);
    setEditingRowId(row.id);
    setEditDate(row.effective_date);
    setEditReason(row.reason);
  }

  function cancelEditRow() {
    setEditingRowId(null);
    setEditDate("");
    setEditReason("");
  }

  async function handleSaveRow(rowId: number) {
    setError(null);
    setSaving(true);
    try {
      const db = await getDb();
      await updateEmployeeRateHistory(db, rowId, {
        effective_date: editDate,
        reason: editReason,
      });
      await onChanged();
      setEditingRowId(null);
      toast.success("Rate history entry updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteRow(row: EmployeeRateHistory) {
    const rateLabel =
      row.pay_type === "hourly"
        ? `${formatCurrency(row.hourly_rate_cents)}/hr`
        : `${formatCurrency(row.annual_salary_cents)}/yr`;
    const ok = await confirm({
      title: "Delete Rate History Entry",
      message: `Delete the ${rateLabel} entry effective ${row.effective_date}? Historical paychecks will not be altered.`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;

    setError(null);
    setSaving(true);
    try {
      const db = await getDb();
      await deleteEmployeeRateHistory(db, row.id);
      if (editingRowId === row.id) {
        cancelEditRow();
      }
      await onChanged();
      toast.success("Rate history entry deleted.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Employee Rate History"
    >
      <div className="modal-panel modal-form modal-form-wide">
        <div className="modal-header" style={{ gap: 12 }}>
          <div style={{ minWidth: 0 }}>
            <h2>Pay Rate History: {employeeFullName(employee)}</h2>
            <p className="muted small">
              Every initial rate and subsequent pay change is logged here. You
              can edit dates or reasons directly.
            </p>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            aria-label="Close"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="modal-body-scroll">
          {error && <div className="banner banner-error">{error}</div>}

          {rows.length === 0 ? (
            <p className="muted">
              No rate history entries recorded yet for this employee.
            </p>
          ) : (
            <div style={{ overflowX: "auto", minWidth: 0 }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ minWidth: 138 }}>Effective Date</th>
                    <th>Pay Type</th>
                    <th>Frequency</th>
                    <th className="num-col">Rate / Salary</th>
                    <th className="num-col">OT Mult.</th>
                    <th style={{ minWidth: 160 }}>Reason</th>
                    <th style={{ whiteSpace: "nowrap" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const isEditing = editingRowId === row.id;
                    return (
                      <tr key={row.id}>
                        <td className="mono-num">
                          {isEditing ? (
                            <DatePickerInput
                              value={editDate}
                              onChange={setEditDate}
                              ariaLabel="Edit Effective Date"
                            />
                          ) : (
                            row.effective_date
                          )}
                        </td>
                        <td>{row.pay_type}</td>
                        <td>{row.pay_frequency}</td>
                        <td className="num-col">
                          {row.pay_type === "hourly"
                            ? `${formatCurrency(row.hourly_rate_cents)}/hr`
                            : `${formatCurrency(row.annual_salary_cents)}/yr`}
                        </td>
                        <td className="num-col">
                          {row.pay_type === "hourly"
                            ? `${(row.overtime_multiplier_bp / 10000).toFixed(2)}x`
                            : "—"}
                        </td>
                        <td>
                          {isEditing ? (
                            <input
                              type="text"
                              value={editReason}
                              onChange={(e) => setEditReason(e.target.value)}
                              placeholder="e.g. Annual raise"
                              aria-label="Edit Reason"
                              style={{ width: "100%", minWidth: 0 }}
                            />
                          ) : (
                            row.reason || "—"
                          )}
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          <div className="button-group" style={{ flexWrap: "nowrap" }}>
                            {isEditing ? (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary"
                                  disabled={saving}
                                  onClick={() => void handleSaveRow(row.id)}
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-ghost"
                                  disabled={saving}
                                  onClick={cancelEditRow}
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  disabled={saving}
                                  onClick={() => startEditRow(row)}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-danger"
                                  disabled={saving}
                                  onClick={() => void handleDeleteRow(row)}
                                >
                                  Delete
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="form-actions modal-footer-actions">
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
