import { describe, expect, it } from "vitest";
import { parseOcrResponseJson } from "./timecardOcr";

describe("parseOcrResponseJson", () => {
  const periodDates = [
    "2026-08-16",
    "2026-08-17",
    "2026-08-18",
    "2026-08-19",
    "2026-08-20",
    "2026-08-21",
    "2026-08-22",
  ];

  it("parses markdown-fenced JSON and maps day numbers to period dates", () => {
    const raw = "```json\n" + JSON.stringify({
      entries: [
        { day: 16, in: "8:04A", out: "3:31P", warning: null },
        { day: 20, in: "7:59A", out: "", warning: "Double-stamped and missing OUT" },
        { day: 28, in: "8:01A", out: "3:33P", warning: null }, // outside period -> ignored
      ],
    }) + "\n```";

    const rows = parseOcrResponseJson(raw, periodDates);
    expect(rows).toEqual([
      {
        workDate: "2026-08-16",
        timeIn: "8:04 AM",
        timeOut: "3:31 PM",
        warning: null,
      },
      {
        workDate: "2026-08-20",
        timeIn: "7:59 AM",
        timeOut: "",
        warning: "Double-stamped and missing OUT",
      },
    ]);
  });

  it("accepts plain array responses with ISO dates", () => {
    const raw = JSON.stringify([
      { date: "2026-08-21", timeIn: "08:07", timeOut: "15:30" },
    ]);
    const rows = parseOcrResponseJson(raw, periodDates);
    expect(rows).toEqual([
      {
        workDate: "2026-08-21",
        timeIn: "8:07 AM",
        timeOut: "3:30 PM",
        warning: null,
      },
    ]);
  });
});
