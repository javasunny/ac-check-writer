import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { US_STATES } from "../utils/formatters";

interface MenuPosition {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  openUp: boolean;
}

interface StateSelectProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
}

export function StateSelect({
  value,
  onChange,
  placeholder = "IL or Illinois",
  ariaLabel = "State",
}: StateSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(value);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [menuPos, setMenuPos] = useState<MenuPosition | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!open) {
      setQuery(value);
      setMenuPos(null);
    }
  }, [value, open]);

  useLayoutEffect(() => {
    if (!open) return;

    function updatePosition() {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const GAP = 4;
      const MARGIN = 12;
      const MAX_H = 220;
      const spaceBelow = window.innerHeight - rect.bottom - GAP - MARGIN;
      const spaceAbove = rect.top - GAP - MARGIN;
      const openUp = spaceBelow < 160 && spaceAbove > spaceBelow;
      const width = Math.max(rect.width, 180);
      const left = Math.max(
        8,
        Math.min(rect.left, window.innerWidth - width - 8)
      );
      const top = openUp ? rect.top - GAP : rect.bottom + GAP;
      const maxHeight = Math.max(100, Math.min(MAX_H, openUp ? spaceAbove : spaceBelow));
      setMenuPos({ top, left, width, maxHeight, openUp });
    }

    function handleScroll(e: Event) {
      if (menuRef.current && menuRef.current.contains(e.target as Node)) {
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
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return US_STATES;
    return US_STATES.filter(
      (s) => s.code.toLowerCase().includes(q) || s.name.toLowerCase().includes(q)
    );
  }, [query]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [query, open]);

  function selectState(code: string) {
    onChange(code);
    setQuery(code);
    setOpen(false);
  }

  function handleBlur() {
    const trimmed = query.trim();
    if (!trimmed) {
      onChange("");
      setQuery("");
      setOpen(false);
      return;
    }
    const lower = trimmed.toLowerCase();
    const match = US_STATES.find(
      (s) => s.code.toLowerCase() === lower || s.name.toLowerCase() === lower
    );
    if (match) {
      onChange(match.code);
      setQuery(match.code);
    } else if (/^[a-zA-Z]{1,2}$/.test(trimmed)) {
      const upper = trimmed.toUpperCase();
      onChange(upper);
      setQuery(upper);
    } else {
      setQuery(value);
    }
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
      selectState(filtered[highlightedIndex]?.code ?? filtered[0].code);
    } else if (e.key === "Escape") {
      setOpen(false);
      setQuery(value);
    }
  }

  return (
    <div className="state-select" ref={containerRef}>
      <input
        ref={inputRef}
        type="text"
        className="state-select-input"
        aria-label={ariaLabel}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        autoComplete="off"
        value={query}
        placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          const next = e.target.value;
          setQuery(next);
          setOpen(true);
          const trimmed = next.trim();
          if (!trimmed) {
            onChange("");
          } else if (/^[a-zA-Z]{2}$/.test(trimmed)) {
            onChange(trimmed.toUpperCase());
          }
        }}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
      />
      <button
        type="button"
        className="state-select-toggle"
        tabIndex={-1}
        aria-label="Toggle state options"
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

      {open &&
        menuPos &&
        createPortal(
          <ul
            ref={menuRef}
            className={`state-select-menu${menuPos.openUp ? " open-up" : ""}`}
            style={{
              top: menuPos.top,
              left: menuPos.left,
              width: menuPos.width,
              maxHeight: menuPos.maxHeight,
            }}
            role="listbox"
            onMouseDown={(e) => e.preventDefault()}
          >
            {filtered.length === 0 ? (
              <li className="state-select-empty">No matching state</li>
            ) : (
              filtered.map((s, idx) => (
                <li
                  key={s.code}
                  role="option"
                  aria-selected={value.toUpperCase() === s.code}
                  className={`state-select-option ${
                    idx === highlightedIndex ? "highlighted" : ""
                  } ${value.toUpperCase() === s.code ? "selected" : ""}`}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectState(s.code);
                  }}
                >
                  <span className="state-code">{s.code}</span>
                  <span className="state-name">{s.name}</span>
                </li>
              ))
            )}
          </ul>,
          document.body
        )}
    </div>
  );
}
