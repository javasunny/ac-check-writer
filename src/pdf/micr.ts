import type { PayerProfileType } from "../db/types";

/**
 * Character mappings verified against public/fonts/GnuMICR.ttf cmap & post tables:
 * A -> Transit (⑆), B -> Amount (⑇), C -> On-Us (⑈), D -> Dash (⑉)
 */
export const MICR_GLYPHS = {
  transit: "A",
  amount: "B",
  onUs: "C",
  dash: "D",
} as const;

export interface MicrLineParams {
  profileType: PayerProfileType;
  routingNumber: string;
  accountNumber: string;
  checkNumber: string;
}

function sanitizeDigits(value: string): string {
  return value.replace(/[^0-9]/g, "");
}

export function formatMicrCheckNumber(checkNumber: string): string {
  const digits = sanitizeDigits(checkNumber);
  return digits.padStart(9, "0");
}

/**
 * Formats the MICR E-13B line string using GnuMICR.ttf character codes:
 * - Company:  ⑈check#⑈ ⑆routing⑆ account⑈
 * - Personal: ⑆routing⑆ account⑈ check#
 */
export function formatMicrLine(params: MicrLineParams): string {
  const routing = sanitizeDigits(params.routingNumber);
  const account = sanitizeDigits(params.accountNumber);
  const checkNo = formatMicrCheckNumber(params.checkNumber);

  if (params.profileType === "company") {
    return `${MICR_GLYPHS.onUs}${checkNo}${MICR_GLYPHS.onUs} ${MICR_GLYPHS.transit}${routing}${MICR_GLYPHS.transit} ${account}${MICR_GLYPHS.onUs}`;
  }

  return `${MICR_GLYPHS.transit}${routing}${MICR_GLYPHS.transit} ${account}${MICR_GLYPHS.onUs} ${checkNo}`;
}

/**
 * Human-readable preview using Unicode OCR symbols (for UI display only, not PDF).
 */
export function formatMicrPreview(params: MicrLineParams): string {
  const routing = sanitizeDigits(params.routingNumber);
  const account = sanitizeDigits(params.accountNumber);
  const checkNo = formatMicrCheckNumber(params.checkNumber);

  if (params.profileType === "company") {
    return `⑈${checkNo}⑈ ⑆${routing}⑆ ${account}⑈`;
  }

  return `⑆${routing}⑆ ${account}⑈ ${checkNo}`;
}
