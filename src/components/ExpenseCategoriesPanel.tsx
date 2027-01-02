import { useEffect, useState, type FormEvent } from "react";
import {
  createExpenseCategory,
  listExpenseCategories,
  renameExpenseCategory,
  toggleExpenseCategoryActive,
} from "../db/categories";
import { getDb } from "../db/client";
import type { ExpenseCategory, PayerProfile } from "../db/types";
import { useFeedback } from "./FeedbackProvider";

interface ExpenseCategoriesPanelProps {
  activeProfile: PayerProfile;
}

export function ExpenseCategoriesPanel({
  activeProfile,
}: ExpenseCategoriesPanelProps) {
  const { toast } = useFeedback();
  const [categories, setCategories] = useState<ExpenseCategory[]>([]);
  const [newName, setNewName] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingName, setEditingName] = useState("");
  const [updateExisting, setUpdateExisting] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function reload() {
    const db = await getDb();
    setCategories(await listExpenseCategories(db, activeProfile.id, true));
  }

  useEffect(() => {
    setEditingId(null);
    setError(null);
    void reload();
  }, [activeProfile.id]);

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!newName.trim()) return;
    try {
      const db = await getDb();
      await createExpenseCategory(db, activeProfile.id, newName);
      setNewName("");
      await reload();
      toast.success(`Added category "${newName.trim()}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleRename(cat: ExpenseCategory) {
    setError(null);
    try {
      const db = await getDb();
      await renameExpenseCategory(db, cat.id, editingName, updateExisting);
      setEditingId(null);
      await reload();
      toast.success(
        updateExisting
          ? `Renamed "${cat.name}" to "${editingName.trim()}" and updated existing records.`
          : `Renamed "${cat.name}" to "${editingName.trim()}".`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleToggle(cat: ExpenseCategory) {
    setError(null);
    try {
      const db = await getDb();
      await toggleExpenseCategoryActive(db, cat.id, cat.is_active === 0);
      await reload();
      toast.success(
        cat.is_active === 1
          ? `Archived category "${cat.name}".`
          : `Restored category "${cat.name}".`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="page-stack">
      <div className="subcard">
        <h3>Expense Categories — {activeProfile.name}</h3>
        <p className="muted small" style={{ marginBottom: 12 }}>
          Add custom categories, rename existing ones, or archive unused categories.
          Archived categories remain visible on historical checks.
        </p>

        {error && <div className="banner banner-error">{error}</div>}

        <form onSubmit={(e) => void handleAdd(e)} className="input-with-btn" style={{ marginBottom: 14 }}>
          <input
            type="text"
            placeholder="New category name (e.g. Fuel, Marketing, Legal)"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={!newName.trim()}>
            + Add Category
          </button>
        </form>

        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Category Name</th>
                <th>Type</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {categories.map((cat) => {
                const isEditing = editingId === cat.id;
                return (
                  <tr
                    key={cat.id}
                    className={cat.is_active === 0 ? "template-item-inactive" : ""}
                  >
                    <td>
                      {isEditing ? (
                        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                          <input
                            type="text"
                            value={editingName}
                            onChange={(e) => setEditingName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void handleRename(cat);
                              } else if (e.key === "Escape") {
                                setEditingId(null);
                              }
                            }}
                          />
                          <label className="checkbox-row small">
                            <input
                              type="checkbox"
                              checked={updateExisting}
                              onChange={(e) => setUpdateExisting(e.target.checked)}
                            />
                            <span>Update existing checks &amp; payees</span>
                          </label>
                        </div>
                      ) : (
                        <strong>{cat.name}</strong>
                      )}
                    </td>
                    <td>
                      <span className="badge">
                        {cat.is_system === 1 ? "Default" : "Custom"}
                      </span>
                    </td>
                    <td>{cat.is_active === 1 ? "Active" : "Archived"}</td>
                    <td>
                      <div className="button-group">
                        {isEditing ? (
                          <>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => void handleRename(cat)}
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              onClick={() => setEditingId(null)}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                setEditingId(cat.id);
                                setEditingName(cat.name);
                                setUpdateExisting(true);
                                setError(null);
                              }}
                            >
                              Rename
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              onClick={() => void handleToggle(cat)}
                            >
                              {cat.is_active === 1 ? "Archive" : "Restore"}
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
      </div>
    </div>
  );
}
