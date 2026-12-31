import { useEffect, type RefObject } from "react";

const FOCUSABLE_SELECTOR =
  'input:not([type="hidden"]):not([type="checkbox"]):not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled])';

export function useModalAutoFocus(
  active: boolean,
  containerRef: RefObject<HTMLElement | null>
): void {
  useEffect(() => {
    if (!active) return;
    const rafId = window.requestAnimationFrame(() => {
      const container = containerRef.current;
      if (!container) return;
      const target = container.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      target?.focus();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [active, containerRef]);
}
