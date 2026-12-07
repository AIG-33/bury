import { describe, expect, it } from "vitest";
import {
  attributeLeagueDiff,
  buildLtEloSeries,
  decideLtElo,
  eloObservedBefore,
  latestResult,
  freshResults,
  ltRecord,
  parseLtPlayerElo,
  pickLtEloRefresh,
  verifiedLastMatch,
  type LtResultCandidate,
} from "../lt-elo";
import { stampResultSeen, type ExternalMatchRowUpsert } from "../liga-tennisa-results";

const page = (props: Record<string, unknown>) => ({ pageProps: { player: {}, ...props } });

describe("parseLtPlayerElo", () => {
  it("reads only the rating numbers and drops everything else", () => {
    const parsed = parseLtPlayerElo(
      page({
        player: { phone: "+375…", email: "x@y", date_of_birth: "1990-01-01" },
        eloPoints: 1433,
        doublesEloPoints: 1533,
        positionRanking: 60,
        positionRankingDoubles: 13,
        differenceElo: -14,
        differenceDoublesElo: -1,
      }),
    );
    expect(parsed).toEqual({
      singles: { elo: 1433, diff: -14, rank: 60 },
      doubles: { elo: 1533, diff: -1, rank: 13 },
    });
    expect(JSON.stringify(parsed)).not.toMatch(/phone|email|birth/u);
  });

  it("missing differenceElo (no recent match) → null; |change| ≥ 100 is hidden like on the league site", () => {
    const parsed = parseLtPlayerElo(
      page({ eloPoints: 1072, doublesEloPoints: 1072, differenceDoublesElo: -126 }),
    );
    expect(parsed?.singles.diff).toBeNull();
    expect(parsed?.doubles.diff).toBeNull();
  });

  it("unknown shape → null", () => {
    expect(parseLtPlayerElo({})).toBeNull();
    expect(parseLtPlayerElo(page({}))).toBeNull();
  });
});

const T0 = "2026-12-03T12:00:00.000Z";
const cand = (over: Partial<LtResultCandidate> = {}): LtResultCandidate => ({
  matchId: "m1",
  discipline: "singles",
  seenAt: "2026-12-04T06:15:00.000Z",
  playedAt: "2026-12-04T05:20:00.000Z",
  walkover: false,
  ...over,
});

describe("decideLtElo — one-result rule", () => {
  const base = { prev: { elo: 1100, since: T0 }, discipline: "singles" as const };

  it("Elo moved, exactly one fresh result, league diff matches → attributed to the match", () => {
    expect(
      decideLtElo({ ...base, reading: { elo: 1107, diff: 7, rank: 1 }, candidates: [cand()] }),
    ).toEqual({ kind: "match", elo: 1107, delta: 7, matchId: "m1" });
  });

  it("tolerates ±1 rounding between the snapshot move and the league diff", () => {
    const d = decideLtElo({
      ...base,
      reading: { elo: 1108, diff: 7, rank: 1 },
      candidates: [cand()],
    });
    expect(d).toMatchObject({ kind: "match", delta: 7 });
  });

  it("two fresh results → plain snapshot with the observed move", () => {
    expect(
      decideLtElo({
        ...base,
        reading: { elo: 1110, diff: 4, rank: 1 },
        candidates: [cand(), cand({ matchId: "m2" })],
      }),
    ).toEqual({ kind: "snapshot", elo: 1110, delta: 10 });
  });

  it("diff disagrees with the move (a result we do not mirror) → snapshot", () => {
    expect(
      decideLtElo({ ...base, reading: { elo: 1120, diff: 7, rank: 1 }, candidates: [cand()] }),
    ).toMatchObject({ kind: "snapshot", delta: 20 });
  });

  it("no fresh result at all → snapshot", () => {
    expect(
      decideLtElo({ ...base, reading: { elo: 1093, diff: -7, rank: 1 }, candidates: [] }),
    ).toMatchObject({ kind: "snapshot", delta: -7 });
  });

  it("Elo not recalculated yet → unchanged (the result stays pending)", () => {
    expect(
      decideLtElo({ ...base, reading: { elo: 1100, diff: 3, rank: 1 }, candidates: [cand()] }),
    ).toEqual({ kind: "unchanged" });
  });

  it("W/O, other discipline and results seen before the snapshot are not candidates", () => {
    const candidates = [
      cand({ walkover: true }),
      cand({ matchId: "d", discipline: "doubles" }),
      cand({ matchId: "old", seenAt: "2026-12-03T11:00:00.000Z" }),
    ];
    expect(freshResults(candidates, "singles", T0)).toEqual([]);
    expect(
      decideLtElo({ ...base, reading: { elo: 1107, diff: 7, rank: 1 }, candidates }),
    ).toMatchObject({ kind: "snapshot" });
  });

  it("archive backfill (result synced weeks after it was played) is not a candidate", () => {
    expect(freshResults([cand({ playedAt: "2026-10-01T10:00:00.000Z" })], "singles", T0)).toEqual(
      [],
    );
  });

  it("doubles are decided on the doubles numbers and doubles results", () => {
    expect(
      decideLtElo({
        prev: { elo: 1500, since: T0 },
        discipline: "doubles",
        reading: { elo: 1491, diff: -9, rank: 20 },
        candidates: [cand({ matchId: "s" }), cand({ matchId: "d", discipline: "doubles" })],
      }),
    ).toEqual({ kind: "match", elo: 1491, delta: -9, matchId: "d" });
  });

  it("first observation is a baseline; diff goes to the verified last match only", () => {
    const reading = { elo: 1054, diff: -5, rank: 300 };
    const prev = { elo: null, since: null };
    expect(
      decideLtElo({ prev, reading, discipline: "singles", candidates: [], lastMatchId: "m9" }),
    ).toEqual({ kind: "baseline", elo: 1054, delta: -5, matchId: "m9" });
    expect(decideLtElo({ prev, reading, discipline: "singles", candidates: [] })).toEqual({
      kind: "baseline",
      elo: 1054,
      delta: null,
      matchId: null,
    });
  });

  it("no Elo on the page → nothing to record", () => {
    expect(
      decideLtElo({ ...base, reading: { elo: null, diff: null, rank: null }, candidates: [] }),
    ).toEqual({ kind: "none" });
  });
});

describe("verifiedLastMatch", () => {
  const now = Date.parse("2026-12-04T12:00:00.000Z");
  const ours = [
    {
      id: "a",
      externalId: "39776",
      discipline: "singles" as const,
      playedAt: "2026-12-03T08:30:00.000Z",
      walkover: false,
    },
    {
      id: "b",
      externalId: "39498",
      discipline: "singles" as const,
      playedAt: "2026-11-28T15:00:00.000Z",
      walkover: false,
    },
    {
      id: "c",
      externalId: "39584",
      discipline: "doubles" as const,
      playedAt: "2026-11-29T12:00:00.000Z",
      walkover: false,
    },
  ];
  const league = [
    { externalId: "39776", discipline: "singles" as const, time: "2026-12-03T08:30:00.000Z" },
    { externalId: "39584", discipline: "doubles" as const, time: "2026-11-29T12:00:00.000Z" },
    { externalId: "1", discipline: "singles" as const, time: null },
  ];

  it("our latest = league latest → that match", () => {
    expect(verifiedLastMatch({ ours, league, discipline: "singles", now })).toBe("a");
    expect(verifiedLastMatch({ ours, league, discipline: "doubles", now })).toBe("c");
  });

  it("league has a later match we do not mirror → null", () => {
    const more = [
      ...league,
      { externalId: "40000", discipline: "singles" as const, time: "2026-12-04T05:00:00.000Z" },
    ];
    expect(verifiedLastMatch({ ours, league: more, discipline: "singles", now })).toBeNull();
  });

  it("too fresh to be rated yet, or a W/O → null", () => {
    expect(
      verifiedLastMatch({
        ours,
        league,
        discipline: "singles",
        now: Date.parse("2026-12-03T10:00:00.000Z"),
      }),
    ).toBeNull();
    const wo = ours.map((m) => (m.id === "a" ? { ...m, walkover: true } : m));
    expect(verifiedLastMatch({ ours: wo, league, discipline: "singles", now })).toBeNull();
  });
});

describe("pickLtEloRefresh", () => {
  const now = Date.parse("2026-12-04T12:00:00.000Z");
  it("pending first, then never read, then stalest; fresh ones skipped; limit respected", () => {
    const rows = [
      { id: "fresh", checkedAt: "2026-12-04T11:00:00.000Z", pending: false },
      { id: "old", checkedAt: "2026-12-01T00:00:00.000Z", pending: false },
      { id: "never", checkedAt: null, pending: false },
      { id: "older", checkedAt: "2026-11-30T00:00:00.000Z", pending: false },
      { id: "pend", checkedAt: "2026-12-04T11:30:00.000Z", pending: true },
    ];
    expect(pickLtEloRefresh(rows, { limit: 10, now, staleHours: 20 })).toEqual([
      "pend",
      "never",
      "older",
      "old",
    ]);
    expect(pickLtEloRefresh(rows, { limit: 2, now, staleHours: 20 })).toEqual(["pend", "never"]);
  });
});

describe("buildLtEloSeries / ltRecord", () => {
  it("splits by discipline, oldest first", () => {
    const s = buildLtEloSeries([
      {
        discipline: "singles",
        elo_after: 1107,
        delta: 7,
        observed_at: "2026-12-05T00:00:00Z",
        source: "match",
        external_match_id: "m",
      },
      {
        discipline: "singles",
        elo_after: 1100,
        delta: null,
        observed_at: "2026-12-04T00:00:00Z",
        source: "snapshot",
        external_match_id: null,
      },
      {
        discipline: "doubles",
        elo_after: 1200,
        delta: null,
        observed_at: "2026-12-04T00:00:00Z",
        source: "snapshot",
        external_match_id: null,
      },
    ]);
    expect(s.singles.map((p) => p.elo)).toEqual([1100, 1107]);
    expect(s.doubles).toHaveLength(1);
  });

  it("counts wins/losses, W/O apart, unplayed ignored", () => {
    expect(
      ltRecord([
        { side: 1, winnerSide: 1, walkover: false },
        { side: 2, winnerSide: 1, walkover: false },
        { side: 1, winnerSide: 1, walkover: true },
        { side: 1, winnerSide: null, walkover: false },
      ]),
    ).toEqual({ wins: 1, losses: 1, walkovers: 1 });
  });
});

describe("stampResultSeen", () => {
  const row = (over: Partial<ExternalMatchRowUpsert>): ExternalMatchRowUpsert => ({
    source: "liga_tennisa",
    external_id: "1",
    external_tournament_id: "t",
    round: "final",
    stage_index: null,
    position: null,
    played_at: null,
    side1_player1_id: "a",
    side1_player2_id: null,
    side2_player1_id: "b",
    side2_player2_id: null,
    score_text: null,
    score: null,
    winner_side: null,
    ...over,
  });
  const NOW = "2026-12-04T09:00:00.000Z";

  it("stamps a result appearing for the first time, keeps an existing stamp, none without a result", () => {
    const scored = {
      winner_side: 1 as const,
      score: { sets: [{ p1: 6, p2: 3 }], walkover: false, retired: false },
    };
    const out = stampResultSeen(
      [
        row({ external_id: "new", ...scored }),
        row({ external_id: "sched", ...scored }),
        row({ external_id: "kept", ...scored }),
        row({ external_id: "empty" }),
        row({ external_id: "legacy", ...scored }),
      ],
      [
        row({ external_id: "sched" }),
        { ...row({ external_id: "kept", ...scored }), result_seen_at: "2026-12-04T06:00:00.000Z" },
        row({ external_id: "legacy", winner_side: 2 }),
      ],
      NOW,
    );
    expect(out.map((r) => [r.external_id, r.result_seen_at])).toEqual([
      ["new", NOW],
      ["sched", NOW],
      ["kept", "2026-12-04T06:00:00.000Z"],
      ["empty", null],
      ["legacy", null],
    ]);
  });
});

describe("attributeLeagueDiff", () => {
  // Real case (player 2220): 1722 before the loss to 1956 on 2026-12-05, 1710
  // after, while the league shows −5 for that match — it also moved the
  // rating by −7 on its own.
  const kirovskyLoss = {
    matchId: "m-kirovsky",
    playedAt: "2026-12-05T17:00:00Z",
    seenAt: "2026-12-05T21:15:36Z",
    won: false,
    walkover: false,
  };
  const base = {
    reading: { elo: 1710, diff: -5, rank: 30 },
    latest: kirovskyLoss,
    alreadyAttributed: false,
    eloBefore: 1722,
    previousDelta: 22,
  };

  it("gives the league diff to the latest result although the move differs", () => {
    expect(attributeLeagueDiff(base)).toEqual({ matchId: "m-kirovsky", delta: -5 });
  });

  it("works for the winner too (not zero-sum: +10 against −5)", () => {
    expect(
      attributeLeagueDiff({
        ...base,
        reading: { elo: 1693, diff: 10, rank: 19 },
        latest: { ...kirovskyLoss, won: true },
        eloBefore: 1671,
        previousDelta: 18,
      }),
    ).toEqual({ matchId: "m-kirovsky", delta: 10 });
  });

  it("refuses a diff whose sign contradicts the result", () => {
    expect(attributeLeagueDiff({ ...base, reading: { ...base.reading, diff: 7 } })).toBeNull();
  });

  it("refuses when the league has not visibly rated anything since the result", () => {
    expect(attributeLeagueDiff({ ...base, eloBefore: 1710 })).toBeNull();
    expect(attributeLeagueDiff({ ...base, eloBefore: null })).toBeNull();
  });

  it("refuses the previous match's diff still on display, unless the move confirms it", () => {
    expect(attributeLeagueDiff({ ...base, previousDelta: -5 })).toBeNull();
    expect(attributeLeagueDiff({ ...base, previousDelta: -5, eloBefore: 1715 })).toEqual({
      matchId: "m-kirovsky",
      delta: -5,
    });
  });

  it("skips attributed, walkover, unknown-result and diff-less matches", () => {
    expect(attributeLeagueDiff({ ...base, alreadyAttributed: true })).toBeNull();
    expect(
      attributeLeagueDiff({ ...base, latest: { ...kirovskyLoss, walkover: true } }),
    ).toBeNull();
    expect(attributeLeagueDiff({ ...base, latest: { ...kirovskyLoss, won: null } })).toBeNull();
    expect(attributeLeagueDiff({ ...base, reading: { ...base.reading, diff: null } })).toBeNull();
    expect(attributeLeagueDiff({ ...base, reading: { ...base.reading, diff: 0 } })).toBeNull();
    expect(attributeLeagueDiff({ ...base, latest: null })).toBeNull();
  });
});

describe("eloObservedBefore", () => {
  const rows = [
    { elo_after: 1703, observed_at: "2026-12-04T08:39:19Z" },
    { elo_after: 1722, observed_at: "2026-12-04T21:15:41Z" },
    { elo_after: 1710, observed_at: "2026-12-05T21:15:43Z" },
  ];

  it("returns the value in force right before the moment, in any input order", () => {
    expect(eloObservedBefore([...rows].reverse(), "2026-12-05T21:15:36Z")).toBe(1722);
    expect(eloObservedBefore(rows, "2026-12-04T21:15:35Z")).toBe(1703);
  });

  it("is null without an earlier observation or a moment", () => {
    expect(eloObservedBefore(rows, "2026-12-01T00:00:00Z")).toBeNull();
    expect(eloObservedBefore(rows, null)).toBeNull();
  });
});

describe("latestResult", () => {
  it("orders by play time, then by when the result was seen; undated rows sink", () => {
    const rows = [
      { id: "a", playedAt: "2026-12-04T18:00:00Z", seenAt: "2026-12-04T21:15:00Z" },
      { id: "b", playedAt: "2026-12-05T17:00:00Z", seenAt: "2026-12-05T21:15:00Z" },
      { id: "c", playedAt: "2026-12-05T17:00:00Z", seenAt: "2026-12-06T00:15:00Z" },
      { id: "d", playedAt: null, seenAt: "2026-12-07T00:00:00Z" },
    ];
    expect(latestResult(rows)?.id).toBe("c");
    expect(latestResult([])).toBeNull();
  });
});
