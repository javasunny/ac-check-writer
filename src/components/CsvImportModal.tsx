import { useState, type ChangeEvent } from "react";
import { getDb } from "../db/client";
import {
  importChecksFromCsvRows,
  type ImportChecksSummary,
} from "../db/csvImportDb";
import type { BankAccount, PayerProfile } from "../db/types";
import { formatCurrency } from "../utils/amountToWords";
import { parseChecksCsv, type CsvParseResult } from "../utils/csvImport";
import { useEscapeKey } from "../utils/useEscapeKey";

interface CsvImportModalProps {
  activeProfile: PayerProfile;
  bankAccounts: BankAccount[];
  onImported: (summary: ImportChecksSummary) => Promise<void>;
  onClose: () => void;
}

export function CsvImportModal({
  activeProfile,
  bankAccounts,
  onImported,
  onClose,
}: CsvImportModalProps) {
  const [selectedBankId, setSelectedBankId] = useState<number>(
    bankAccounts[0]?.id ?? 0
  );
  const [fileName, setFileName] = useState<string>("");
  const [parsed, setParsed] = useState<CsvParseResult | null>(null);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [extractPayees, setExtractPayees] = useState(true);
  const [updateNextCheckNumber, setUpdateNextCheckNumber] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscapeKey(true, onClose);

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    setError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const text = await file.text();
    const res = parseChecksCsv(text);
    setParsed(res);
  }

  async function handleImport() {
    if (!parsed || parsed.rows.length === 0) return;
    if (!selectedBankId) {
      setError("Please select a bank account.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const db = await getDb();
      const summary = await importChecksFromCsvRows(db, {
        payerProfileId: activeProfile.id,
        bankAccountId: selectedBankId,
        layoutKey: activeProfile.default_layout,
        rows: parsed.rows,
        skipDuplicates,
        extractPayees,
        updateNextCheckNumber,
      });
      await onImported(summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Import Checks from CSV"
    >
      <div className="modal-panel modal-csv">
        <div className="modal-header">
          <div>
            <h2>Import Checks from CSV</h2>
            <p className="muted small">
              Expected columns:{" "}
              <code>check_number,check_date,payee_name,amount,memo</code>{" "}
              (optional: <code>category</code>)
            </p>
          </div>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>

        {error && <div className="banner banner-error">{error}</div>}

        <div className="form-grid">
          <label className="field field-span-2">
            <span>CSV File</span>
            <input type="file" accept=".csv,text/csv" onChange={(e) => void handleFileChange(e)} />
          </label>
          <label className="field">
            <span>Target Bank Account</span>
            <select
              value={selectedBankId}
              onChange={(e) => setSelectedBankId(Number(e.target.value))}
            >
              {bankAccounts.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.bank_name} (••••{b.account_number.slice(-4)})
                </option>
              ))}
            </select>
          </label>
        </div>

        {parsed && (
          <div className="csv-preview-body">
            <div className="stats-row">
              <div className="stat-chip">
                <span className="stat-label">File</span>
                <strong>{fileName}</strong>
              </div>
              <div className="stat-chip">
                <span className="stat-label">Valid Rows</span>
                <strong>{parsed.rows.length}</strong>
              </div>
              <div className="stat-chip">
                <span className="stat-label">Grand Total</span>
                <strong>{formatCurrency(parsed.totalCents)}</strong>
              </div>
              <div className="stat-chip">
                <span className="stat-label">Unique Payees</span>
                <strong>{parsed.uniquePayees.length}</strong>
              </div>
              {parsed.maxNumericCheckNumber !== null && (
                <div className="stat-chip">
                  <span className="stat-label">Suggested Next #</span>
                  <strong>{parsed.maxNumericCheckNumber + 1}</strong>
                </div>
              )}
            </div>

            {parsed.errors.length > 0 && (
              <div className="banner banner-warn">
                <strong>{parsed.errors.length} warning(s):</strong>{" "}
                {parsed.errors.slice(0, 3).join(" | ")}
              </div>
            )}

            <div className="checkbox-group">
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={skipDuplicates}
                  onChange={(e) => setSkipDuplicates(e.target.checked)}
                />
                <span>Skip duplicate check numbers already in register</span>
              </label>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={extractPayees}
                  onChange={(e) => setExtractPayees(e.target.checked)}
                />
                <span>Auto-extract new payees to Payees directory</span>
              </label>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={updateNextCheckNumber}
                  onChange={(e) => setUpdateNextCheckNumber(e.target.checked)}
                />
                <span>
                  Update Next Check # to{" "}
                  {parsed.maxNumericCheckNumber !== null
                    ? parsed.maxNumericCheckNumber + 1
                    : "max + 1"}
                </span>
              </label>
            </div>

            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Check #</th>
                    <th>Date</th>
                    <th>Payee</th>
                    <th>Amount</th>
                    <th>Memo</th>
                  </tr>
                </thead>
                <tbody>
                  {parsed.rows.slice(0, 20).map((row) => (
                    <tr key={`${row.rowNumber}-${row.checkNumber}`}>
                      <td>{row.checkNumber}</td>
                      <td>{row.checkDate}</td>
                      <td>{row.payeeName}</td>
                      <td>{formatCurrency(row.amountCents)}</td>
                      <td>{row.memo || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {parsed.rows.length > 20 && (
                <p className="muted small table-note">
                  Showing first 20 of {parsed.rows.length} rows.
                </p>
              )}
            </div>
          </div>
        )}

        <div className="form-actions modal-footer-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !parsed || parsed.rows.length === 0}
            onClick={() => void handleImport()}
          >
            {busy
              ? "Importing..."
              : parsed
              ? `Import ${parsed.rows.length} Checks`
              : "Import Checks"}
          </button>
        </div>
      </div>
    </div>
  );
}
