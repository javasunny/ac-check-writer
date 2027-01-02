import { useEffect, useRef, useState, type FormEvent } from "react";
import { useFeedback } from "../components/FeedbackProvider";
import { StateSelect } from "../components/StateSelect";
import { listExpenseCategories } from "../db/categories";
import { getDb } from "../db/client";
import {
  createPayee,
  deletePayee,
  listPayees,
  updatePayee,
  type PayeeInput,
} from "../db/payees";
import type { Payee, PayerProfile } from "../db/types";
import {
  detectTaxIdKind,
  formatEin,
  formatSsn,
  validateTaxId,
} from "../utils/formatters";
import { useEscapeKey } from "../utils/useEscapeKey";
import { useModalAutoFocus } from "../utils/useModalAutoFocus";

interface PayeesPageProps {
  activeProfile: PayerProfile;
}

const EMPTY_PAYEE: PayeeInput = {
  name: "",
  address_line1: "",
  address_line2: "",
  city: "",
  state: "",
  zip: "",
  default_memo: "",
  tax_id: "",
  is_1099_eligible: 0,
  default_category: "",
};

export function PayeesPage({ activeProfile }: PayeesPageProps) {
  const { toast, confirm } = useFeedback();
  const [payees, setPayees] = useState<Payee[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [showFormModal, setShowFormModal] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<PayeeInput>(EMPTY_PAYEE);
  const [taxIdKind, setTaxIdKind] = useState<"ein" | "ssn">("ein");
  const [error, setError] = useState<string | null>(null);
  const modalRef = useRef<HTMLFormElement>(null);

  useModalAutoFocus(showFormModal, modalRef);

  async function reload(term = search) {
    const db = await getDb();
    const [payeeRows, catRows] = await Promise.all([
      listPayees(db, activeProfile.id, term),
      listExpenseCategories(db, activeProfile.id, false),
    ]);
    setPayees(payeeRows);
    setCategories(catRows.map((c) => c.name));
  }

  useEffect(() => {
    void reload("");
    setSearch("");
    setShowFormModal(false);
    setEditingId(null);
    setForm(EMPTY_PAYEE);
    setTaxIdKind("ein");
  }, [activeProfile.id]);

  function openNewModal() {
    setError(null);
    setEditingId(null);
    setForm(EMPTY_PAYEE);
    setTaxIdKind("ein");
    setShowFormModal(true);
  }

  function startEdit(payee: Payee) {
    setError(null);
    setEditingId(payee.id);
    const taxId = payee.tax_id ?? "";
    setTaxIdKind(detectTaxIdKind(taxId));
    setForm({
      name: payee.name,
      address_line1: payee.address_line1,
      address_line2: payee.address_line2,
      city: payee.city,
      state: payee.state,
      zip: payee.zip,
      default_memo: payee.default_memo,
      tax_id: taxId,
      is_1099_eligible: payee.is_1099_eligible ?? 0,
      default_category: payee.default_category ?? "",
    });
    setShowFormModal(true);
  }

  function closeModal() {
    setShowFormModal(false);
    setEditingId(null);
    setForm(EMPTY_PAYEE);
    setTaxIdKind("ein");
    setError(null);
  }

  useEscapeKey(showFormModal, closeModal);

  function switchTaxIdKind(nextKind: "ein" | "ssn") {
    setTaxIdKind(nextKind);
    const current = form.tax_id ?? "";
    if (!current.trim()) return;
    setForm({
      ...form,
      tax_id: nextKind === "ein" ? formatEin(current) : formatSsn(current),
    });
  }

  const taxIdStatus = validateTaxId(form.tax_id ?? "", taxIdKind);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!form.name.trim()) {
      setError("Payee name is required.");
      return;
    }
    const taxCheck = validateTaxId(form.tax_id ?? "", taxIdKind);
    if (!taxCheck.valid) {
      setError(taxCheck.message ?? "Invalid Tax ID.");
      return;
    }
    try {
      const db = await getDb();
      if (editingId === null) {
        await createPayee(db, activeProfile.id, form);
        toast.success(`Added payee "${form.name.trim()}".`);
      } else {
        await updatePayee(db, editingId, form);
        toast.success(`Updated payee "${form.name.trim()}".`);
      }
      setShowFormModal(false);
      setEditingId(null);
      setForm(EMPTY_PAYEE);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDelete(payee: Payee) {
    const ok = await confirm({
      title: "Delete Payee",
      message: `Are you sure you want to delete "${payee.name}"? Existing checks referencing this payee will keep their printed name.`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    try {
      const db = await getDb();
      await deletePayee(db, payee.id);
      if (editingId === payee.id) {
        closeModal();
      }
      await reload();
      toast.success(`Deleted payee "${payee.name}".`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="page-stack">
      <div className="card">
        <div className="card-header-row">
          <div>
            <h1>Payees ({payees.length})</h1>
            <p className="muted">
              Saved payees for <strong>{activeProfile.name}</strong>.
            </p>
          </div>
          <div className="button-group">
            <input
              type="search"
              className="search-input"
              placeholder="Search payees..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                void reload(e.target.value);
              }}
            />
            <button
              type="button"
              className="btn btn-primary"
              onClick={openNewModal}
            >
              + Add Payee
            </button>
          </div>
        </div>

        {error && !showFormModal && <div className="banner banner-error">{error}</div>}

        {payees.length === 0 ? (
          <div className="empty-state">
            <p>No payees saved yet.</p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={openNewModal}
            >
              + Add First Payee
            </button>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Category</th>
                  <th>Address</th>
                  <th>Default Memo</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {payees.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <strong>{p.name}</strong>{" "}
                      {p.is_1099_eligible === 1 && (
                        <span className="pill pill-company" style={{ marginLeft: 4 }}>
                          1099
                        </span>
                      )}
                    </td>
                    <td>{p.default_category || "—"}</td>
                    <td>
                      {[p.address_line1, p.city, p.state, p.zip]
                        .filter(Boolean)
                        .join(", ") || "—"}
                    </td>
                    <td>{p.default_memo || "—"}</td>
                    <td>
                      <div className="button-group">
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => startEdit(p)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() => void handleDelete(p)}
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
        )}
      </div>

      {showFormModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={editingId === null ? "Add Payee" : "Edit Payee"}
        >
          <form
            ref={modalRef}
            className="modal-panel modal-form"
            onSubmit={(e) => void handleSubmit(e)}
          >
            <div className="modal-header">
              <div>
                <h2>{editingId === null ? "Add Payee" : "Edit Payee"}</h2>
                <p className="muted small">
                  Saved to <strong>{activeProfile.name}</strong>.
                </p>
              </div>
              <button
                type="button"
                className="modal-close-btn"
                aria-label="Close"
                onClick={closeModal}
              >
                ×
              </button>
            </div>

            {error && <div className="banner banner-error">{error}</div>}

            <div className="modal-body-scroll">
              <div className="form-grid-12">
                <label className="field col-8">
                  <span>Payee Name *</span>
                  <input
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. Acme Property Management LLC"
                    required
                  />
                </label>
                <label className="field col-4">
                  <span>Default Memo</span>
                  <input
                    type="text"
                    value={form.default_memo}
                    onChange={(e) =>
                      setForm({ ...form, default_memo: e.target.value })
                    }
                    placeholder="Account # or Rent"
                  />
                </label>
                <label className="field col-8">
                  <span>Address Line 1</span>
                  <input
                    type="text"
                    value={form.address_line1}
                    onChange={(e) =>
                      setForm({ ...form, address_line1: e.target.value })
                    }
                  />
                </label>
                <label className="field col-4">
                  <span>Address Line 2</span>
                  <input
                    type="text"
                    value={form.address_line2}
                    onChange={(e) =>
                      setForm({ ...form, address_line2: e.target.value })
                    }
                  />
                </label>
                <label className="field col-5">
                  <span>City</span>
                  <input
                    type="text"
                    value={form.city}
                    onChange={(e) => setForm({ ...form, city: e.target.value })}
                  />
                </label>
                <label className="field col-3">
                  <span>State</span>
                  <StateSelect
                    value={form.state}
                    onChange={(code) => setForm({ ...form, state: code })}
                  />
                </label>
                <label className="field col-4">
                  <span>ZIP</span>
                  <input
                    type="text"
                    value={form.zip}
                    onChange={(e) => setForm({ ...form, zip: e.target.value })}
                  />
                </label>

                <label className="field col-4">
                  <span>Default Category</span>
                  <select
                    value={form.default_category ?? ""}
                    onChange={(e) =>
                      setForm({ ...form, default_category: e.target.value })
                    }
                  >
                    <option value="">Uncategorized</option>
                    {categories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                    {form.default_category && !categories.includes(form.default_category) && (
                      <option value={form.default_category}>
                        {form.default_category} (Archived)
                      </option>
                    )}
                  </select>
                </label>
                <div className="field col-4">
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                    }}
                  >
                    <span>Tax ID</span>
                    <div className="unit-toggle" role="group" aria-label="Tax ID format">
                      <button
                        type="button"
                        className={`unit-btn${taxIdKind === "ein" ? " active" : ""}`}
                        onClick={() => switchTaxIdKind("ein")}
                      >
                        EIN
                      </button>
                      <button
                        type="button"
                        className={`unit-btn${taxIdKind === "ssn" ? " active" : ""}`}
                        onClick={() => switchTaxIdKind("ssn")}
                      >
                        SSN
                      </button>
                    </div>
                  </div>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={taxIdKind === "ein" ? 10 : 11}
                    value={form.tax_id ?? ""}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        tax_id:
                          taxIdKind === "ein"
                            ? formatEin(e.target.value)
                            : formatSsn(e.target.value),
                      })
                    }
                    placeholder={
                      taxIdKind === "ein" ? "12-3456789" : "123-45-6789"
                    }
                  />
                  {(form.tax_id ?? "").trim() ? (
                    <small className={taxIdStatus.valid ? "text-ok" : "text-error"}>
                      {taxIdStatus.message}
                    </small>
                  ) : (
                    form.is_1099_eligible === 1 && (
                      <small className="muted small">Recommended for 1099-NEC</small>
                    )
                  )}
                </div>
                <div className="col-4 field-action-row" style={{ paddingBottom: 8 }}>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={form.is_1099_eligible === 1}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          is_1099_eligible: e.target.checked ? 1 : 0,
                        })
                      }
                    />
                    <span>1099-NEC Eligible</span>
                  </label>
                </div>
              </div>
            </div>

            <div className="form-actions modal-footer-actions">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={closeModal}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                {editingId === null ? "Add Payee" : "Save Changes"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
