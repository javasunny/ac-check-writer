import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DayPicker } from "react-day-picker";
import "react-day-picker/style.css";

interface PopoverPosition {
  top: number;
  left: number;
  openUp: boolean;
}

interface DatePickerInputProps {
  value: string;
  onChange: (isoDate: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  align?: "left" | "right";
}

function parseIsoLocal(iso: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return undefined;
  }
  return date;
}

function formatIsoLocal(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function DatePickerInput({
  value,
  onChange,
  placeholder = "Select date",
  ariaLabel = "Select date",
  className,
  align = "left",
}: DatePickerInputProps) {
  const [open, setOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState<PopoverPosition | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const selectedDate = parseIsoLocal(value);

  useLayoutEffect(() => {
    if (!open) {
      setPopoverPos(null);
      return;
    }

    function updatePosition() {
      const el = wrapRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const GAP = 6;
      const MARGIN = 8;
      const estWidth = popoverRef.current?.offsetWidth || 290;
      const estHeight = popoverRef.current?.offsetHeight || 330;
      const spaceBelow = window.innerHeight - rect.bottom - GAP - MARGIN;
      const spaceAbove = rect.top - GAP - MARGIN;
      const openUp = spaceBelow < estHeight && spaceAbove > spaceBelow;
      const rawLeft = align === "right" ? rect.right - estWidth : rect.left;
      const left = Math.max(
        MARGIN,
        Math.min(rawLeft, window.innerWidth - estWidth - MARGIN)
      );
      const top = openUp ? rect.top - GAP : rect.bottom + GAP;
      setPopoverPos({ top, left, openUp });
    }

    function handleScroll(e: Event) {
      if (popoverRef.current && popoverRef.current.contains(e.target as Node)) {
        return;
      }
      updatePosition();
    }

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [open, align]);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (
        wrapRef.current &&
        !wrapRef.current.contains(target) &&
        (!popoverRef.current || !popoverRef.current.contains(target))
      ) {
        setOpen(false);
      }
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  function handleSelect(date: Date | undefined) {
    if (!date) return;
    onChange(formatIsoLocal(date));
    setOpen(false);
  }

  return (
    <div
      className={`date-picker-wrap${className ? ` ${className}` : ""}`}
      ref={wrapRef}
    >
      <button
        type="button"
        className={`date-picker-trigger${open ? " open" : ""}`}
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={value ? "date-picker-value" : "date-picker-placeholder"}>
          {value || placeholder}
        </span>
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className="date-picker-icon"
        >
          <rect
            x="3"
            y="4"
            width="18"
            height="17"
            rx="2.5"
            stroke="currentColor"
            strokeWidth="1.75"
          />
          <path
            d="M8 2.5V5.5M16 2.5V5.5M3 9.5H21"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
        </svg>
      </button>

      {open &&
        popoverPos &&
        createPortal(
          <div
            ref={popoverRef}
            className={`date-picker-popover${popoverPos.openUp ? " open-up" : ""}`}
            style={{ top: popoverPos.top, left: popoverPos.left }}
            role="dialog"
            aria-label="Calendar"
          >
            <DayPicker
              mode="single"
              captionLayout="dropdown"
              startMonth={new Date(2000, 0)}
              endMonth={new Date(2035, 11)}
              selected={selectedDate}
              defaultMonth={selectedDate ?? new Date()}
              onSelect={handleSelect}
            />
            <div className="date-picker-footer">
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  onChange(formatIsoLocal(new Date()));
                  setOpen(false);
                }}
              >
                Today
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
