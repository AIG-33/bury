import { describe, expect, it } from "vitest";
import { lastEloMove, ltLastMove, ltMoveRow } from "../last-move";

describe("lastEloMove", () => {
  it("returns null without match changes", () => {
    expect(lastEloMove([])).toBeNull();
    expect(lastEloMove([{ delta: 10, at: "2026-12-01T00:00:00Z", fromMatch: false }])).toBeNull();
    expect(lastEloMove([{ delta: null, at: "2026-12-01T00:00:00Z", fromMatch: true }])).toBeNull();
  });

  it("picks the newest match change regardless of input order", () => {
    const move = lastEloMove([
      { delta: 12, at: "2026-12-03T10:00:00Z", fromMatch: true },
      { delta: -7, at: "2026-12-04T10:00:00Z", fromMatch: true },
      { delta: 30, at: "2026-12-05T10:00:00Z", fromMatch: false },
      { delta: 5, at: "2026-12-01T10:00:00Z", fromMatch: true },
    ]);
    expect(move).toEqual({ delta: -7, at: "2026-12-04T10:00:00Z", trend: "down" });
  });

  it("classifies trends", () => {
    const at = "2026-12-04T10:00:00Z";
    expect(lastEloMove([{ delta: 16, at, fromMatch: true }])?.trend).toBe("up");
    expect(lastEloMove([{ delta: 0, at, fromMatch: true }])?.trend).toBe("flat");
  });

  it("counts only attributed league rows: a snapshot move includes league recalculations", () => {
    expect(ltMoveRow({ delta: 9, observed_at: "x", source: "match" }).fromMatch).toBe(true);
    expect(ltMoveRow({ delta: -12, observed_at: "x", source: "snapshot" }).fromMatch).toBe(false);
  });
});

describe("ltLastMove", () => {
  const rows = [
    { delta: 22, observed_at: "2026-12-04T08:39:00Z", source: "match" as const },
    { delta: -12, observed_at: "2026-12-05T21:15:00Z", source: "snapshot" as const },
  ];

  it("shows the league's own «after the last match» number when read", () => {
    expect(ltLastMove(-5, "2026-12-06T18:16:00Z", rows)).toEqual({
      delta: -5,
      at: "2026-12-06T18:16:00Z",
      trend: "down",
    });
  });

  it("falls back to the newest attributed match, never a snapshot move", () => {
    expect(ltLastMove(null, "2026-12-06T18:16:00Z", rows)?.delta).toBe(22);
    expect(ltLastMove(undefined, null, [rows[1]])).toBeNull();
  });
});
