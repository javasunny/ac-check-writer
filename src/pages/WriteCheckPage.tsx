import { useEffect, useRef, useState } from "react";
import { DatePickerInput } from "../components/DatePickerInput";
import { useFeedback } from "../components/FeedbackProvider";
import { PayeeCombobox } from "../components/PayeeCombobox";
import { PdfPreviewModal } from "../components/PdfPreviewModal";
import { listExpenseCategories } from "../db/categories";
import {
  createRegularCheck,
  hasDuplicateCheckNumber,
  listRecentChecks,
} from "../db/checks";
import { getDb } from "../db/client";
import { createPayee, listPayees } from "../db/payees";
import { listBankAccounts } from "../db/profiles";
import { buildCheckRenderSnapshot } from "../db/snapshots";
import type {
  BankAccount,
  CheckRecord,
  LayoutKey,
  Payee,
  PayerProfile,
  PrintMode,
} from "../db/types";
import {
  formatPayeeAddressLines,
  loadMicrFontBytes,
  renderChecksPdf,
  type CheckRenderItem,
} from "../pdf/checkRenderer";
import { getLayoutsForProfileType } from "../pdf/layouts";
import { formatMicrLine, formatMicrPreview } from "../pdf/micr";
import {
  amountToWords,
  formatCurrency,
  parseDollarsToCents,
} from "../utils/amountToWords";
import {
  formatCurrencyInput,
  formatUsPhone,
} from "../utils/formatters";
import {
  loadImagePreviewUrl,
  loadSignatureImage,
} from "../utils/signatureFile";

export interface DuplicateCheckDraft {
  bankAccountId: number;
  payeeId: number | null;
  payeeName: string;
  amountCents: number;
  memo: string;
  category?: string;
  layoutKey: LayoutKey;
  printMode: PrintMode;
}

interface WriteCheckPageProps {
  activeProfile: PayerProfile;
  initialDraft?: DuplicateCheckDraft | null;
  onDraftConsumed?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

interface QueuedCheck extends CheckRenderItem {
  payeeId: number | null;
  saveToPayees: boolean;
}

function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function WriteCheckPage({
  activeProfile,
  initialDraft = null,
  onDraftConsumed,
  onDirtyChange,
}: WriteCheckPageProps) {
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [selectedBankId, setSelectedBankId] = useState<number | null>(null);
  const [payees, setPayees] = useState<Payee[]>([]);
  const [recentChecks, setRecentChecks] = useState<CheckRecord[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [logoPreviewUrl, setLogoPreviewUrl] = useState<string | null>(null);
  const [signaturePreviewUrl, setSignaturePreviewUrl] = useState<string | null>(null);

  const [checkNumber, setCheckNumber] = useState("");
  const [duplicateWarning, setDuplicateWarning] = useState(false);
  const [checkDate, setCheckDate] = useState(todayIso());
  const [payeeId, setPayeeId] = useState<number | null>(null);
  const [payeeName, setPayeeName] = useState("");
  const [saveToPayees, setSaveToPayees] = useState(false);
  const [printPayeeAddress, setPrintPayeeAddress] = useState(true);
  const [amountInput, setAmountInput] = useState("");
  const [memo, setMemo] = useState("");
  const [category, setCategory] = useState("");
  const [printMode, setPrintMode] = useState<PrintMode>("blank");
  const [layoutKey, setLayoutKey] = useState<LayoutKey>(activeProfile.default_layout);
  const [queue, setQueue] = useState<QueuedCheck[]>([]);
  const memoInputRef = useRef<HTMLInputElement>(null);

  const [previewPdf, setPreviewPdf] = useState<{
    title: string;
    fileName: string;
    bytes: Uint8Array;
  } | null>(null);
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedBank =
    bankAccounts.find((b) => b.id === selectedBankId) ?? bankAccounts[0] ?? null;
  const selectedPayee =
    payeeId !== null ? payees.find((p) => p.id === payeeId) ?? null : null;
  const payeeAddressLines = selectedPayee
    ? formatPayeeAddressLines(selectedPayee)
    : [];
  const activeAddressLines = printPayeeAddress ? payeeAddressLines : [];

  const availableLayouts = getLayoutsForProfileType(activeProfile.type);
  const parsedCents = parseDollarsToCents(amountInput);
  const wordsPreview = parsedCents !== null ? amountToWords(parsedCents) : "";

  const payerCityStateZip = [
    activeProfile.city,
    [activeProfile.state, activeProfile.zip].filter(Boolean).join(" "),
  ]
    .filter(Boolean)
    .join(", ");
  const formattedPayerPhone = formatUsPhone(activeProfile.phone) || activeProfile.phone;

  async function reloadData(preferredBankId?: number) {
    const db = await getDb();
    const [accounts, payeeRows, recent, catRows] = await Promise.all([
      listBankAccounts(db, activeProfile.id),
      listPayees(db, activeProfile.id),
      listRecentChecks(db, activeProfile.id, 8),
      listExpenseCategories(db, activeProfile.id, false),
    ]);
    setBankAccounts(accounts);
    setPayees(payeeRows);
    setRecentChecks(recent);
    setCategories(catRows.map((c) => c.name));

    const targetId = preferredBankId ?? selectedBankId;
    const bank = accounts.find((b) => b.id === targetId) ?? accounts[0] ?? null;
    setSelectedBankId(bank?.id ?? null);
    if (bank) {
      setCheckNumber(String(bank.next_check_number));
    }
  }

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      loadImagePreviewUrl(activeProfile.logo_path),
      loadImagePreviewUrl(activeProfile.signature_path),
    ])
      .then(([logoUrl, sigUrl]) => {
        if (!cancelled) {
          setLogoPreviewUrl(logoUrl);
          setSignaturePreviewUrl(sigUrl);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLogoPreviewUrl(null);
          setSignaturePreviewUrl(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeProfile.logo_path, activeProfile.signature_path]);

  useEffect(() => {
    setLayoutKey(activeProfile.default_layout);
    setQueue([]);
    setError(null);
    void reloadData(initialDraft?.bankAccountId);
  }, [activeProfile.id]);

  useEffect(() => {
    if (!initialDraft) return;
    setSelectedBankId(initialDraft.bankAccountId);
    setPayeeId(initialDraft.payeeId);
    setPayeeName(initialDraft.payeeName);
    setAmountInput(formatCurrency(initialDraft.amountCents).replace(/^\$/, ""));
    setMemo(initialDraft.memo);
    setCategory(initialDraft.category ?? "");
    setLayoutKey(
      availableLayouts.some((l) => l.key === initialDraft.layoutKey)
        ? initialDraft.layoutKey
        : activeProfile.default_layout
    );
    setPrintMode(initialDraft.printMode);
    setCheckDate(todayIso());
    setSaveToPayees(false);
    toast.info("Duplicated check details — verify check # and date before printing.");
    setError(null);
    onDraftConsumed?.();
  }, [initialDraft]);

  useEffect(() => {
    let cancelled = false;
    async function checkDup() {
      if (!selectedBank || !checkNumber.trim()) {
        if (!cancelled) setDuplicateWarning(false);
        return;
      }
      const db = await getDb();
      const dup = await hasDuplicateCheckNumber(db, selectedBank.id, checkNumber);
      if (!cancelled) setDuplicateWarning(dup);
    }
    void checkDup();
    return () => {
      cancelled = true;
    };
  }, [selectedBank?.id, checkNumber]);

  const isDirty =
    payeeName.trim().length > 0 ||
    amountInput.trim().length > 0 ||
    memo.trim().length > 0 ||
    queue.length > 0;

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    return () => {
      onDirtyChange?.(false);
    };
  }, [onDirtyChange]);

  function handleSelectPayee(found: Payee) {
    setPayeeId(found.id);
    setPayeeName(found.name);
    if (!memo && found.default_memo) {
      setMemo(found.default_memo);
    }
    if (!category && found.default_category) {
      setCategory(found.default_category);
    }
    setSaveToPayees(false);
  }

  function handleDuplicateRecent(c: CheckRecord) {
    setSelectedBankId(c.bank_account_id);
    setPayeeId(c.payee_id);
    setPayeeName(c.payee_name);
    setAmountInput(formatCurrency(c.amount_cents).replace(/^\$/, ""));
    setMemo(c.memo);
    setCategory(c.category ?? "");
    setLayoutKey(
      availableLayouts.some((l) => l.key === c.layout_key)
        ? c.layout_key
        : activeProfile.default_layout
    );
    setPrintMode(c.print_mode);
    setCheckDate(todayIso());
    setSaveToPayees(false);
    const bank = bankAccounts.find((b) => b.id === c.bank_account_id);
    if (bank) {
      setCheckNumber(String(bank.next_check_number));
    }
    toast.info("Duplicated check details — verify check # and date before printing.");
    setError(null);
  }

  function validateCurrentForm(): QueuedCheck | null {
    setError(null);
    if (!selectedBank) {
      setError("Please add a bank account in Settings first.");
      return null;
    }
    if (!checkNumber.trim()) {
      setError("Check number is required.");
      return null;
    }
    if (!checkDate.trim()) {
      setError("Check date is required.");
      return null;
    }
    if (!payeeName.trim()) {
      setError("Payee name is required.");
      return null;
    }
    if (parsedCents === null || parsedCents <= 0) {
      setError("Enter a valid positive amount (up to 2 decimal places).");
      return null;
    }
    return {
      checkNumber: checkNumber.trim(),
      checkDate: checkDate.trim(),
      payeeName: payeeName.trim(),
      payeeAddressLines:
        activeAddressLines.length > 0 ? activeAddressLines : undefined,
      amountCents: parsedCents,
      memo: memo.trim(),
      payeeId,
      saveToPayees: saveToPayees && payeeId === null,
    };
  }

  async function generatePdfBytes(items: CheckRenderItem[]): Promise<Uint8Array> {
    if (!selectedBank) {
      throw new Error("No bank account selected.");
    }
    const [micrFontBytes, sig, logo] = await Promise.all([
      printMode === "blank" ? loadMicrFontBytes() : Promise.resolve(undefined),
      loadSignatureImage(activeProfile.signature_path),
      loadSignatureImage(activeProfile.logo_path),
    ]);

    return renderChecksPdf({
      layoutKey,
      printMode,
      offsetXPt: activeProfile.offset_x_pt,
      offsetYPt: activeProfile.offset_y_pt,
      payer: {
        type: activeProfile.type,
        name: activeProfile.name,
        ein: activeProfile.ein || "",
        addressLine1: activeProfile.address_line1,
        addressLine2: activeProfile.address_line2,
        cityStateZip: payerCityStateZip,
        phone: activeProfile.phone,
        voidAfterDays: activeProfile.void_after_days,
      },
      bank: {
        bankName: selectedBank.bank_name,
        bankAddress: selectedBank.bank_address,
        routingNumber: selectedBank.routing_number,
        fractionalNumber: selectedBank.fractional_number,
        accountNumber: selectedBank.account_number,
      },
      checks: items,
      micrFontBytes,
      signatureImageBytes: sig?.bytes,
      signatureImageMime: sig?.mime,
      logoImageBytes: logo?.bytes,
      logoImageMime: logo?.mime,
    });
  }

  async function handlePreviewOnly() {
    const items: CheckRenderItem[] =
      layoutKey === "three-per-page" && queue.length > 0
        ? queue
        : (() => {
            const valid = validateCurrentForm();
            return valid ? [valid] : [];
          })();

    if (items.length === 0) return;

    setBusy(true);
    try {
      const bytes = await generatePdfBytes(items);
      setPreviewPdf({
        title: `Check Preview (Not Saved)`,
        fileName: `preview-check-${items[0].checkNumber}.pdf`,
        bytes,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function handleAddToQueue() {
    if (queue.length >= 3) {
      setError("A single three-per-page sheet holds up to 3 checks.");
      return;
    }
    const item = validateCurrentForm();
    if (!item) return;

    setQueue((prev) => [...prev, item]);
    const numeric = Number.parseInt(item.checkNumber, 10);
    if (Number.isFinite(numeric)) {
      setCheckNumber(String(numeric + 1));
    }
    setPayeeId(null);
    setPayeeName("");
    setSaveToPayees(false);
    setAmountInput("");
    setMemo("");
    toast.success(`Added check #${item.checkNumber} to page queue (${queue.length + 1}/3).`);
  }

  async function handleSaveAndPrint() {
    setError(null);
    if (!selectedBank) {
      setError("Please add a bank account in Settings first.");
      return;
    }

    const items: QueuedCheck[] =
      layoutKey === "three-per-page" && queue.length > 0
        ? queue
        : (() => {
            const valid = validateCurrentForm();
            return valid ? [valid] : [];
          })();

    if (items.length === 0) return;

    setBusy(true);
    try {
      const db = await getDb();
      for (const item of items) {
        let resolvedPayeeId = item.payeeId;
        if (item.saveToPayees && resolvedPayeeId === null) {
          resolvedPayeeId = await createPayee(db, activeProfile.id, {
            name: item.payeeName,
            address_line1: "",
            address_line2: "",
            city: "",
            state: "",
            zip: "",
            default_memo: item.memo ?? "",
          });
        }
        const snapshotJson = buildCheckRenderSnapshot({
          payer: activeProfile,
          bank: selectedBank,
          payeeAddressLines: item.payeeAddressLines,
        });
        await createRegularCheck(db, {
          payer_profile_id: activeProfile.id,
          bank_account_id: selectedBank.id,
          check_number: item.checkNumber,
          check_date: item.checkDate,
          payee_name: item.payeeName,
          payee_id: resolvedPayeeId,
          amount_cents: item.amountCents,
          memo: item.memo ?? "",
          category,
          print_mode: printMode,
          layout_key: layoutKey,
          render_snapshot_json: snapshotJson,
        });
      }

      const bytes = await generatePdfBytes(items);
      setPreviewPdf({
        title:
          items.length === 1
            ? `Check #${items[0].checkNumber}`
            : `Batch of ${items.length} Personal Checks`,
        fileName:
          items.length === 1
            ? `check-${items[0].checkNumber}.pdf`
            : `checks-batch-${items[0].checkNumber}.pdf`,
        bytes,
      });

      setQueue([]);
      setPayeeId(null);
      setPayeeName("");
      setSaveToPayees(false);
      setAmountInput("");
      setMemo("");
      setCategory("");
      toast.success(
        items.length === 1
          ? `Saved check #${items[0].checkNumber} and ready to print.`
          : `Saved ${items.length} checks and ready to print.`
      );
      await reloadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-stack">
      <div className="card">
        <div className="card-header-row">
          <div>
            <h1>Write Check</h1>
            <p className="muted">
              Fill out the check below directly as it will print for{" "}
              <strong>{activeProfile.name}</strong>.
            </p>
          </div>
          <span className={`pill pill-${activeProfile.type}`}>
            {activeProfile.type === "company" ? "Company" : "Personal"}
          </span>
        </div>

        {error && <div className="banner banner-error">{error}</div>}
        {duplicateWarning && (
          <div className="banner banner-warn">
            Warning: Check #{checkNumber} already exists in this bank account&apos;s
            register.
          </div>
        )}

        <div className="check-toolbar">
          <label className="field">
            <span>Bank Account</span>
            <select
              value={selectedBankId ?? ""}
              onChange={(e) => {
                const id = Number(e.target.value);
                setSelectedBankId(id);
                const bank = bankAccounts.find((b) => b.id === id);
                if (bank) setCheckNumber(String(bank.next_check_number));
              }}
            >
              {bankAccounts.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.bank_name} (••••{b.account_number.slice(-4)})
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span>Print Mode</span>
            <select
              value={printMode}
              onChange={(e) => setPrintMode(e.target.value as PrintMode)}
            >
              <option value="blank">Blank Check Stock (Full Print + MICR)</option>
              <option value="preprinted">Pre-printed Check (Data Fields Only)</option>
            </select>
          </label>

          <label className="field">
            <span>Layout</span>
            <select
              value={layoutKey}
              onChange={(e) => {
                setLayoutKey(e.target.value as LayoutKey);
                setQueue([]);
              }}
            >
              {availableLayouts.map((l) => (
                <option key={l.key} value={l.key}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span>Category</span>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="">Uncategorized</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
              {category && !categories.includes(category) && (
                <option value={category}>{category} (Archived)</option>
              )}
            </select>
          </label>
        </div>

        <div className="check-canvas">
          <div className="check-top-row">
            <div className="check-payer-block">
              <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                {logoPreviewUrl && (
                  <img
                    src={logoPreviewUrl}
                    alt={`${activeProfile.name} logo`}
                    style={{ maxWidth: 42, maxHeight: 32, objectFit: "contain", flexShrink: 0 }}
                  />
                )}
                <div>
                  <div className="check-payer-name">{activeProfile.name}</div>
                  {activeProfile.address_line1 && (
                    <div>{activeProfile.address_line1}</div>
                  )}
                  {(activeProfile.address_line2 || payerCityStateZip) && (
                    <div>
                      {[activeProfile.address_line2, payerCityStateZip]
                        .filter(Boolean)
                        .join(", ")}
                    </div>
                  )}
                  {formattedPayerPhone && <div>{formattedPayerPhone}</div>}
                </div>
              </div>
            </div>

            <div className="check-bank-block">
              {selectedBank && (
                <>
                  <div className="check-bank-name">{selectedBank.bank_name}</div>
                  {selectedBank.bank_address && (
                    <div>{selectedBank.bank_address}</div>
                  )}
                </>
              )}
            </div>

            <div className="check-meta-block">
              <div className="check-number-row">
                <span className="check-no-prefix">No.</span>
                <input
                  type="text"
                  className="check-number-input"
                  aria-label="Check Number"
                  value={checkNumber}
                  onChange={(e) => setCheckNumber(e.target.value)}
                  required
                />
              </div>
              {selectedBank?.fractional_number && (
                <div className="check-fractional">
                  {selectedBank.fractional_number}
                </div>
              )}
              <div className="check-date-row">
                <span className="check-label">Date</span>
                <DatePickerInput
                  value={checkDate}
                  onChange={setCheckDate}
                  ariaLabel="Check Date"
                  align="right"
                />
              </div>
            </div>
          </div>

          <div className="check-payee-row">
            <div className="check-payto-label check-label">
              <span>Pay to the</span>
              <span>Order of</span>
            </div>
            <PayeeCombobox
              payees={payees}
              selectedPayeeId={payeeId}
              value={payeeName}
              onChangeText={(text) => {
                setPayeeName(text);
                setPayeeId(null);
              }}
              onSelectPayee={handleSelectPayee}
              required
            />
            <div className="check-amount-wrap">
              <span className="check-dollar-sign">$</span>
              <div className="check-amount-input-box">
                <span className="check-amount-stars" aria-hidden="true">
                  ***
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  className="check-amount-input"
                  aria-label="Amount in USD"
                  value={amountInput}
                  onChange={(e) => setAmountInput(formatCurrencyInput(e.target.value))}
                  onBlur={() => {
                    if (parsedCents !== null && parsedCents > 0) {
                      setAmountInput(formatCurrency(parsedCents).replace(/^\$/, ""));
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      memoInputRef.current?.focus();
                    }
                  }}
                  placeholder="0.00"
                  required
                />
              </div>
            </div>
          </div>

          <div className="check-words-row">
            {wordsPreview ? (
              <>
                <span className="check-words-text">{wordsPreview}</span>
                <span className="check-words-stars" aria-hidden="true" />
              </>
            ) : (
              <span className="check-words-text placeholder">
                Enter an amount to preview written wording
              </span>
            )}
            <span className="check-label">Dollars</span>
          </div>

          {activeAddressLines.length > 0 && (
            <div className="check-address-preview">
              {activeAddressLines.map((line, i) => (
                <div key={i}>{line}</div>
              ))}
            </div>
          )}

          <div className="check-bottom-row">
            <div className="check-memo-wrap">
              <span className="check-label">Memo</span>
              <input
                ref={memoInputRef}
                type="text"
                className="check-memo-input"
                aria-label="Memo"
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handlePreviewOnly();
                  }
                }}
                placeholder="Invoice #, rent period, account #, etc."
              />
            </div>

            <div className="check-signature-wrap">
              {activeProfile.void_after_days > 0 && (
                <div className="check-void-after-note">
                  VOID AFTER {activeProfile.void_after_days} DAYS
                </div>
              )}
              <div className="check-signature-line">
                {signaturePreviewUrl ? (
                  <img
                    className="check-signature-img"
                    src={signaturePreviewUrl}
                    alt="Authorized signature"
                  />
                ) : activeProfile.signature_path ? (
                  "Signature image attached"
                ) : (
                  ""
                )}
              </div>
              <div className="check-signature-caption">AUTHORIZED SIGNATURE</div>
            </div>
          </div>

          {selectedBank && printMode === "blank" && (
            <div
              className="check-micr-band"
              title={formatMicrPreview({
                profileType: activeProfile.type,
                routingNumber: selectedBank.routing_number,
                accountNumber: selectedBank.account_number,
                checkNumber: checkNumber || "0",
              })}
              aria-label={`MICR line ${formatMicrPreview({
                profileType: activeProfile.type,
                routingNumber: selectedBank.routing_number,
                accountNumber: selectedBank.account_number,
                checkNumber: checkNumber || "0",
              })}`}
            >
              {formatMicrLine({
                profileType: activeProfile.type,
                routingNumber: selectedBank.routing_number,
                accountNumber: selectedBank.account_number,
                checkNumber: checkNumber || "0",
              })}
            </div>
          )}
        </div>

        {(payeeAddressLines.length > 0 ||
          (payeeId === null && payeeName.trim().length > 0)) && (
          <div className="check-options-row">
            {payeeAddressLines.length > 0 && (
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={printPayeeAddress}
                  onChange={(e) => setPrintPayeeAddress(e.target.checked)}
                />
                <span>Print payee mailing address on check (window envelope)</span>
              </label>
            )}
            {payeeId === null && payeeName.trim().length > 0 && (
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={saveToPayees}
                  onChange={(e) => setSaveToPayees(e.target.checked)}
                />
                <span>Save &ldquo;{payeeName.trim()}&rdquo; to Payees</span>
              </label>
            )}
          </div>
        )}

        {layoutKey === "three-per-page" && (
          <div className="queue-box">
            <div className="card-header-row">
              <strong>3-Per-Page Sheet Queue ({queue.length}/3)</strong>
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleAddToQueue}
                disabled={queue.length >= 3}
              >
                + Add Check to Page
              </button>
            </div>
            {queue.length === 0 ? (
              <p className="muted small">
                Add up to 3 checks to print on a single US Letter sheet, or click
                Save &amp; Print to print just the current check.
              </p>
            ) : (
              <ul className="queue-list">
                {queue.map((item, idx) => (
                  <li key={`${item.checkNumber}-${idx}`}>
                    <span>
                      <strong>#{item.checkNumber}</strong> — {item.payeeName} (
                      {formatCurrency(item.amountCents)})
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() =>
                        setQueue((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="form-actions">
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void handlePreviewOnly()}
          >
            Preview PDF
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void handleSaveAndPrint()}
          >
            {busy
              ? "Generating..."
              : queue.length > 0
              ? `Save & Print ${queue.length} Checks`
              : "Save & Print Check"}
          </button>
        </div>
      </div>

      {recentChecks.length > 0 && (
        <div className="card">
          <h2>Recent Checks</h2>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Check #</th>
                  <th>Date</th>
                  <th>Payee</th>
                  <th className="num-col">Amount</th>
                  <th>Memo</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {recentChecks.map((c) => (
                  <tr key={c.id}>
                    <td className="mono-num">{c.check_number}</td>
                    <td className="mono-num">{c.check_date}</td>
                    <td>{c.payee_name}</td>
                    <td className="num-col">{formatCurrency(c.amount_cents)}</td>
                    <td>{c.memo || "—"}</td>
                    <td>
                      <span className={`status-pill status-${c.status}`}>
                        {c.status}
                      </span>
                    </td>
                    <td>
                      {c.check_type === "regular" ? (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => handleDuplicateRecent(c)}
                        >
                          Duplicate
                        </button>
                      ) : (
                        <span className="muted small">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {previewPdf && (
        <PdfPreviewModal
          title={previewPdf.title}
          fileName={previewPdf.fileName}
          pdfBytes={previewPdf.bytes}
          onClose={() => setPreviewPdf(null)}
        />
      )}
    </div>
  );
}
