import { describe, expect, it } from "vitest";
import {
  chartSummary,
  ladderKey,
  ladderMatches,
  ladderQuery,
  parseLadderSelection,
} from "../profile-ladders";
import type { MyMatch } from "../my-matches";

const row = (over: Partial<MyMatch>): MyMatch => ({
  id: "x",
  source: "pt",
  playedAt: "2026-12-01T10:00:00Z",
  won: true,
  isDoubles: false,
  opponents: [],
  partner: null,
  tournament: null,
  sets: [],
  note: null,
  ptDelta: null,
  ltDelta: null,
  ...over,
});

describe("parseLadderSelection", () => {
  it("defaults to PlayTennis singles", () => {
    expect(parseLadderSelection(null, undefined, true)).toEqual({
      ladder: "pt",
      discipline: "singles",
    });
    expect(parseLadderSelection("zzz", "mixed", true)).toEqual({
      ladder: "pt",
      discipline: "singles",
    });
  });

  it("selects LT only for a linked account", () => {
    expect(parseLadderSelection("lt", "doubles", true)).toEqual({
      ladder: "lt",
      discipline: "doubles",
    });
    expect(parseLadderSelection("lt", "doubles", false)).toEqual({
      ladder: "pt",
      discipline: "doubles",
    });
  });

  it("builds the key", () => {
    expect(ladderKey({ ladder: "lt", discipline: "singles" })).toBe("lt-singles");
  });
});

describe("ladderQuery", () => {
  it("omits defaults and keeps other params", () => {
    expect(ladderQuery("?r=lt&d=doubles", { ladder: "pt", discipline: "singles" })).toBe("");
    expect(ladderQuery("foo=1", { ladder: "lt", discipline: "singles" })).toBe("?foo=1&r=lt");
    expect(ladderQuery("", { ladder: "pt", discipline: "doubles" })).toBe("?d=doubles");
  });
});

describe("ladderMatches", () => {
  const pt = [row({ id: "p1", ptDelta: 5 }), row({ id: "p2", isDoubles: true, ptDelta: -3 })];
  const lt = [
    row({ id: "l1", source: "lt", ltDelta: 9, ptDelta: 4 }),
    row({ id: "l2", source: "lt", ltDelta: -2 }),
    row({ id: "l3", source: "lt", isDoubles: true, ltDelta: 1, ptDelta: 2 }),
  ];

  it("PT singles: our matches + league matches with a PT change", () => {
    expect(ladderMatches({ ladder: "pt", discipline: "singles" }, pt, lt).map((m) => m.id)).toEqual(
      ["p1", "l1"],
    );
  });

  it("PT doubles", () => {
    expect(ladderMatches({ ladder: "pt", discipline: "doubles" }, pt, lt).map((m) => m.id)).toEqual(
      ["p2", "l3"],
    );
  });

  it("LT: league matches of the discipline only", () => {
    expect(ladderMatches({ ladder: "lt", discipline: "singles" }, pt, lt).map((m) => m.id)).toEqual(
      ["l1", "l2"],
    );
  });
});

describe("chartSummary", () => {
  const now = Date.parse("2026-12-05T12:00:00Z");

  it("sorts oldest first and measures from the last point before the window", () => {
    const s = chartSummary(
      [
        { at: "2026-12-04T00:00:00Z", elo: 1520 },
        { at: "2026-10-01T00:00:00Z", elo: 1500 },
        { at: "2026-11-20T00:00:00Z", elo: 1490 },
      ],
      now,
    );
    expect(s.values).toEqual([1500, 1490, 1520]);
    expect(s.delta).toBe(20);
  });

  it("uses the first in-window point's previous rating when history is short", () => {
    expect(
      chartSummary(
        [
          { at: "2026-11-30T00:00:00Z", elo: 1510, before: 1500 },
          { at: "2026-12-03T00:00:00Z", elo: 1495, before: 1510 },
        ],
        now,
      ).delta,
    ).toBe(-5);
  });

  it("is zero without recent points or data", () => {
    expect(chartSummary([{ at: "2026-01-01T00:00:00Z", elo: 1400 }], now).delta).toBe(0);
    expect(chartSummary([], now)).toEqual({ values: [], delta: 0 });
  });
});
