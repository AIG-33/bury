import { describe, expect, it } from "vitest";
import { formatCalendarDate, formatDateRange, formatShortDateRange } from "./format";

// ICU puts thin / narrow no-break spaces around range dashes.
const plain = (s: string) => s.replace(/\s/gu, " ");

describe("formatCalendarDate", () => {
  it("formats a plain date per locale, without the ru « г.» suffix", () => {
    expect(formatCalendarDate("2026-12-22", "ru")).toBe("22 дек. 2026");
    expect(formatCalendarDate("2026-12-22", "en")).toBe("Dec 22, 2026");
  });

  it("keeps the calendar day of a deadline timestamp", () => {
    expect(formatCalendarDate("2026-12-22T00:00:00+00:00", "ru")).toBe("22 дек. 2026");
    // 23:59:59Z is already the next day in Minsk — the picked day must win.
    expect(formatCalendarDate("2026-12-22T23:59:59Z", "en")).toBe("Dec 22, 2026");
  });

  it("returns unparseable input unchanged", () => {
    expect(formatCalendarDate("soon", "ru")).toBe("soon");
  });
});

describe("formatDateRange", () => {
  it("collapses to one day when the end is missing or equal", () => {
    expect(formatDateRange("2026-12-26", null, "ru")).toBe("26 дек. 2026");
    expect(formatDateRange("2026-12-26", "2026-12-26", "en")).toBe("Dec 26, 2026");
  });

  it("formats a multi-day range compactly", () => {
    expect(formatDateRange("2026-12-26", "2026-12-28", "ru")).toBe("26–28 дек. 2026");
    expect(plain(formatDateRange("2026-12-26", "2026-12-28", "en"))).toBe("Dec 26 – 28, 2026");
  });

  it("spells out both years across a year boundary", () => {
    expect(plain(formatDateRange("2026-12-30", "2027-01-02", "en"))).toBe(
      "Dec 30, 2026 – Jan 2, 2027",
    );
  });
});

describe("formatShortDateRange", () => {
  it("drops the year and collapses same-month ranges", () => {
    expect(formatShortDateRange("2026-12-05", "2026-12-14", "ru")).toBe("5–14 дек.");
    expect(formatShortDateRange("2026-12-28", null, "ru")).toBe("28 дек.");
    expect(formatShortDateRange("2026-12-28", "2027-01-03", "en")).toBe("Dec 28 – Jan 3");
  });
});
