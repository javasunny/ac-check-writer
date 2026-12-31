import { describe, expect, it } from "vitest";
import {
  CHECK_LAYOUTS,
  MICR_BASELINE_OFFSET_PT,
  MICR_CLEAR_BAND_PT,
  PAGE_HEIGHT_PT,
  getLayoutsForProfileType,
} from "./layouts";

describe("CHECK_LAYOUTS", () => {
  it("defines all 5 supported US Letter check layouts", () => {
    expect(Object.keys(CHECK_LAYOUTS).sort()).toEqual([
      "check-bottom",
      "check-middle",
      "check-top",
      "personal-top",
      "three-per-page",
    ]);
  });

  it("keeps all check and stub slots within US Letter vertical bounds", () => {
    for (const layout of Object.values(CHECK_LAYOUTS)) {
      for (const slot of layout.checkSlots) {
        expect(slot.yBottom).toBeGreaterThanOrEqual(0);
        expect(slot.yBottom + slot.height).toBeLessThanOrEqual(PAGE_HEIGHT_PT);
      }
      for (const stub of layout.stubSlots) {
        expect(stub.yBottom).toBeGreaterThanOrEqual(0);
        expect(stub.yBottom + stub.height).toBeLessThanOrEqual(PAGE_HEIGHT_PT);
      }
    }
  });

  it("places every MICR baseline at 3/16 in inside the 5/8 in clear band", () => {
    for (const layout of Object.values(CHECK_LAYOUTS)) {
      expect(layout.fields.micrLine.yOffset).toBe(MICR_BASELINE_OFFSET_PT);
      expect(layout.fields.micrLine.yOffset).toBeLessThan(MICR_CLEAR_BAND_PT);
      expect(layout.fields.memoLine.yOffset1).toBeGreaterThan(MICR_CLEAR_BAND_PT);
    }
  });

  it("filters layouts by profile type", () => {
    expect(getLayoutsForProfileType("company").map((l) => l.key)).toEqual([
      "check-top",
      "check-middle",
      "check-bottom",
    ]);
    expect(getLayoutsForProfileType("personal").map((l) => l.key)).toEqual([
      "personal-top",
      "three-per-page",
    ]);
  });

  it("matches layout coordinate snapshot", () => {
    expect(CHECK_LAYOUTS).toMatchSnapshot();
  });
});
