import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Payee } from "../db/types";

interface PayeeComboboxProps {
  payees: Payee[];
  selectedPayeeId: number | null;
  value: string;
  onChangeText: (text: string) => void;
  onSelectPayee: (payee: Payee) => void;
  placeholder?: string;
  required?: boolean;
  ariaLabel?: string;
}

export function PayeeCombobox({
  payees,
  selectedPayeeId,
  value,
  onChangeText,
  onSelectPayee,
  placeholder = "Recipient or vendor name",
  required = false,
  ariaLabel = "Pay to the Order of",
}: PayeeComboboxProps) {
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  const filtered = useMemo(() => {
    const q = value.trim().toLowerCase();
    if (!q) return payees.slice(0, 50);
    return payees
      .filter((p) => p.name.toLowerCase().includes(q))
      .slice(0, 50);
  }, [payees, value]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [value, open]);

  function handleSelect(payee: Payee) {
    onSelectPayee(payee);
    setOpen(false);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else if (filtered.length > 0) {
        setHighlightedIndex((i) => Math.min(i + 1, filtered.length - 1));
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (open && filtered.length > 0) {
        setHighlightedIndex((i) => Math.max(i - 1, 0));
      }
    } else if (e.key === "Enter" && open && filtered.length > 0) {
      e.preventDefault();
      handleSelect(filtered[highlightedIndex] ?? filtered[0]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div className="state-select payee-combobox" ref={containerRef}>
      <input
        ref={inputRef}
        type="text"
        className="state-select-input payee-combobox-input"
        aria-label={ariaLabel}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        autoComplete="off"
        required={required}
        value={value}
        placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          onChangeText(e.target.value);
          setOpen(true);
        }}
        onKeyDown={handleKeyDown}
      />
      {payees.length > 0 && (
        <button
          type="button"
          className="state-select-toggle"
          tabIndex={-1}
          aria-label="Toggle saved payees"
          onMouseDown={(e) => {
            e.preventDefault();
            if (open) {
              setOpen(false);
            } else {
              inputRef.current?.focus();
              setOpen(true);
            }
          }}
        >
          <svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path
              d="M5 7.5L10 12.5L15 7.5"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      )}

      {open && filtered.length > 0 && (
        <ul className="state-select-menu payee-combobox-menu" role="listbox">
          {filtered.map((p, idx) => {
            const meta = [p.city, p.state].filter(Boolean).join(", ") || p.default_memo;
            return (
              <li
                key={p.id}
                role="option"
                aria-selected={selectedPayeeId === p.id}
                className={`state-select-option payee-combobox-option ${
                  idx === highlightedIndex ? "highlighted" : ""
                } ${selectedPayeeId === p.id ? "selected" : ""}`}
                onMouseEnter={() => setHighlightedIndex(idx)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  handleSelect(p);
                }}
              >
                <span className="payee-opt-name">{p.name}</span>
                {meta && <span className="payee-opt-meta">{meta}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
