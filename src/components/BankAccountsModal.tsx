import { useEffect, useRef, useState, type FormEvent } from "react";
import { getDb } from "../db/client";
import {
  createBankAccount,
  deleteBankAccount,
  listBankAccounts,
  setDefaultBankAccount,
  updateBankAccount,
} from "../db/profiles";
import type { BankAccount, PayerProfile } from "../db/types";
import { isValidAbaRouting } from "../utils/abaChecksum";
import { maskAccountNumber } from "../utils/masking";
import { useEscapeKey } from "../utils/useEscapeKey";
import { useModalAutoFocus } from "../utils/useModalAutoFocus";
import { useFeedback } from "./FeedbackProvider";

interface BankAccountsModalProps {
  profile: PayerProfile;
  onChanged: () => Promise<void>;
  onClose: () => void;
}

interface BankFormState {
  id: number | null;
  bank_name: string;
  bank_address: string;
  routing_number: string;
  fractional_number: string;
  account_number: string;
  next_check_number: string;
}

function emptyBankForm(): BankFormState {
  return {
    id: null,
    bank_name: "",
    bank_address: "",
    routing_number: "",
    fractional_number: "",
    account_number: "",
    next_check_number: "1001",
  };
}

export function BankAccountsModal({
  profile,
  onChanged,
  onClose,
}: BankAccountsModalProps) {
  const { toast, confirm } = useFeedback();
  const modalRef = useRef<HTMLDivElement>(null);
  useModalAutoFocus(true, modalRef);

  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [editing, setEditing] = useState<BankFormState | null>(null);
  const [showAccount, setShowAccount] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscapeKey(true, () => {
    if (editing) {
      setEditing(null);
      setError(null);
    } else {
      onClose();
    }
  });

  async function reload() {
    const db = await getDb();
    setAccounts(await listBankAccounts(db, profile.id));
  }

  useEffect(() => {
    void reload();
  }, [profile.id]);

  function startAdd() {
    setError(null);
    setShowAccount(true);
    setEditing(emptyBankForm());
  }

  function startEdit(bank: BankAccount) {
    setError(null);
    setShowAccount(false);
    setEditing({
      id: bank.id,
      bank_name: bank.bank_name,
      bank_address: bank.bank_address,
      routing_number: bank.routing_number,
      fractional_number: bank.fractional_number ?? "",
      account_number: bank.account_number,
      next_check_number: String(bank.next_check_number),
    });
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setError(null);
    if (!editing.bank_name.trim()) {
      setError("Bank name is required.");
      return;
    }
    if (!isValidAbaRouting(editing.routing_number.trim())) {
      setError("Routing number must be a valid 9-digit ABA number (checksum failed).");
      return;
    }
    if (!editing.account_number.trim()) {
      setError("Account number is required.");
      return;
    }
    const nextCheck = Number.parseInt(editing.next_check_number, 10);
    if (!Number.isInteger(nextCheck) || nextCheck <= 0) {
      setError("Next check number must be a positive integer.");
      return;
    }

    setSaving(true);
    try {
      const db = await getDb();
      if (editing.id === null) {
        await createBankAccount(db, profile.id, {
          bank_name: editing.bank_name,
          bank_address: editing.bank_address,
          routing_number: editing.routing_number,
          fractional_number: editing.fractional_number,
          account_number: editing.account_number,
          next_check_number: nextCheck,
          is_default: accounts.length === 0 ? 1 : 0,
        });
        toast.success(`Added bank account "${editing.bank_name.trim()}".`);
      } else {
        await updateBankAccount(db, editing.id, {
          bank_name: editing.bank_name,
          bank_address: editing.bank_address,
          routing_number: editing.routing_number,
          fractional_number: editing.fractional_number,
          account_number: editing.account_number,
          next_check_number: nextCheck,
        });
        toast.success(`Updated bank account "${editing.bank_name.trim()}".`);
      }
      setEditing(null);
      await reload();
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleSetDefault(bank: BankAccount) {
    setError(null);
    try {
      const db = await getDb();
      await setDefaultBankAccount(db, profile.id, bank.id);
      toast.success(`"${bank.bank_name}" is now the default bank account.`);
      await reload();
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDelete(bank: BankAccount) {
    const ok = await confirm({
      title: "Delete Bank Account",
      message: `Delete "${bank.bank_name}" (${maskAccountNumber(bank.account_number)})? Accounts referenced by existing checks or payroll runs cannot be deleted.`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    setError(null);
    try {
      const db = await getDb();
      await deleteBankAccount(db, bank.id);
      toast.success(`Deleted bank account "${bank.bank_name}".`);
      await reload();
      await onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  const routingValue = editing?.routing_number.trim() ?? "";
  const routingStatus =
    routingValue.length === 0
      ? null
      : isValidAbaRouting(routingValue)
        ? { ok: true, text: "Valid ABA routing number" }
        : { ok: false, text: "Invalid ABA checksum (requires 9 valid digits)" };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Bank Accounts — ${profile.name}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel modal-form modal-form-wide" ref={modalRef}>
        <div className="modal-header">
          <div>
            <h2>Bank Accounts — {profile.name}</h2>
            <p className="muted small">
              Maintain multiple bank accounts (e.g. operating &amp; payroll) with independent check numbering.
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

          {!editing ? (
            <>
              <div className="card-header-row">
                <span className="muted small">{accounts.length} account(s) configured</span>
                <button type="button" className="btn btn-sm btn-primary" onClick={startAdd}>
                  + Add Bank Account
                </button>
              </div>
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Bank Name</th>
                      <th>Routing #</th>
                      <th>Account #</th>
                      <th className="num-col">Next Check #</th>
                      <th>Default</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {accounts.map((b) => (
                      <tr key={b.id}>
                        <td>
                          <strong>{b.bank_name}</strong>
                          {b.bank_address && (
                            <div className="muted small">{b.bank_address}</div>
                          )}
                        </td>
                        <td className="mono-num">{b.routing_number}</td>
                        <td className="mono-num">{maskAccountNumber(b.account_number)}</td>
                        <td className="num-col mono-num">{b.next_check_number}</td>
                        <td>
                          {b.is_default === 1 ? (
                            <span className="pill pill-company">Default</span>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              onClick={() => void handleSetDefault(b)}
                            >
                              Set Default
                            </button>
                          )}
                        </td>
                        <td>
                          <div className="button-group">
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => startEdit(b)}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              disabled={accounts.length <= 1}
                              onClick={() => void handleDelete(b)}
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <form onSubmit={(e) => void handleSave(e)}>
              <h3>{editing.id === null ? "Add Bank Account" : "Edit Bank Account"}</h3>
              <div className="form-grid-12">
                <label className="field col-5">
                  <span>Bank Name *</span>
                  <input
                    type="text"
                    value={editing.bank_name}
                    onChange={(e) =>
                      setEditing({ ...editing, bank_name: e.target.value })
                    }
                    required
                  />
                </label>
                <label className="field col-7">
                  <span>Bank Address</span>
                  <input
                    type="text"
                    value={editing.bank_address}
                    onChange={(e) =>
                      setEditing({ ...editing, bank_address: e.target.value })
                    }
                  />
                </label>
                <label className="field col-4">
                  <span>Routing Number (ABA 9 digits) *</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={9}
                    value={editing.routing_number}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        routing_number: e.target.value.replace(/\D/g, ""),
                      })
                    }
                    placeholder="021000021"
                    required
                  />
                  {routingStatus && (
                    <small className={routingStatus.ok ? "text-ok" : "text-error"}>
                      {routingStatus.text}
                    </small>
                  )}
                </label>
                <label className="field col-5">
                  <span>Account Number *</span>
                  <div className="input-with-icon">
                    <input
                      type={showAccount ? "text" : "password"}
                      value={editing.account_number}
                      onChange={(e) =>
                        setEditing({ ...editing, account_number: e.target.value })
                      }
                      required
                    />
                    <button
                      type="button"
                      className="input-icon-btn"
                      aria-label={
                        showAccount ? "Hide account number" : "Show account number"
                      }
                      title={showAccount ? "Hide account number" : "Show account number"}
                      onClick={() => setShowAccount((v) => !v)}
                    >
                      {showAccount ? (
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M10.585 10.587a2 2 0 0 0 2.829 2.828" />
                          <path d="M16.681 16.673A8.717 8.717 0 0 1 12 18c-4.418 0-8.113-2.62-9.5-6a10.422 10.422 0 0 1 3.745-4.462" />
                          <path d="M9.88 5.24A9.254 9.254 0 0 1 12 5c4.418 0 8.113 2.62 9.5 6a10.415 10.415 0 0 1-2.163 3.247" />
                          <path d="M3 3l18 18" />
                        </svg>
                      ) : (
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M2.5 12C3.887 8.62 7.582 6 12 6s8.113 2.62 9.5 6c-1.387 3.38-5.082 6-9.5 6s-8.113-2.62-9.5-6Z" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                      )}
                    </button>
                  </div>
                </label>
                <label className="field col-3">
                  <span>Next Check # *</span>
                  <input
                    type="number"
                    min={1}
                    value={editing.next_check_number}
                    onChange={(e) =>
                      setEditing({ ...editing, next_check_number: e.target.value })
                    }
                    required
                  />
                </label>
                <label className="field col-4">
                  <span>Bank Fractional # (Optional)</span>
                  <input
                    type="text"
                    value={editing.fractional_number}
                    onChange={(e) =>
                      setEditing({ ...editing, fractional_number: e.target.value })
                    }
                    placeholder="e.g. 2-1/710"
                  />
                </label>
              </div>
              <div className="form-actions">
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    setEditing(null);
                    setError(null);
                  }}
                >
                  Back
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving
                    ? "Saving..."
                    : editing.id === null
                      ? "Add Account"
                      : "Save Account"}
                </button>
              </div>
            </form>
          )}
        </div>

        <div className="form-actions modal-footer-actions">
          <button type="button" className="btn" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
