import { describe, expect, it } from "vitest";
import type { FeedMatch, FeedPlayer } from "@/lib/matches/feed";
import {
  chartMatchInfo,
  ltPointInfo,
  ltPointMatchIds,
  PERIOD_MATCH_LIMIT,
  ptPointInfo,
  ptPointMatchIds,
  type LtChartPoint,
  type PtChartPoint,
} from "@/lib/rating/chart-points";
import { applyHistoryRatings, applyMyMatchRatings, matchRatings } from "@/lib/rating/at-match";

const p = (over: Partial<FeedPlayer>): FeedPlayer => ({
  name: "X",
  ourId: null,
  avatarUrl: null,
  externalUrl: null,
  ltId: null,
  eloDelta: null,
  eloBefore: null,
  ltEloDelta: null,
  ltEloBefore: null,
  ...over,
});

const match = (over: Partial<FeedMatch>): FeedMatch => ({
  id: "m1",
  source: "playtennis",
  status: "played",
  eventAt: "2026-12-01T10:00:00Z",
  sortAt: null,
  timeTbd: false,
  isDoubles: false,
  sets: [
    { p1: 6, p2: 4 },
    { p1: 3, p2: 6 },
  ],
  scoreNote: null,
  winnerSide: 2,
  walkover: false,
  retired: false,
  dsq: false,
  sides: [
    [p({ name: "Opp", ourId: "o", eloBefore: 1480 })],
    [p({ name: "Me", ourId: "me", eloBefore: 1513, eloDelta: 12 })],
  ],
  tournament: { name: "Cup", href: "/tournaments/t" },
  roundCode: null,
  city: null,
  ...over,
});

describe("chartMatchInfo", () => {
  it("reads the match from the viewer's side: result, score viewer first, ratings", () => {
    expect(chartMatchInfo(match({}), { ourId: "me" }, "pt")).toEqual({
      id: "m1",
      source: "pt",
      playedAt: "2026-12-01T10:00:00Z",
      won: true,
      opponents: [{ name: "Opp", elo: 1480 }],
      partner: null,
      score: "4:6 6:3",
      event: "Cup",
      walkover: false,
      before: 1513,
    });
  });

  it("uses the league ladder for LT charts and finds the viewer by LT id", () => {
    const lt = match({
      source: "liga_tennisa",
      isDoubles: true,
      winnerSide: 1,
      sides: [
        [
          p({ name: "Me", ltId: "10", ltEloBefore: 1600 }),
          p({ name: "Mate", ltId: "11", ltEloBefore: 1550 }),
        ],
        [p({ name: "A", ltId: "20", ltEloBefore: 1590 }), p({ name: "B", ltId: "21" })],
      ],
    });
    const info = chartMatchInfo(lt, { ltId: "10" }, "lt");
    expect(info).toMatchObject({
      source: "lt",
      won: true,
      before: 1600,
      partner: { name: "Mate", elo: 1550 },
      opponents: [
        { name: "A", elo: 1590 },
        { name: "B", elo: null },
      ],
      score: "6:4 3:6",
    });
  });

  it("is null when the viewer did not play", () => {
    expect(chartMatchInfo(match({}), { ourId: "nobody" }, "pt")).toBeNull();
  });
});

describe("ptPointInfo", () => {
  const points: PtChartPoint[] = [
    { id: "h0", reason: "onboarding", match_id: null, source: "playtennis" },
    { id: "h1", reason: "match", match_id: "m1", source: "playtennis" },
    {
      id: "h2",
      reason: "match",
      match_id: null,
      external_match_id: "e1",
      source: "liga_tennisa",
    },
    { id: "h3", reason: "match", match_id: null, source: "playtennis" },
    { id: "h4", reason: "match", match_id: "gone", source: "playtennis" },
  ];

  it("collects both sources' match ids", () => {
    expect(ptPointMatchIds(points)).toEqual(["m1", "e1", "gone"]);
  });

  it("maps match rows to their match and explains the rest", () => {
    const feed = new Map([
      ["m1", match({})],
      ["e1", match({ id: "e1", source: "liga_tennisa" })],
    ]);
    const out = ptPointInfo(points, feed, { ourId: "me" });
    expect(out.h0).toEqual({ kind: "none", note: "no_match" });
    expect(out.h1.kind).toBe("match");
    expect(out.h2).toMatchObject({ kind: "match", matches: [{ id: "e1", source: "lt" }] });
    expect(out.h3).toEqual({ kind: "none", note: "deleted" });
    expect(out.h4).toEqual({ kind: "none", note: "not_found" });
  });
});

describe("ltPointInfo", () => {
  const points: LtChartPoint[] = [
    { id: "s-0", at: "2026-12-04T08:00:00Z", source: "snapshot", matchId: null, delta: null },
    { id: "s-1", at: "2026-12-05T08:00:00Z", source: "match", matchId: "a", delta: 8 },
    { id: "s-2", at: "2026-12-07T08:00:00Z", source: "snapshot", matchId: null, delta: -3 },
    { id: "s-3", at: "2026-12-08T08:00:00Z", source: "snapshot", matchId: null, delta: 5 },
  ];
  const window = [
    { id: "a", playedAt: "2026-12-04T15:00:00Z", played: true },
    { id: "b", playedAt: "2026-12-06T10:00:00Z", played: true },
    { id: "c", playedAt: "2026-12-06T12:00:00Z", played: true },
    { id: "wo", playedAt: "2026-12-06T13:00:00Z", played: false },
  ];

  it("picks the attributed match or the played matches of the snapshot window", () => {
    expect(ltPointMatchIds(points, window)).toEqual({
      "s-1": ["a"],
      "s-2": ["c", "b"],
      "s-3": [],
    });
  });

  it("caps the window list", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({
      id: `x${i}`,
      playedAt: `2026-12-06T0${i}:00:00Z`,
      played: true,
    }));
    expect(ltPointMatchIds(points, many)["s-2"]).toHaveLength(PERIOD_MATCH_LIMIT);
  });

  it("labels baseline, period and unattributed points", () => {
    const ids = ltPointMatchIds(points, window);
    const feed = new Map(
      ["a", "b", "c"].map((id) => [
        id,
        match({
          id,
          source: "liga_tennisa",
          sides: [[p({ name: "Me", ltId: "10" })], [p({ name: "Opp", ltId: "20" })]],
        }),
      ]),
    );
    const out = ltPointInfo(points, ids, feed, { ltId: "10" });
    expect(out["s-0"]).toEqual({ kind: "none", note: "baseline" });
    expect(out["s-1"]).toMatchObject({ kind: "match", matches: [{ id: "a" }] });
    expect(out["s-2"]).toMatchObject({ kind: "period", matches: [{ id: "c" }, { id: "b" }] });
    expect(out["s-3"]).toEqual({ kind: "none", note: "unattributed" });
  });
});

describe("ratings at match time for own lists", () => {
  const feed = new Map([["m1", match({})]]);

  it("reads the viewer, partner and opponents on both ladders", () => {
    expect(matchRatings(feed.get("m1"), { ourId: "me" })).toEqual({
      me: { pt: 1513, lt: null },
      partner: null,
      opponents: [{ pt: 1480, lt: null }],
    });
    expect(matchRatings(undefined, { ourId: "me" })).toBeNull();
  });

  it("fills history rows of one ladder", () => {
    const rows = [
      { id: "m1", opponents: [{ name: "Opp", href: null }], before: null },
      { id: "nope", opponents: [{ name: "Z", href: null }], before: 1000 },
    ];
    const [a, b] = applyHistoryRatings(rows, feed, { ourId: "me" }, "pt");
    expect(a).toMatchObject({ before: 1513, opponents: [{ name: "Opp", elo: 1480 }] });
    expect(b).toBe(rows[1]);
  });

  it("fills profile rows with both of the viewer's ratings", () => {
    const [row] = applyMyMatchRatings(
      [{ id: "m1", source: "pt" as const, opponents: [{ name: "Opp", href: null }] }],
      feed,
      { ourId: "me" },
    );
    expect(row).toMatchObject({ ptBefore: 1513, ltBefore: null, opponents: [{ elo: 1480 }] });
  });
});
