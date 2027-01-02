import { useEffect, useMemo, useRef, useState } from "react";
import { PDFDocument } from "pdf-lib";
import { CsvImportModal } from "../components/CsvImportModal";
import { DatePickerInput } from "../components/DatePickerInput";
import { useFeedback } from "../components/FeedbackProvider";
import { PdfPreviewModal } from "../components/PdfPreviewModal";
import { RowActionMenu, type RowActionItem } from "../components/RowActionMenu";
import { listExpenseCategories } from "../db/categories";
import { getDb } from "../db/client";
import type { ImportChecksSummary } from "../db/csvImportDb";
import { listPayees } from "../db/payees";
import { getPayrollCheckRenderData } from "../db/payroll";
import { listBankAccounts } from "../db/profiles";
import {
  listChecks,
  setCheckCleared,
  setChecksClearedBatch,
  updateCheckMetadata,
  voidCheck,
} from "../db/register";
import { parseCheckRenderSnapshot } from "../db/snapshots";
import type {
  BankAccount,
  CheckRecord,
  CheckStatus,
  CheckType,
  Payee,
  PayerProfile,
} from "../db/types";
import {
  formatPayeeAddressLines,
  loadMicrFontBytes,
  renderChecksPdf,
} from "../pdf/checkRenderer";
import { renderPayrollChecksPdf, type PayrollCheckRenderItem } from "../pdf/payrollRenderer";
import { formatCurrency } from "../utils/amountToWords";
import { maskAccountNumber } from "../utils/masking";
import { loadSignatureImage } from "../utils/signatureFile";
import { useEscapeKey } from "../utils/useEscapeKey";
import { useModalAutoFocus } from "../utils/useModalAutoFocus";
import type { DuplicateCheckDraft } from "./WriteCheckPage";

interface RegisterPageProps {
  activeProfile: PayerProfile;
  onDuplicateCheck?: (draft: DuplicateCheckDraft) => void;
}

type SortKey = "check_number" | "check_date" | "payee_name" | "amount_cents";
type SortDir = "asc" | "desc";

const PAGE_SIZE = 50;

function parseCheckNumForSort(val: string): number {
  const n = Number.parseInt(val.replace(/\D/g, ""), 10);
  return Number.isFinite(n) ? n : Number.NaN;
}

export function RegisterPage({
  activeProfile,
  onDuplicateCheck,
}: RegisterPageProps) {
  const [checks, setChecks] = useState<CheckRecord[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [payees, setPayees] = useState<Payee[]>([]);
  const [categories, setCategories] = useState<string[]>([]);

  const [bankFilter, setBankFilter] = useState<number | "all">("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<CheckStatus | "all">("all");
  const [typeFilter, setTypeFilter] = useState<CheckType | "all">("all");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [search, setSearch] = useState("");

  const [sortKey, setSortKey] = useState<SortKey>("check_date");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [page, setPage] = useState(1);

  const [showCsvImport, setShowCsvImport] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [printingBatch, setPrintingBatch] = useState(false);
  const selectAllRef = useRef<HTMLInputElement>(null);

  const [voidTarget, setVoidTarget] = useState<CheckRecord | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [reprintEnabled, setReprintEnabled] = useState(false);
  const [reprintCheckNo, setReprintCheckNo] = useState("");
  const voidModalRef = useRef<HTMLDivElement>(null);
  const [detailCheck, setDetailCheck] = useState<CheckRecord | null>(null);
  const [detailPayroll, setDetailPayroll] = useState<PayrollCheckRenderItem | null>(null);
  const [detailCategoryDraft, setDetailCategoryDraft] = useState("");
  const [detailMemoDraft, setDetailMemoDraft] = useState("");
  const [savingDetailMeta, setSavingDetailMeta] = useState(false);

  const [pdfPreview, setPdfPreview] = useState<{
    title: string;
    fileName: string;
    bytes: Uint8Array;
  } | null>(null);
  const { toast } = useFeedback();
  const [error, setError] = useState<string | null>(null);

  useEscapeKey(voidTarget !== null, () => setVoidTarget(null));
  useEscapeKey(detailCheck !== null && voidTarget === null, () => setDetailCheck(null));
  useModalAutoFocus(voidTarget !== null, voidModalRef);

  async function openCheckDetail(check: CheckRecord) {
    setDetailCheck(check);
    setDetailCategoryDraft(check.category ?? "");
    setDetailMemoDraft(check.memo ?? "");
    setDetailPayroll(null);
    if (check.check_type === "payroll" && check.paycheck_id !== null) {
      try {
        const db = await getDb();
        const data = await getPayrollCheckRenderData(db, check.paycheck_id);
        setDetailPayroll(data);
      } catch {
        // Non-fatal: still show basic check details
      }
    }
  }

  async function handleSaveDetailMetadata() {
    if (!detailCheck) return;
    setSavingDetailMeta(true);
    try {
      const db = await getDb();
      await updateCheckMetadata(db, detailCheck.id, {
        category: detailCategoryDraft,
        memo: detailMemoDraft,
      });
      setDetailCheck({
        ...detailCheck,
        category: detailCategoryDraft.trim(),
        memo: detailMemoDraft.trim(),
      });
      await reload();
      toast.success(`Updated details for check #${detailCheck.check_number}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingDetailMeta(false);
    }
  }

  async function reload() {
    const db = await getDb();
    const [rows, banks, payeeRows, catRows] = await Promise.all([
      listChecks(db, {
        payerProfileId: activeProfile.id,
        bankAccountId: bankFilter,
        category: categoryFilter,
        status: statusFilter,
        checkType: typeFilter,
        startDate,
        endDate,
        search,
      }),
      listBankAccounts(db, activeProfile.id),
      listPayees(db, activeProfile.id),
      listExpenseCategories(db, activeProfile.id, false),
    ]);
    setChecks(rows);
    setBankAccounts(banks);
    setPayees(payeeRows);
    setCategories(catRows.map((c) => c.name));
  }

  useEffect(() => {
    setSelectedIds(new Set());
    setDetailCheck(null);
    setDetailPayroll(null);
    setBankFilter("all");
    setCategoryFilter("all");
    setPage(1);
  }, [activeProfile.id]);

  useEffect(() => {
    setPage(1);
  }, [bankFilter, categoryFilter, statusFilter, typeFilter, startDate, endDate, search]);

  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const validIds = new Set(checks.map((c) => c.id));
      const next = new Set<number>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
      }
      return next.size === prev.size ? prev : next;
    });
  }, [checks]);

  useEffect(() => {
    void reload();
  }, [activeProfile.id, bankFilter, categoryFilter, statusFilter, typeFilter, startDate, endDate, search]);

  const sortedChecks = useMemo(() => {
    const copy = [...checks];
    copy.sort((a, b) => {
      let cmp = 0;
      if (sortKey === "check_number") {
        const na = parseCheckNumForSort(a.check_number);
        const nb = parseCheckNumForSort(b.check_number);
        if (!Number.isNaN(na) && !Number.isNaN(nb)) {
          cmp = na - nb;
        } else {
          cmp = a.check_number.localeCompare(b.check_number);
        }
      } else if (sortKey === "check_date") {
        cmp = a.check_date.localeCompare(b.check_date);
      } else if (sortKey === "payee_name") {
        cmp = a.payee_name.localeCompare(b.payee_name, undefined, {
          sensitivity: "base",
        });
      } else {
        cmp = a.amount_cents - b.amount_cents;
      }
      if (cmp === 0) {
        cmp = a.id - b.id;
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
    return copy;
  }, [checks, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sortedChecks.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStartIdx = (safePage - 1) * PAGE_SIZE;
  const visibleChecks = sortedChecks.slice(pageStartIdx, pageStartIdx + PAGE_SIZE);

  const selectableVisible = visibleChecks.filter((c) => c.status !== "voided");
  const allVisibleSelected =
    selectableVisible.length > 0 &&
    selectableVisible.every((c) => selectedIds.has(c.id));
  const someVisibleSelected = selectableVisible.some((c) => selectedIds.has(c.id));

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someVisibleSelected && !allVisibleSelected;
    }
  }, [someVisibleSelected, allVisibleSelected]);

  function handleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "payee_name" ? "asc" : "desc");
    }
    setPage(1);
  }

  function sortArrow(key: SortKey): string {
    if (sortKey !== key) return "↕";
    return sortDir === "asc" ? "▲" : "▼";
  }

  function toggleSelectAll() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const c of selectableVisible) next.delete(c.id);
      } else {
        for (const c of selectableVisible) next.add(c.id);
      }
      return next;
    });
  }

  function toggleSelectOne(id: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function getPayeeAddress(payeeId: number | null): string[] | undefined {
    if (payeeId === null) return undefined;
    const found = payees.find((p) => p.id === payeeId);
    if (!found) return undefined;
    const lines = formatPayeeAddressLines(found);
    return lines.length > 0 ? lines : undefined;
  }

  function buildPayerInfo() {
    const cityStateZip = [
      activeProfile.city,
      [activeProfile.state, activeProfile.zip].filter(Boolean).join(" "),
    ]
      .filter(Boolean)
      .join(", ");
    return {
      type: activeProfile.type,
      name: activeProfile.name,
      ein: activeProfile.ein || "",
      addressLine1: activeProfile.address_line1,
      addressLine2: activeProfile.address_line2,
      cityStateZip,
      phone: activeProfile.phone,
      voidAfterDays: activeProfile.void_after_days,
    };
  }

  async function renderChecksListPdf(selected: CheckRecord[]): Promise<Uint8Array> {
    const db = await getDb();
    const needsMicr = selected.some((c) => c.print_mode === "blank");
    const [micrFontBytes, sig, logo] = await Promise.all([
      needsMicr ? loadMicrFontBytes() : Promise.resolve(undefined),
      loadSignatureImage(activeProfile.signature_path),
      loadSignatureImage(activeProfile.logo_path),
    ]);
    const payer = buildPayerInfo();

    // Build ordered PDF segments: payroll checks keep full payroll stubs;
    // consecutive regular checks sharing (bank, layout, printMode) batch together.
    type Segment =
      | { kind: "payroll"; check: CheckRecord }
      | { kind: "regular"; checks: CheckRecord[] };

    const segments: Segment[] = [];
    for (const c of selected) {
      if (c.check_type === "payroll" && c.paycheck_id !== null) {
        segments.push({ kind: "payroll", check: c });
        continue;
      }
      const last = segments[segments.length - 1];
      if (
        last?.kind === "regular" &&
        last.checks[0].bank_account_id === c.bank_account_id &&
        last.checks[0].layout_key === c.layout_key &&
        last.checks[0].print_mode === c.print_mode &&
        (last.checks[0].render_snapshot_json ?? null) === (c.render_snapshot_json ?? null)
      ) {
        last.checks.push(c);
      } else {
        segments.push({ kind: "regular", checks: [c] });
      }
    }

    const renderSegment = async (seg: Segment): Promise<Uint8Array> => {
      if (seg.kind === "payroll") {
        const c = seg.check;
        const snap = parseCheckRenderSnapshot(c.render_snapshot_json);
        const liveBank =
          bankAccounts.find((b) => b.id === c.bank_account_id) ?? bankAccounts[0];
        const segPayer = snap ? { ...snap.payer, type: "company" as const } : { ...payer, type: "company" as const };
        const segBank = snap
          ? snap.bank
          : liveBank
            ? {
                bankName: liveBank.bank_name,
                bankAddress: liveBank.bank_address,
                routingNumber: liveBank.routing_number,
                fractionalNumber: liveBank.fractional_number,
                accountNumber: liveBank.account_number,
              }
            : null;
        if (!segBank) throw new Error("No bank account found for selected check.");
        const item = await getPayrollCheckRenderData(db, c.paycheck_id!);
        if (item) {
          return renderPayrollChecksPdf({
            layoutKey: c.layout_key,
            printMode: c.print_mode,
            offsetXPt: activeProfile.offset_x_pt,
            offsetYPt: activeProfile.offset_y_pt,
            payer: segPayer,
            bank: segBank,
            items: [
              {
                ...item,
                checkNumber: c.check_number,
                memo: c.memo,
                isVoided: c.status === "voided",
              },
            ],
            micrFontBytes: c.print_mode === "blank" ? micrFontBytes : undefined,
            signatureImageBytes: sig?.bytes,
            signatureImageMime: sig?.mime,
            logoImageBytes: logo?.bytes,
            logoImageMime: logo?.mime,
          });
        }
        // Fallback if linked paycheck record is missing
        return renderChecksPdf({
          layoutKey: c.layout_key,
          printMode: c.print_mode,
          offsetXPt: activeProfile.offset_x_pt,
          offsetYPt: activeProfile.offset_y_pt,
          payer: snap ? snap.payer : payer,
          bank: segBank,
          checks: [
            {
              checkNumber: c.check_number,
              checkDate: c.check_date,
              payeeName: c.payee_name,
              amountCents: c.amount_cents,
              memo: c.memo,
              isVoided: c.status === "voided",
            },
          ],
          micrFontBytes: c.print_mode === "blank" ? micrFontBytes : undefined,
          signatureImageBytes: sig?.bytes,
          signatureImageMime: sig?.mime,
          logoImageBytes: logo?.bytes,
          logoImageMime: logo?.mime,
        });
      }

      const first = seg.checks[0];
      const firstSnap = parseCheckRenderSnapshot(first.render_snapshot_json);
      const liveBank =
        bankAccounts.find((b) => b.id === first.bank_account_id) ?? bankAccounts[0];
      const segPayer = firstSnap ? firstSnap.payer : payer;
      const segBank = firstSnap
        ? firstSnap.bank
        : liveBank
          ? {
              bankName: liveBank.bank_name,
              bankAddress: liveBank.bank_address,
              routingNumber: liveBank.routing_number,
              fractionalNumber: liveBank.fractional_number,
              accountNumber: liveBank.account_number,
            }
          : null;
      if (!segBank) throw new Error("No bank account found for selected check(s).");
      return renderChecksPdf({
        layoutKey: first.layout_key,
        printMode: first.print_mode,
        offsetXPt: activeProfile.offset_x_pt,
        offsetYPt: activeProfile.offset_y_pt,
        payer: segPayer,
        bank: segBank,
        checks: seg.checks.map((c) => {
          const snap = parseCheckRenderSnapshot(c.render_snapshot_json);
          return {
            checkNumber: c.check_number,
            checkDate: c.check_date,
            payeeName: c.payee_name,
            payeeAddressLines: snap?.payeeAddressLines ?? getPayeeAddress(c.payee_id),
            amountCents: c.amount_cents,
            memo: c.memo,
            isVoided: c.status === "voided",
          };
        }),
        micrFontBytes: first.print_mode === "blank" ? micrFontBytes : undefined,
        signatureImageBytes: sig?.bytes,
        signatureImageMime: sig?.mime,
        logoImageBytes: logo?.bytes,
        logoImageMime: logo?.mime,
      });
    };

    if (segments.length === 1) {
      return renderSegment(segments[0]);
    }

    const merged = await PDFDocument.create();
    for (const seg of segments) {
      const partBytes = await renderSegment(seg);
      const partDoc = await PDFDocument.load(partBytes);
      const copied = await merged.copyPages(partDoc, partDoc.getPageIndices());
      for (const p of copied) merged.addPage(p);
    }
    return merged.save();
  }

  async function handleBatchPrint() {
    setError(null);
    const selected = checks
      .filter((c) => selectedIds.has(c.id))
      .sort((a, b) => {
        const na = parseCheckNumForSort(a.check_number);
        const nb = parseCheckNumForSort(b.check_number);
        if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) {
          return na - nb;
        }
        return a.id - b.id;
      });
    if (selected.length === 0) return;

    setPrintingBatch(true);
    try {
      const pdfBytes = await renderChecksListPdf(selected);
      const firstNo = selected[0].check_number;
      const lastNo = selected[selected.length - 1].check_number;
      setPdfPreview({
        title: `Batch Checks (${selected.length})`,
        fileName:
          selected.length === 1
            ? `check-${firstNo}.pdf`
            : `checks-batch-${firstNo}-to-${lastNo}.pdf`,
        bytes: pdfBytes,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPrintingBatch(false);
    }
  }

  async function handleReprintPdf(check: CheckRecord) {
    setError(null);
    try {
      const bytes = await renderChecksListPdf([check]);
      setPdfPreview({
        title:
          check.check_type === "payroll"
            ? `Payroll Check #${check.check_number}`
            : `Check #${check.check_number}`,
        fileName: `check-${check.check_number}.pdf`,
        bytes,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleToggleCleared(check: CheckRecord) {
    try {
      const db = await getDb();
      await setCheckCleared(db, check.id, check.status !== "cleared");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleBatchMarkCleared() {
    const clearableIds = checks
      .filter((c) => selectedIds.has(c.id) && c.status === "printed")
      .map((c) => c.id);
    if (clearableIds.length === 0) return;
    setError(null);
    try {
      const db = await getDb();
      const updated = await setChecksClearedBatch(db, clearableIds, true);
      toast.success(`Marked ${updated} check(s) as cleared.`);
      setSelectedIds(new Set());
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  function openVoidModal(check: CheckRecord) {
    const bank = bankAccounts.find((b) => b.id === check.bank_account_id) ?? bankAccounts[0];
    setVoidTarget(check);
    setVoidReason("");
    setReprintEnabled(false);
    setReprintCheckNo(String(bank?.next_check_number ?? ""));
  }

  async function handleConfirmVoid() {
    if (!voidTarget) return;
    setError(null);
    try {
      const db = await getDb();
      const res = await voidCheck(db, {
        checkId: voidTarget.id,
        reason: voidReason,
        reprintWithCheckNumber: reprintEnabled ? reprintCheckNo : undefined,
      });
      toast.success(
        reprintEnabled && res.reprintedCheckId
          ? `Voided check #${voidTarget.check_number} and reprinted as #${reprintCheckNo}.`
          : `Voided check #${voidTarget.check_number}.${
              voidTarget.check_type === "payroll" ? " YTD totals rolled back automatically." : ""
            }`
      );
      setVoidTarget(null);
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleImported(summary: ImportChecksSummary) {
    setShowCsvImport(false);
    toast.success(
      `Imported ${summary.importedCount} check(s), skipped ${summary.skippedDuplicateCount} duplicate(s), added ${summary.addedPayeesCount} payee(s).${
        summary.updatedNextCheckNumber
          ? ` Next check # updated to ${summary.updatedNextCheckNumber}.`
          : ""
      }`
    );
    await reload();
  }

  const totalNonVoidedCents = checks
    .filter((c) => c.status !== "voided")
    .reduce((sum, c) => sum + c.amount_cents, 0);
  const totalClearedCents = checks
    .filter((c) => c.status === "cleared")
    .reduce((sum, c) => sum + c.amount_cents, 0);
  const totalOutstandingCents = checks
    .filter((c) => c.status === "printed")
    .reduce((sum, c) => sum + c.amount_cents, 0);

  return (
    <div className="page-stack">
      <div className="card">
        <div className="card-header-row">
          <div>
            <h1>Check Register</h1>
            <p className="muted">
              {checks.length} check(s) shown · Active total:{" "}
              <strong className="mono-num">{formatCurrency(totalNonVoidedCents)}</strong>
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setShowCsvImport(true)}
            disabled={bankAccounts.length === 0}
          >
            Import CSV
          </button>
        </div>

        {error && <div className="banner banner-error">{error}</div>}

        <div className="totals-strip" style={{ marginBottom: 12 }}>
          <span>
            Active Total: <strong className="mono-num">{formatCurrency(totalNonVoidedCents)}</strong>
          </span>
          <span>
            Cleared: <strong className="mono-num text-ok">{formatCurrency(totalClearedCents)}</strong>
          </span>
          <span>
            Outstanding (Printed): <strong className="mono-num">{formatCurrency(totalOutstandingCents)}</strong>
          </span>
        </div>

        <div className="filter-bar">
          <input
            type="search"
            className="search-input"
            placeholder="Search #, payee, memo..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {bankAccounts.length > 1 && (
            <select
              aria-label="Filter by bank account"
              value={bankFilter === "all" ? "all" : String(bankFilter)}
              onChange={(e) =>
                setBankFilter(
                  e.target.value === "all" ? "all" : Number(e.target.value)
                )
              }
            >
              <option value="all">All Banks</option>
              {bankAccounts.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.bank_name} ({maskAccountNumber(b.account_number)})
                </option>
              ))}
            </select>
          )}
          <select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="all">All Categories</option>
            <option value="__uncategorized__">Uncategorized</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as CheckStatus | "all")}
          >
            <option value="all">All Statuses</option>
            <option value="printed">Printed</option>
            <option value="cleared">Cleared</option>
            <option value="voided">Voided</option>
          </select>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as CheckType | "all")}
          >
            <option value="all">All Types</option>
            <option value="regular">Regular</option>
            <option value="payroll">Payroll</option>
          </select>
          <label className="inline-label">
            From:{" "}
            <DatePickerInput
              value={startDate}
              onChange={setStartDate}
              placeholder="Start date"
              ariaLabel="Filter start date"
            />
          </label>
          <label className="inline-label">
            To:{" "}
            <DatePickerInput
              value={endDate}
              onChange={setEndDate}
              placeholder="End date"
              ariaLabel="Filter end date"
              align="right"
            />
          </label>
          {(startDate || endDate) && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                setStartDate("");
                setEndDate("");
              }}
            >
              Clear Dates
            </button>
          )}
        </div>

        {selectedIds.size > 0 && (() => {
          const clearableCount = checks.filter(
            (c) => selectedIds.has(c.id) && c.status === "printed"
          ).length;
          return (
            <div className="batch-bar">
              <span>
                <strong>{selectedIds.size}</strong> check(s) selected
              </span>
              <div className="button-group">
                {clearableCount > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void handleBatchMarkCleared()}
                  >
                    Mark Cleared ({clearableCount})
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={printingBatch}
                  onClick={() => void handleBatchPrint()}
                >
                  {printingBatch
                    ? "Preparing..."
                    : `Print Selected (${selectedIds.size})`}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => setSelectedIds(new Set())}
                >
                  Clear
                </button>
              </div>
            </div>
          );
        })()}

        {sortedChecks.length === 0 ? (
          <p className="muted">No checks match the current filters.</p>
        ) : (
          <>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ width: 34 }}>
                      <input
                        ref={selectAllRef}
                        type="checkbox"
                        aria-label="Select all visible checks"
                        checked={allVisibleSelected}
                        disabled={selectableVisible.length === 0}
                        onChange={toggleSelectAll}
                      />
                    </th>
                    <th>
                      <button
                        type="button"
                        className={`sortable-th ${sortKey === "check_number" ? "active" : ""}`}
                        onClick={() => handleSort("check_number")}
                      >
                        Check #{" "}
                        <span className="sort-indicator">{sortArrow("check_number")}</span>
                      </button>
                    </th>
                    <th>
                      <button
                        type="button"
                        className={`sortable-th ${sortKey === "check_date" ? "active" : ""}`}
                        onClick={() => handleSort("check_date")}
                      >
                        Date{" "}
                        <span className="sort-indicator">{sortArrow("check_date")}</span>
                      </button>
                    </th>
                    <th>
                      <button
                        type="button"
                        className={`sortable-th ${sortKey === "payee_name" ? "active" : ""}`}
                        onClick={() => handleSort("payee_name")}
                      >
                        Payee{" "}
                        <span className="sort-indicator">{sortArrow("payee_name")}</span>
                      </button>
                    </th>
                    <th>Type</th>
                    <th className="num-col">
                      <button
                        type="button"
                        className={`sortable-th align-right ${
                          sortKey === "amount_cents" ? "active" : ""
                        }`}
                        onClick={() => handleSort("amount_cents")}
                      >
                        Amount{" "}
                        <span className="sort-indicator">{sortArrow("amount_cents")}</span>
                      </button>
                    </th>
                    <th>Status</th>
                    <th>Memo</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleChecks.map((c) => {
                    const isSelected = selectedIds.has(c.id);
                    const rowClass =
                      c.status === "voided"
                        ? "row-voided"
                        : isSelected
                        ? "row-selected"
                        : "";
                    const menuItems: RowActionItem[] = [
                      {
                        label: "View Details",
                        onClick: () => void openCheckDetail(c),
                      },
                    ];
                    if (c.check_type === "regular" && onDuplicateCheck) {
                      menuItems.push({
                        label: "Duplicate Check",
                        onClick: () =>
                          onDuplicateCheck({
                            bankAccountId: c.bank_account_id,
                            payeeId: c.payee_id,
                            payeeName: c.payee_name,
                            amountCents: c.amount_cents,
                            memo: c.memo,
                            category: c.category,
                            layoutKey: c.layout_key,
                            printMode: c.print_mode,
                          }),
                      });
                    }
                    if (c.status !== "voided") {
                      menuItems.push({
                        label: c.status === "cleared" ? "Unclear" : "Mark Cleared",
                        onClick: () => void handleToggleCleared(c),
                      });
                      menuItems.push({
                        label: "Void Check",
                        danger: true,
                        dividerBefore: true,
                        onClick: () => openVoidModal(c),
                      });
                    }
                    return (
                      <tr
                        key={c.id}
                        className={`row-clickable ${rowClass}`}
                        onClick={() => void openCheckDetail(c)}
                      >
                        <td onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label={`Select check #${c.check_number}`}
                            checked={isSelected}
                            onChange={() => toggleSelectOne(c.id)}
                          />
                        </td>
                        <td className="mono-num">
                          <strong>{c.check_number}</strong>
                        </td>
                        <td className="mono-num">{c.check_date}</td>
                        <td>{c.payee_name}</td>
                        <td>
                          <span
                            className={`pill pill-${
                              c.check_type === "payroll" ? "company" : "personal"
                            }`}
                          >
                            {c.check_type}
                          </span>
                        </td>
                        <td className="num-col">{formatCurrency(c.amount_cents)}</td>
                        <td>
                          <span className={`status-pill status-${c.status}`}>
                            {c.status}
                          </span>
                        </td>
                        <td>{c.memo || "—"}</td>
                        <td className="row-actions-cell" onClick={(e) => e.stopPropagation()}>
                          <div className="row-actions-inline">
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => void handleReprintPdf(c)}
                            >
                              PDF
                            </button>
                            <RowActionMenu
                              items={menuItems}
                              ariaLabel={`Actions for check #${c.check_number}`}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {sortedChecks.length > PAGE_SIZE && (
              <div className="pagination-bar">
                <span>
                  Showing <strong>{pageStartIdx + 1}</strong>–
                  <strong>{Math.min(pageStartIdx + PAGE_SIZE, sortedChecks.length)}</strong>{" "}
                  of <strong>{sortedChecks.length}</strong> checks
                </span>
                <div className="button-group">
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </button>
                  <span style={{ alignSelf: "center", fontSize: 12 }}>
                    Page {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {voidTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Void Check">
          <div ref={voidModalRef} className="modal-panel modal-compact">
            <h2>Void Check #{voidTarget.check_number}</h2>
            <p className="muted">
              Payee: <strong>{voidTarget.payee_name}</strong> · Amount:{" "}
              <strong>{formatCurrency(voidTarget.amount_cents)}</strong>
            </p>
            {voidTarget.check_type === "payroll" && (
              <div className="banner banner-warn">
                Voiding this payroll check will automatically roll back the
                employee&apos;s YTD totals and quarterly tax summary.
              </div>
            )}
            <label className="field">
              <span>Void Reason</span>
              <input
                type="text"
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="e.g. Printer jam, lost check"
              />
            </label>
            <label className="checkbox-row" style={{ marginTop: 10 }}>
              <input
                type="checkbox"
                checked={reprintEnabled}
                onChange={(e) => setReprintEnabled(e.target.checked)}
              />
              <span>Reprint with a new check number</span>
            </label>
            {reprintEnabled && (
              <label className="field" style={{ marginTop: 8 }}>
                <span>New Check #</span>
                <input
                  type="text"
                  value={reprintCheckNo}
                  onChange={(e) => setReprintCheckNo(e.target.value)}
                />
              </label>
            )}
            <div className="form-actions">
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => void handleConfirmVoid()}
              >
                Confirm Void
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setVoidTarget(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {detailCheck && (() => {
        const bank =
          bankAccounts.find((b) => b.id === detailCheck.bank_account_id) ?? null;
        const reprintedFrom =
          detailCheck.reprinted_from_check_id !== null
            ? checks.find((x) => x.id === detailCheck.reprinted_from_check_id) ?? null
            : null;
        return (
          <div
            className="drawer-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={`Check #${detailCheck.check_number} Details`}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setDetailCheck(null);
            }}
          >
            <div className="drawer-panel">
              <div className="modal-header">
                <div>
                  <h2>Check #{detailCheck.check_number}</h2>
                  <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                    <span className={`status-pill status-${detailCheck.status}`}>
                      {detailCheck.status}
                    </span>
                    <span
                      className={`pill pill-${
                        detailCheck.check_type === "payroll" ? "company" : "personal"
                      }`}
                    >
                      {detailCheck.check_type}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  className="modal-close-btn"
                  aria-label="Close"
                  onClick={() => setDetailCheck(null)}
                >
                  ×
                </button>
              </div>

              <div className="modal-body-scroll">
                <div className="drawer-hero">
                  <div className="drawer-hero-amount mono-num">
                    {formatCurrency(detailCheck.amount_cents)}
                  </div>
                  {detailCheck.amount_words && (
                    <div className="drawer-hero-words">
                      {detailCheck.amount_words} ***
                    </div>
                  )}
                </div>

                {detailCheck.status === "voided" && (
                  <div className="banner banner-warn">
                    <strong>Voided</strong>
                    {detailCheck.voided_at ? ` · ${detailCheck.voided_at}` : ""}
                    <br />
                    Reason: {detailCheck.void_reason || "—"}
                  </div>
                )}

                <div className="detail-grid">
                  <div className="detail-item">
                    <span className="detail-label">Check Date</span>
                    <span className="detail-value mono-num">{detailCheck.check_date}</span>
                  </div>
                  <div className="detail-item">
                    <span className="detail-label">Print Mode</span>
                    <span className="detail-value">{detailCheck.print_mode}</span>
                  </div>
                  <div className="detail-item full">
                    <span className="detail-label">Payee</span>
                    <span className="detail-value">
                      <strong>{detailCheck.payee_name}</strong>
                    </span>
                  </div>
                  <div className="detail-item full">
                    <label className="field" style={{ margin: 0 }}>
                      <span className="detail-label">Category</span>
                      <select
                        value={detailCategoryDraft}
                        onChange={(e) => setDetailCategoryDraft(e.target.value)}
                      >
                        <option value="">Uncategorized</option>
                        {categories.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                        {detailCategoryDraft &&
                          !categories.includes(detailCategoryDraft) && (
                            <option value={detailCategoryDraft}>
                              {detailCategoryDraft} (Archived)
                            </option>
                          )}
                      </select>
                    </label>
                  </div>
                  <div className="detail-item full">
                    <label className="field" style={{ margin: 0 }}>
                      <span className="detail-label">Memo</span>
                      <div className="input-with-btn">
                        <input
                          type="text"
                          value={detailMemoDraft}
                          onChange={(e) => setDetailMemoDraft(e.target.value)}
                          placeholder="Add memo or reference"
                        />
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={
                            savingDetailMeta ||
                            (detailCategoryDraft.trim() === (detailCheck.category ?? "").trim() &&
                              detailMemoDraft.trim() === (detailCheck.memo ?? "").trim())
                          }
                          onClick={() => void handleSaveDetailMetadata()}
                        >
                          {savingDetailMeta ? "Saving..." : "Save"}
                        </button>
                      </div>
                    </label>
                  </div>
                  <div className="detail-item full">
                    <span className="detail-label">Bank Account</span>
                    <span className="detail-value">
                      {bank
                        ? `${bank.bank_name} (${maskAccountNumber(bank.account_number)}) · Routing ${bank.routing_number}`
                        : "—"}
                    </span>
                  </div>
                  <div className="detail-item">
                    <span className="detail-label">Layout</span>
                    <span className="detail-value">{detailCheck.layout_key}</span>
                  </div>
                  <div className="detail-item">
                    <span className="detail-label">Created</span>
                    <span className="detail-value mono-num">
                      {detailCheck.created_at.slice(0, 16)}
                    </span>
                  </div>
                  {detailCheck.reprinted_from_check_id !== null && (
                    <div className="detail-item full">
                      <span className="detail-label">Reprinted From</span>
                      <span className="detail-value mono-num">
                        {reprintedFrom
                          ? `Check #${reprintedFrom.check_number}`
                          : `Record #${detailCheck.reprinted_from_check_id}`}
                      </span>
                    </div>
                  )}
                </div>

                {detailPayroll && (
                  <div className="subcard" style={{ marginTop: 14 }}>
                    <h3 style={{ marginBottom: 6 }}>Payroll Breakdown</h3>
                    <p className="muted small" style={{ marginBottom: 8 }}>
                      Period: {detailPayroll.periodStart} – {detailPayroll.periodEnd}
                    </p>
                    <ul className="drawer-payroll-list">
                      {detailPayroll.computed.earnings.map((e, i) => (
                        <li key={`e-${i}`}>
                          <span>{e.label}</span>
                          <span className="mono-num">{formatCurrency(e.amountCents)}</span>
                        </li>
                      ))}
                      <li style={{ borderTop: "1px solid #e5e7eb", paddingTop: 4, fontWeight: 600 }}>
                        <span>Gross Pay</span>
                        <span className="mono-num">
                          {formatCurrency(detailPayroll.computed.grossCents)}
                        </span>
                      </li>
                      {detailPayroll.computed.deductions.map((d, i) => (
                        <li key={`d-${i}`} className="muted">
                          <span>− {d.label}</span>
                          <span className="mono-num">
                            {formatCurrency(d.amountCents)}
                          </span>
                        </li>
                      ))}
                      <li style={{ borderTop: "1px solid #d1d5db", paddingTop: 4, fontWeight: 700 }}>
                        <span>Net Pay</span>
                        <span className="mono-num">
                          {formatCurrency(detailPayroll.computed.netCents)}
                        </span>
                      </li>
                    </ul>
                  </div>
                )}
              </div>

              <div className="form-actions modal-footer-actions">
                <button
                  type="button"
                  className="btn"
                  onClick={() => void handleReprintPdf(detailCheck)}
                >
                  PDF
                </button>
                {detailCheck.check_type === "regular" && onDuplicateCheck && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      const target = detailCheck;
                      setDetailCheck(null);
                      onDuplicateCheck({
                        bankAccountId: target.bank_account_id,
                        payeeId: target.payee_id,
                        payeeName: target.payee_name,
                        amountCents: target.amount_cents,
                        memo: target.memo,
                        category: target.category,
                        layoutKey: target.layout_key,
                        printMode: target.print_mode,
                      });
                    }}
                  >
                    Duplicate
                  </button>
                )}
                {detailCheck.status !== "voided" && (
                  <>
                    <button
                      type="button"
                      className="btn"
                      onClick={async () => {
                        const target = detailCheck;
                        await handleToggleCleared(target);
                        setDetailCheck({
                          ...target,
                          status: target.status === "cleared" ? "printed" : "cleared",
                        });
                      }}
                    >
                      {detailCheck.status === "cleared" ? "Unclear" : "Mark Cleared"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger"
                      onClick={() => {
                        const target = detailCheck;
                        setDetailCheck(null);
                        openVoidModal(target);
                      }}
                    >
                      Void
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {showCsvImport && (
        <CsvImportModal
          activeProfile={activeProfile}
          bankAccounts={bankAccounts}
          onImported={handleImported}
          onClose={() => setShowCsvImport(false)}
        />
      )}

      {pdfPreview && (
        <PdfPreviewModal
          title={pdfPreview.title}
          fileName={pdfPreview.fileName}
          pdfBytes={pdfPreview.bytes}
          onClose={() => setPdfPreview(null)}
        />
      )}
    </div>
  );
}
