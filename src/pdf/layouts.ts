import type { LayoutKey, PayerProfileType } from "../db/types";

export const PAGE_WIDTH_PT = 612; // 8.5 in
export const PAGE_HEIGHT_PT = 792; // 11.0 in

export const MICR_CLEAR_BAND_PT = 45; // 5/8 in
export const MICR_BASELINE_OFFSET_PT = 13.5; // 3/16 in

export interface TextSlot {
  x: number;
  yOffset: number; // Relative to slotBottomY
  fontSize: number;
  maxWidth?: number;
  align?: "left" | "right";
}

export interface LineSlot {
  x1: number;
  yOffset1: number;
  x2: number;
  yOffset2: number;
  thickness?: number;
}

export interface RectSlot {
  x: number;
  yOffset: number;
  width: number;
  height: number;
}

export interface CheckFieldCoords {
  payerName: TextSlot;
  payerAddress: TextSlot;
  payerPhone: TextSlot;
  bankName: TextSlot;
  bankAddress: TextSlot;
  checkNumber: TextSlot;
  dateLabel: TextSlot;
  date: TextSlot;
  payToLabel: TextSlot;
  payeeName: TextSlot;
  payeeLine: LineSlot;
  amountBox: RectSlot;
  amountNumeric: TextSlot;
  amountWords: TextSlot;
  amountWordsLine: LineSlot;
  dollarsLabel: TextSlot;
  memoLabel: TextSlot;
  memo: TextSlot;
  memoLine: LineSlot;
  signatureLine: LineSlot;
  signatureImage: RectSlot;
  micrLine: TextSlot;
}

export interface CheckSlotSpec {
  yBottom: number;
  height: number;
}

export interface StubSlotSpec {
  label: string;
  yBottom: number;
  height: number;
}

export interface CheckLayoutSpec {
  key: LayoutKey;
  label: string;
  profileTypes: readonly PayerProfileType[];
  checksPerPage: 1 | 3;
  checkSlots: readonly CheckSlotSpec[];
  stubSlots: readonly StubSlotSpec[];
  fields: CheckFieldCoords;
}

const STANDARD_CHECK_FIELDS: CheckFieldCoords = {
  payerName: { x: 36, yOffset: 220, fontSize: 11, maxWidth: 260 },
  payerAddress: { x: 36, yOffset: 207, fontSize: 8.5, maxWidth: 260 },
  payerPhone: { x: 36, yOffset: 183, fontSize: 8, maxWidth: 260 },

  bankName: { x: 320, yOffset: 220, fontSize: 9.5, maxWidth: 165 },
  bankAddress: { x: 320, yOffset: 208, fontSize: 7.5, maxWidth: 165 },

  checkNumber: { x: 576, yOffset: 218, fontSize: 12, align: "right" },
  dateLabel: { x: 432, yOffset: 182, fontSize: 8 },
  date: { x: 465, yOffset: 182, fontSize: 10, maxWidth: 110 },

  payToLabel: { x: 36, yOffset: 148, fontSize: 8 },
  payeeName: { x: 88, yOffset: 148, fontSize: 11, maxWidth: 345 },
  payeeLine: { x1: 84, yOffset1: 144, x2: 444, yOffset2: 144, thickness: 0.7 },

  amountBox: { x: 464, yOffset: 142, width: 112, height: 22 },
  amountNumeric: { x: 570, yOffset: 149, fontSize: 11, align: "right", maxWidth: 100 },

  amountWords: { x: 36, yOffset: 118, fontSize: 9.5, maxWidth: 492 },
  amountWordsLine: { x1: 36, yOffset1: 114, x2: 534, yOffset2: 114, thickness: 0.7 },
  dollarsLabel: { x: 539, yOffset: 118, fontSize: 8 },

  memoLabel: { x: 36, yOffset: 68, fontSize: 8 },
  memo: { x: 74, yOffset: 68, fontSize: 9, maxWidth: 255 },
  memoLine: { x1: 70, yOffset1: 64, x2: 334, yOffset2: 64, thickness: 0.7 },

  signatureLine: { x1: 374, yOffset1: 64, x2: 576, yOffset2: 64, thickness: 0.8 },
  signatureImage: { x: 384, yOffset: 66, width: 180, height: 34 },

  micrLine: { x: 54, yOffset: MICR_BASELINE_OFFSET_PT, fontSize: 12 },
};

const THREE_PER_PAGE_FIELDS: CheckFieldCoords = {
  payerName: { x: 36, yOffset: 188, fontSize: 10.5, maxWidth: 260 },
  payerAddress: { x: 36, yOffset: 176, fontSize: 8, maxWidth: 260 },
  payerPhone: { x: 36, yOffset: 154, fontSize: 7.5, maxWidth: 260 },

  bankName: { x: 320, yOffset: 188, fontSize: 9, maxWidth: 165 },
  bankAddress: { x: 320, yOffset: 177, fontSize: 7.5, maxWidth: 165 },

  checkNumber: { x: 576, yOffset: 186, fontSize: 11, align: "right" },
  dateLabel: { x: 432, yOffset: 154, fontSize: 8 },
  date: { x: 465, yOffset: 154, fontSize: 9.5, maxWidth: 110 },

  payToLabel: { x: 36, yOffset: 125, fontSize: 8 },
  payeeName: { x: 88, yOffset: 125, fontSize: 10.5, maxWidth: 345 },
  payeeLine: { x1: 84, yOffset1: 121, x2: 444, yOffset2: 121, thickness: 0.7 },

  amountBox: { x: 464, yOffset: 119, width: 112, height: 21 },
  amountNumeric: { x: 570, yOffset: 125, fontSize: 10.5, align: "right", maxWidth: 100 },

  amountWords: { x: 36, yOffset: 97, fontSize: 9, maxWidth: 492 },
  amountWordsLine: { x1: 36, yOffset1: 93, x2: 534, yOffset2: 93, thickness: 0.7 },
  dollarsLabel: { x: 539, yOffset: 97, fontSize: 8 },

  memoLabel: { x: 36, yOffset: 56, fontSize: 7.5 },
  memo: { x: 74, yOffset: 56, fontSize: 8.5, maxWidth: 255 },
  memoLine: { x1: 70, yOffset1: 52, x2: 334, yOffset2: 52, thickness: 0.7 },

  signatureLine: { x1: 374, yOffset1: 52, x2: 576, yOffset2: 52, thickness: 0.8 },
  signatureImage: { x: 384, yOffset: 54, width: 180, height: 30 },

  micrLine: { x: 54, yOffset: MICR_BASELINE_OFFSET_PT, fontSize: 12 },
};

export const CHECK_LAYOUTS: Record<LayoutKey, CheckLayoutSpec> = {
  "check-top": {
    key: "check-top",
    label: "Check on Top (2 Stubs Below)",
    profileTypes: ["company"],
    checksPerPage: 1,
    checkSlots: [{ yBottom: 540, height: 252 }],
    stubSlots: [
      { label: "Employee Copy", yBottom: 288, height: 252 },
      { label: "Company Copy", yBottom: 36, height: 252 },
    ],
    fields: STANDARD_CHECK_FIELDS,
  },
  "check-middle": {
    key: "check-middle",
    label: "Check in Middle (Stubs Top & Bottom)",
    profileTypes: ["company"],
    checksPerPage: 1,
    checkSlots: [{ yBottom: 288, height: 252 }],
    stubSlots: [
      { label: "Employee Copy", yBottom: 540, height: 252 },
      { label: "Company Copy", yBottom: 36, height: 252 },
    ],
    fields: STANDARD_CHECK_FIELDS,
  },
  "check-bottom": {
    key: "check-bottom",
    label: "Check on Bottom (2 Stubs Above)",
    profileTypes: ["company"],
    checksPerPage: 1,
    checkSlots: [{ yBottom: 36, height: 252 }],
    stubSlots: [
      { label: "Employee Copy", yBottom: 540, height: 252 },
      { label: "Company Copy", yBottom: 288, height: 252 },
    ],
    fields: STANDARD_CHECK_FIELDS,
  },
  "personal-top": {
    key: "personal-top",
    label: "Personal Check on Top (Memo Stub Below)",
    profileTypes: ["personal"],
    checksPerPage: 1,
    checkSlots: [{ yBottom: 540, height: 252 }],
    stubSlots: [{ label: "Personal Memo Stub", yBottom: 288, height: 252 }],
    fields: STANDARD_CHECK_FIELDS,
  },
  "three-per-page": {
    key: "three-per-page",
    label: "3 Personal Checks per Page",
    profileTypes: ["personal"],
    checksPerPage: 3,
    checkSlots: [
      { yBottom: 558, height: 216 },
      { yBottom: 342, height: 216 },
      { yBottom: 126, height: 216 },
    ],
    stubSlots: [],
    fields: THREE_PER_PAGE_FIELDS,
  },
};

export function getLayoutsForProfileType(
  profileType: PayerProfileType
): CheckLayoutSpec[] {
  return Object.values(CHECK_LAYOUTS).filter((layout) =>
    layout.profileTypes.includes(profileType)
  );
}

export function getDefaultLayoutForProfileType(
  profileType: PayerProfileType
): LayoutKey {
  return profileType === "company" ? "check-top" : "personal-top";
}
