import { describe, expect, it } from "vitest";
import { lastEloMove, ltMoveRow } from "../last-move";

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

  it("treats a league snapshot with a delta as LT's last-match change", () => {
    expect(ltMoveRow({ delta: 9, observed_at: "x", source: "snapshot" }).fromMatch).toBe(true);
    expect(ltMoveRow({ delta: null, observed_at: "x", source: "snapshot" }).fromMatch).toBe(false);
  });
});
