export const LUNCH_START_MINUTES = 12 * 60; // 12:00 PM (720)
export const LUNCH_END_MINUTES = 12 * 60 + 30; // 12:30 PM (750)
export const AMBIGUOUS_OUT_END_MINUTES = 13 * 60 + 30; // 1:30 PM (810)
export const DEFAULT_LUNCH_MINUTES = 30;
export const WEEKLY_OVERTIME_THRESHOLD_HUNDREDTHS = 4000; // 40.00 hours

export interface TimecardDayDraft {
  workDate: string;
  timeIn: string;
  timeOut: string;
  deductLunch: boolean;
  lunchOverridden: boolean;
  notes: string;
  ocrWarning?: string;
}

export interface EvaluatedTimecardDay extends TimecardDayDraft {
  inMinutes: number | null;
  outMinutes: number | null;
  workedMinutes: number;
  error: string | null;
  ambiguousLunch: boolean;
}

export interface TimecardSummary {
  days: EvaluatedTimecardDay[];
  totalMinutes: number;
  totalHundredths: number;
  regularHundredths: number;
  overtimeHundredths: number;
  hasErrors: boolean;
  hasWarnings: boolean;
}

/**
 * Parses flexible time inputs commonly seen on punch cards or typed quickly:
 *   "8:04A", "8:04 AM", "804a", "08:04", "3:31P", "331p", "15:31", "12:30P", "12:00A"
 * Returns minutes from midnight (0..1439) or null if invalid/empty.
 */
export function parseTimeToMinutes(raw: string): number | null {
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, "");
  if (!cleaned) return null;

  let meridiem: "A" | "P" | null = null;
  let core = cleaned;

  if (core.endsWith("AM")) {
    meridiem = "A";
    core = core.slice(0, -2);
  } else if (core.endsWith("PM")) {
    meridiem = "P";
    core = core.slice(0, -2);
  } else if (core.endsWith("A")) {
    meridiem = "A";
    core = core.slice(0, -1);
  } else if (core.endsWith("P")) {
    meridiem = "P";
    core = core.slice(0, -1);
  }

  let hours: number;
  let minutes: number;

  const colonMatch = /^(\d{1,2}):(\d{2})$/.exec(core);
  if (colonMatch) {
    hours = Number.parseInt(colonMatch[1], 10);
    minutes = Number.parseInt(colonMatch[2], 10);
  } else if (/^\d{3,4}$/.test(core)) {
    const padded = core.padStart(4, "0");
    hours = Number.parseInt(padded.slice(0, 2), 10);
    minutes = Number.parseInt(padded.slice(2, 4), 10);
  } else if (/^\d{1,2}$/.test(core)) {
    hours = Number.parseInt(core, 10);
    minutes = 0;
  } else {
    return null;
  }

  if (minutes < 0 || minutes > 59) return null;

  if (meridiem !== null) {
    if (hours < 1 || hours > 12) return null;
    if (meridiem === "A") {
      hours = hours === 12 ? 0 : hours;
    } else {
      hours = hours === 12 ? 12 : hours + 12;
    }
  } else {
    if (hours < 0 || hours > 23) return null;
  }

  return hours * 60 + minutes;
}

export function formatMinutesToTime(minutes: number): string {
  const clamped = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const h24 = Math.floor(clamped / 60);
  const m = clamped % 60;
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

export function formatWorkedMinutes(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

/**
 * Generates inclusive YYYY-MM-DD dates between periodStart and periodEnd (capped at 31 days).
 */
export function enumeratePeriodDates(periodStart: string, periodEnd: string): string[] {
  const startMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(periodStart.trim());
  const endMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(periodEnd.trim());
  if (!startMatch || !endMatch) return [];

  const cur = new Date(
    Number.parseInt(startMatch[1], 10),
    Number.parseInt(startMatch[2], 10) - 1,
    Number.parseInt(startMatch[3], 10)
  );
  const end = new Date(
    Number.parseInt(endMatch[1], 10),
    Number.parseInt(endMatch[2], 10) - 1,
    Number.parseInt(endMatch[3], 10)
  );

  if (Number.isNaN(cur.getTime()) || Number.isNaN(end.getTime()) || cur > end) {
    return [];
  }

  const out: string[] = [];
  for (let i = 0; i < 31 && cur <= end; i++) {
    const y = cur.getFullYear();
    const m = String(cur.getMonth() + 1).padStart(2, "0");
    const d = String(cur.getDate()).padStart(2, "0");
    out.push(`${y}-${m}-${d}`);
    cur.setDate(cur.getDate() + 1);
  }
  return out;
}

export function createEmptyTimecardDay(workDate: string): TimecardDayDraft {
  return {
    workDate,
    timeIn: "",
    timeOut: "",
    deductLunch: false,
    lunchOverridden: false,
    notes: "",
  };
}

/**
 * Lunch deduction rule:
 * - Auto-deduct 30 min ONLY when IN < 12:00 PM AND OUT > 12:30 PM.
 * - If OUT <= 12:30 PM (including 12:00–12:30) or IN >= 12:30 PM, do NOT deduct lunch.
 */
export function shouldAutoDeductLunch(
  inMinutes: number | null,
  outMinutes: number | null
): boolean {
  if (inMinutes === null || outMinutes === null) return false;
  return inMinutes < LUNCH_START_MINUTES && outMinutes > LUNCH_END_MINUTES;
}

/**
 * Ambiguous early-out range: OUT is between 12:31 PM and 1:30 PM (inclusive)
 * on a shift starting before 12:00 PM. Prompts user to confirm lunch break.
 */
export function isAmbiguousEarlyOut(
  inMinutes: number | null,
  outMinutes: number | null
): boolean {
  if (inMinutes === null || outMinutes === null) return false;
  return (
    inMinutes < LUNCH_START_MINUTES &&
    outMinutes > LUNCH_END_MINUTES &&
    outMinutes <= AMBIGUOUS_OUT_END_MINUTES
  );
}

export function evaluateTimecardDay(day: TimecardDayDraft): EvaluatedTimecardDay {
  const hasIn = day.timeIn.trim().length > 0;
  const hasOut = day.timeOut.trim().length > 0;

  if (!hasIn && !hasOut) {
    return {
      ...day,
      inMinutes: null,
      outMinutes: null,
      workedMinutes: 0,
      error: null,
      ambiguousLunch: false,
    };
  }

  const inMinutes = hasIn ? parseTimeToMinutes(day.timeIn) : null;
  const outMinutes = hasOut ? parseTimeToMinutes(day.timeOut) : null;

  if (hasIn && inMinutes === null) {
    return {
      ...day,
      inMinutes: null,
      outMinutes,
      workedMinutes: 0,
      error: "Invalid IN time",
      ambiguousLunch: false,
    };
  }
  if (hasOut && outMinutes === null) {
    return {
      ...day,
      inMinutes,
      outMinutes: null,
      workedMinutes: 0,
      error: "Invalid OUT time",
      ambiguousLunch: false,
    };
  }
  if (hasIn && !hasOut) {
    return {
      ...day,
      inMinutes,
      outMinutes: null,
      workedMinutes: 0,
      error: "Missing OUT punch",
      ambiguousLunch: false,
    };
  }
  if (!hasIn && hasOut) {
    return {
      ...day,
      inMinutes: null,
      outMinutes,
      workedMinutes: 0,
      error: "Missing IN punch",
      ambiguousLunch: false,
    };
  }

  if (inMinutes === null || outMinutes === null || outMinutes <= inMinutes) {
    return {
      ...day,
      inMinutes,
      outMinutes,
      workedMinutes: 0,
      error: "OUT must be after IN",
      ambiguousLunch: false,
    };
  }

  const grossMinutes = outMinutes - inMinutes;
  const lunchDeduction = day.deductLunch ? DEFAULT_LUNCH_MINUTES : 0;
  const workedMinutes = Math.max(0, grossMinutes - lunchDeduction);
  const ambiguousLunch = isAmbiguousEarlyOut(inMinutes, outMinutes);

  return {
    ...day,
    inMinutes,
    outMinutes,
    workedMinutes,
    error: null,
    ambiguousLunch,
  };
}

function parseIsoDateUtcMs(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const ms = Date.UTC(
    Number.parseInt(m[1], 10),
    Number.parseInt(m[2], 10) - 1,
    Number.parseInt(m[3], 10)
  );
  return Number.isNaN(ms) ? null : ms;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function summarizeTimecard(
  days: TimecardDayDraft[],
  overtimeThresholdHundredths: number = WEEKLY_OVERTIME_THRESHOLD_HUNDREDTHS
): TimecardSummary {
  const evaluated = days.map(evaluateTimecardDay);
  const totalMinutes = evaluated.reduce((sum, d) => sum + d.workedMinutes, 0);

  // Group into 7-day FLSA workweeks starting from the earliest valid workDate
  const parsedDates = evaluated.map((d) => parseIsoDateUtcMs(d.workDate));
  let earliestMs: number | null = null;
  for (const ms of parsedDates) {
    if (ms !== null && (earliestMs === null || ms < earliestMs)) {
      earliestMs = ms;
    }
  }

  let regularHundredths = 0;
  let overtimeHundredths = 0;

  if (earliestMs === null) {
    const totalHundredths = Math.round((totalMinutes / 60) * 100);
    regularHundredths = Math.min(totalHundredths, overtimeThresholdHundredths);
    overtimeHundredths = Math.max(0, totalHundredths - overtimeThresholdHundredths);
  } else {
    const bucketMinutes = new Map<number, number>();
    evaluated.forEach((d, idx) => {
      const ms = parsedDates[idx];
      const weekIdx =
        ms !== null ? Math.floor((ms - earliestMs!) / (7 * MS_PER_DAY)) : 0;
      bucketMinutes.set(weekIdx, (bucketMinutes.get(weekIdx) ?? 0) + d.workedMinutes);
    });

    for (const weekMins of bucketMinutes.values()) {
      const weekHundredths = Math.round((weekMins / 60) * 100);
      regularHundredths += Math.min(weekHundredths, overtimeThresholdHundredths);
      overtimeHundredths += Math.max(0, weekHundredths - overtimeThresholdHundredths);
    }
  }

  const totalHundredths = regularHundredths + overtimeHundredths;

  return {
    days: evaluated,
    totalMinutes,
    totalHundredths,
    regularHundredths,
    overtimeHundredths,
    hasErrors: evaluated.some((d) => d.error !== null),
    hasWarnings: evaluated.some((d) => d.ambiguousLunch || Boolean(d.ocrWarning)),
  };
}
