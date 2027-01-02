import { describe, expect, it } from "vitest";
import {
  enumeratePeriodDates,
  evaluateTimecardDay,
  formatMinutesToTime,
  isAmbiguousEarlyOut,
  parseTimeToMinutes,
  shouldAutoDeductLunch,
  summarizeTimecard,
  type TimecardDayDraft,
} from "./timecard";

describe("parseTimeToMinutes", () => {
  it("parses compact punch-card and standard time formats", () => {
    expect(parseTimeToMinutes("804a")).toBe(8 * 60 + 4);
    expect(parseTimeToMinutes("8:04A")).toBe(8 * 60 + 4);
    expect(parseTimeToMinutes("8:04 AM")).toBe(8 * 60 + 4);
    expect(parseTimeToMinutes("08:04")).toBe(8 * 60 + 4);
    expect(parseTimeToMinutes("331p")).toBe(15 * 60 + 31);
    expect(parseTimeToMinutes("3:31P")).toBe(15 * 60 + 31);
    expect(parseTimeToMinutes("15:31")).toBe(15 * 60 + 31);
    expect(parseTimeToMinutes("12:00A")).toBe(0);
    expect(parseTimeToMinutes("12:00P")).toBe(12 * 60);
    expect(parseTimeToMinutes("12:30P")).toBe(12 * 60 + 30);
    expect(parseTimeToMinutes("9")).toBe(9 * 60);
    expect(parseTimeToMinutes("5p")).toBe(17 * 60);
  });

  it("returns null for empty or invalid strings", () => {
    expect(parseTimeToMinutes("")).toBeNull();
    expect(parseTimeToMinutes("  ")).toBeNull();
    expect(parseTimeToMinutes("25:00")).toBeNull();
    expect(parseTimeToMinutes("8:99")).toBeNull();
    expect(parseTimeToMinutes("13:00P")).toBeNull();
    expect(parseTimeToMinutes("abc")).toBeNull();
  });

  it("formats minutes back to 12-hour AM/PM strings", () => {
    expect(formatMinutesToTime(8 * 60 + 4)).toBe("8:04 AM");
    expect(formatMinutesToTime(15 * 60 + 31)).toBe("3:31 PM");
    expect(formatMinutesToTime(0)).toBe("12:00 AM");
    expect(formatMinutesToTime(12 * 60)).toBe("12:00 PM");
  });
});

describe("lunch deduction rule", () => {
  it("does NOT auto-deduct when OUT <= 12:30 PM or IN >= 12:30 PM", () => {
    // 8:00A - 11:55A
    expect(shouldAutoDeductLunch(480, 715)).toBe(false);
    // 8:00A - 12:00P
    expect(shouldAutoDeductLunch(480, 720)).toBe(false);
    // 8:00A - 12:20P
    expect(shouldAutoDeductLunch(480, 740)).toBe(false);
    // 8:00A - 12:30P
    expect(shouldAutoDeductLunch(480, 750)).toBe(false);
    // 1:00P - 5:00P
    expect(shouldAutoDeductLunch(780, 1020)).toBe(false);
    // 12:30P - 4:00P
    expect(shouldAutoDeductLunch(750, 960)).toBe(false);
  });

  it("auto-deducts 30 minutes when IN < 12:00 PM and OUT > 12:30 PM", () => {
    // 8:00A - 12:45P -> auto deduct, flagged ambiguous
    expect(shouldAutoDeductLunch(480, 765)).toBe(true);
    expect(isAmbiguousEarlyOut(480, 765)).toBe(true);

    // 8:04A - 3:31P -> auto deduct, NOT ambiguous
    expect(shouldAutoDeductLunch(484, 931)).toBe(true);
    expect(isAmbiguousEarlyOut(484, 931)).toBe(false);

    // 8:00A - 1:30P -> boundary still ambiguous
    expect(isAmbiguousEarlyOut(480, 810)).toBe(true);
    // 8:00A - 1:31P -> no longer ambiguous
    expect(isAmbiguousEarlyOut(480, 811)).toBe(false);
  });

  it("calculates exact worked minutes with and without lunch", () => {
    const day = evaluateTimecardDay({
      workDate: "2026-08-16",
      timeIn: "8:04A",
      timeOut: "3:31P",
      deductLunch: true,
      lunchOverridden: false,
      notes: "",
    });
    // 15:31 (931) - 8:04 (484) = 447 - 30 = 417 min
    expect(day.workedMinutes).toBe(417);
    expect(day.error).toBeNull();
    expect(day.ambiguousLunch).toBe(false);

    const earlyOut = evaluateTimecardDay({
      workDate: "2026-08-17",
      timeIn: "8:00A",
      timeOut: "12:45P",
      deductLunch: true,
      lunchOverridden: false,
      notes: "",
    });
    expect(earlyOut.workedMinutes).toBe(255);
    expect(earlyOut.ambiguousLunch).toBe(true);
  });

  it("flags missing punches and invalid order", () => {
    const missingOut = evaluateTimecardDay({
      workDate: "2026-08-20",
      timeIn: "7:59A",
      timeOut: "",
      deductLunch: false,
      lunchOverridden: false,
      notes: "",
    });
    expect(missingOut.error).toBe("Missing OUT punch");
    expect(missingOut.workedMinutes).toBe(0);

    const reversed = evaluateTimecardDay({
      workDate: "2026-08-21",
      timeIn: "3:30P",
      timeOut: "8:00A",
      deductLunch: false,
      lunchOverridden: false,
      notes: "",
    });
    expect(reversed.error).toBe("OUT must be after IN");
  });
});

describe("summarizeTimecard", () => {
  it("converts exact minutes to hundredths matching Excel", () => {
    // 1258 min = 20.9666... -> 20.97 (2097)
    const days1: TimecardDayDraft[] = [
      { workDate: "2026-01-01", timeIn: "8:00A", timeOut: "6:29P", deductLunch: true, lunchOverridden: false, notes: "" }, // 599
      { workDate: "2026-01-02", timeIn: "8:00A", timeOut: "7:29P", deductLunch: true, lunchOverridden: false, notes: "" }, // 659
    ];
    expect(summarizeTimecard(days1).totalMinutes).toBe(1258);
    expect(summarizeTimecard(days1).totalHundredths).toBe(2097);

    // 1670 min = 27.8333... -> 27.83 (2783)
    const days2: TimecardDayDraft[] = [
      { workDate: "2026-01-01", timeIn: "8:00A", timeOut: "10:00P", deductLunch: true, lunchOverridden: false, notes: "" }, // 810
      { workDate: "2026-01-02", timeIn: "8:00A", timeOut: "10:50P", deductLunch: true, lunchOverridden: false, notes: "" }, // 860
    ];
    expect(summarizeTimecard(days2).totalMinutes).toBe(1670);
    expect(summarizeTimecard(days2).totalHundredths).toBe(2783);
  });

  it("auto-splits weekly hours over 40 into overtime", () => {
    // 5 days * 8.5 hours (510 min) = 2550 min = 42.50 hours
    const days: TimecardDayDraft[] = [1, 2, 3, 4, 5].map((d) => ({
      workDate: `2026-08-0${d}`,
      timeIn: "8:00A",
      timeOut: "5:00P",
      deductLunch: true,
      lunchOverridden: false,
      notes: "",
    }));
    const s = summarizeTimecard(days);
    expect(s.totalMinutes).toBe(2550);
    expect(s.totalHundredths).toBe(4250);
    expect(s.regularHundredths).toBe(4000);
    expect(s.overtimeHundredths).toBe(250);
  });

  it("evaluates FLSA overtime per 7-day workweek for biweekly periods", () => {
    // Week 1 (Aug 2–6): 5 days * 7h = 35h; Week 2 (Aug 9–13): 5 days * 7h = 35h
    const evenBiweekly: TimecardDayDraft[] = [
      "2026-08-02",
      "2026-08-03",
      "2026-08-04",
      "2026-08-05",
      "2026-08-06",
      "2026-08-09",
      "2026-08-10",
      "2026-08-11",
      "2026-08-12",
      "2026-08-13",
    ].map((workDate) => ({
      workDate,
      timeIn: "8:00A",
      timeOut: "3:30P",
      deductLunch: true,
      lunchOverridden: false,
      notes: "",
    }));
    const even = summarizeTimecard(evenBiweekly);
    expect(even.totalHundredths).toBe(7000);
    expect(even.regularHundredths).toBe(7000);
    expect(even.overtimeHundredths).toBe(0);

    // Week 1: 42h (40 reg + 2 OT); Week 2: 38h (38 reg + 0 OT) => 78 reg + 2 OT
    const unevenBiweekly: TimecardDayDraft[] = [
      // Week 1: 4 days * 8.5h (34h) + 1 day * 8h (8h) = 42h
      { workDate: "2026-08-02", timeIn: "8:00A", timeOut: "5:00P", deductLunch: true, lunchOverridden: false, notes: "" },
      { workDate: "2026-08-03", timeIn: "8:00A", timeOut: "5:00P", deductLunch: true, lunchOverridden: false, notes: "" },
      { workDate: "2026-08-04", timeIn: "8:00A", timeOut: "5:00P", deductLunch: true, lunchOverridden: false, notes: "" },
      { workDate: "2026-08-05", timeIn: "8:00A", timeOut: "5:00P", deductLunch: true, lunchOverridden: false, notes: "" },
      { workDate: "2026-08-06", timeIn: "8:00A", timeOut: "4:30P", deductLunch: true, lunchOverridden: false, notes: "" },
      // Week 2: 4 days * 8h (32h) + 1 day * 6h (6h) = 38h
      { workDate: "2026-08-09", timeIn: "8:00A", timeOut: "4:30P", deductLunch: true, lunchOverridden: false, notes: "" },
      { workDate: "2026-08-10", timeIn: "8:00A", timeOut: "4:30P", deductLunch: true, lunchOverridden: false, notes: "" },
      { workDate: "2026-08-11", timeIn: "8:00A", timeOut: "4:30P", deductLunch: true, lunchOverridden: false, notes: "" },
      { workDate: "2026-08-12", timeIn: "8:00A", timeOut: "4:30P", deductLunch: true, lunchOverridden: false, notes: "" },
      { workDate: "2026-08-13", timeIn: "8:00A", timeOut: "2:30P", deductLunch: true, lunchOverridden: false, notes: "" },
    ];
    const uneven = summarizeTimecard(unevenBiweekly);
    expect(uneven.totalHundredths).toBe(8000);
    expect(uneven.regularHundredths).toBe(7800);
    expect(uneven.overtimeHundredths).toBe(200);
  });
});

describe("enumeratePeriodDates", () => {
  it("lists inclusive period dates", () => {
    expect(enumeratePeriodDates("2026-08-16", "2026-08-22")).toEqual([
      "2026-08-16",
      "2026-08-17",
      "2026-08-18",
      "2026-08-19",
      "2026-08-20",
      "2026-08-21",
      "2026-08-22",
    ]);
  });
});
