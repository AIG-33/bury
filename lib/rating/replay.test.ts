import { describe, expect, it } from "vitest";
import { computeMatchEloDelta, DEFAULT_RATING_CONFIG } from "./elo";
import {
  LT_UNLEVELLED_SEED,
  assembleEvents,
  buildDuplicateIndex,
  classifyLtMatch,
  isDuplicateOfOurMatch,
  minskDay,
  profileSeed,
  replayRatings,
  shadowKey,
  stateKey,
  type LtMatchInput,
  type OurMatchInput,
  type RatingState,
  type ReplayEvent,
} from "./replay";

const cfg = DEFAULT_RATING_CONFIG;

const lt = (over: Partial<LtMatchInput> = {}): LtMatchInput => ({
  id: "lt1",
  ts: "2026-05-10T10:00:00Z",
  tieKey: "0001:00001",
  round: "round_of_16",
  category: "Futures",
  side1: ["a", null],
  side2: ["b", null],
  winnerSide: 1,
  score: {
    sets: [
      { p1: 6, p2: 3 },
      { p1: 6, p2: 4 },
    ],
    walkover: false,
    retired: false,
  },
  ...over,
});

const ours = (over: Partial<OurMatchInput> = {}): OurMatchInput => ({
  id: "m1",
  ts: "2026-05-10T12:00:00Z",
  tieKey: "0000:00000",
  discipline: "singles",
  side1: ["P1"],
  side2: ["P2"],
  winnerSide: "p1",
  kind: "friendly",
  ...over,
});

const seeds = (entries: Array<[string, number, number?]>) =>
  new Map<string, RatingState>(
    entries.map(([k, elo, count]) => [k, { elo, count: count ?? 0 }] as const),
  );

describe("classifyLtMatch", () => {
  it("rates a played singles match", () => {
    expect(classifyLtMatch(lt())).toEqual({
      ok: true,
      discipline: "singles",
      side1: ["a"],
      side2: ["b"],
      kind: "tournament",
    });
  });

  it("uses the final multiplier for the final round", () => {
    const c = classifyLtMatch(lt({ round: "final" }));
    expect(c.ok && c.kind).toBe("tournament_final");
  });

  it("skips walkovers, unplayed and unscored matches", () => {
    expect(classifyLtMatch(lt({ score: { sets: [], walkover: true, retired: false } }))).toEqual({
      ok: false,
      reason: "walkover",
    });
    expect(classifyLtMatch(lt({ winnerSide: null }))).toEqual({ ok: false, reason: "no_result" });
    expect(classifyLtMatch(lt({ score: null }))).toEqual({ ok: false, reason: "no_score" });
  });

  it("keeps retirements (our engine rates them too)", () => {
    const c = classifyLtMatch(
      lt({
        score: {
          sets: [
            { p1: 6, p2: 2 },
            { p1: 2, p2: 1 },
          ],
          walkover: false,
          retired: true,
        },
      }),
    );
    expect(c.ok).toBe(true);
  });

  it("skips one-point exhibition formats (every set is 1-0)", () => {
    const c = classifyLtMatch(
      lt({ score: { sets: [{ p1: 1, p2: 0 }], walkover: false, retired: false } }),
    );
    expect(c).toEqual({ ok: false, reason: "one_point_format" });
  });

  it("skips matches with a player on both sides or missing players", () => {
    expect(classifyLtMatch(lt({ side2: ["a", null] }))).toEqual({
      ok: false,
      reason: "self_match",
    });
    expect(classifyLtMatch(lt({ side1: ["a", "c"], side2: ["b", "c"] }))).toEqual({
      ok: false,
      reason: "self_match",
    });
    expect(classifyLtMatch(lt({ side2: [null, null] }))).toEqual({
      ok: false,
      reason: "missing_player",
    });
    expect(classifyLtMatch(lt({ side1: ["a", "c"] }))).toEqual({
      ok: false,
      reason: "mixed_sides",
    });
  });

  it("sends 2-vs-2 matches to the doubles ladder", () => {
    const c = classifyLtMatch(lt({ side1: ["a", "c"], side2: ["b", "d"] }));
    expect(c.ok && c.discipline).toBe("doubles");
  });
});

describe("duplicates", () => {
  it("uses Europe/Minsk calendar days (UTC+3)", () => {
    expect(minskDay("2026-05-01T21:30:00Z")).toBe(minskDay("2026-05-02T08:00:00Z"));
    expect(minskDay("2026-05-01T20:30:00Z")).not.toBe(minskDay("2026-05-02T08:00:00Z"));
  });

  it("matches the same players in any side order within ±1 day", () => {
    const idx = buildDuplicateIndex([{ side1: ["P1"], side2: ["P2"], ts: "2026-05-10T12:00:00Z" }]);
    expect(isDuplicateOfOurMatch(idx, ["P2"], ["P1"], "2026-05-11T12:00:00Z")).toBe(true);
    expect(isDuplicateOfOurMatch(idx, ["P1"], ["P2"], "2026-05-12T12:00:00Z")).toBe(false);
    expect(isDuplicateOfOurMatch(idx, ["P1"], ["P3"], "2026-05-10T12:00:00Z")).toBe(false);
  });

  it("skips the LT copy only when every LT player is linked", () => {
    const links = new Map([
      ["a", "P1"],
      ["b", "P2"],
    ]);
    const both = assembleEvents({ ourMatches: [ours()], ltMatches: [lt()], fixed: [], links });
    expect(both.ltSkipped.duplicate).toBe(1);
    expect(both.events).toHaveLength(1);

    const one = assembleEvents({
      ourMatches: [ours()],
      ltMatches: [lt()],
      fixed: [],
      links: new Map([["a", "P1"]]),
    });
    expect(one.ltSkipped.duplicate).toBe(0);
    expect(one.events).toHaveLength(2);
  });
});

describe("assembleEvents", () => {
  it("maps linked LT players onto their profile and others onto shadows", () => {
    const res = assembleEvents({
      ourMatches: [],
      ltMatches: [lt()],
      fixed: [],
      links: new Map([["a", "P1"]]),
    });
    const ev = res.events[0];
    expect(ev.type === "match" && [ev.side1, ev.side2, ev.source]).toEqual([
      ["P1"],
      [shadowKey("b")],
      "liga_tennisa",
    ]);
  });

  it("seeds shadows by the level of their first levelled event", () => {
    const res = assembleEvents({
      ourMatches: [],
      ltMatches: [
        lt({ id: "e1", ts: "2026-01-01T10:00:00Z", category: null }),
        lt({ id: "e2", ts: "2026-02-01T10:00:00Z", category: "Rookies" }),
        lt({ id: "e3", ts: "2026-03-01T10:00:00Z", category: "Masters" }),
        lt({ id: "e4", side1: ["c", null], side2: ["d", null], category: null }),
      ],
      fixed: [],
      links: new Map(),
    });
    expect(res.shadowSeeds.get(stateKey(shadowKey("a"), "singles"))).toBe(1000);
    expect(res.shadowSeeds.get(stateKey(shadowKey("c"), "singles"))).toBe(LT_UNLEVELLED_SEED);
  });

  it("exposes level seeds of linked players for untouched ladders", () => {
    const res = assembleEvents({
      ourMatches: [],
      ltMatches: [lt({ side1: ["a", "c"], side2: ["b", "d"], category: "Challenger" })],
      fixed: [],
      links: new Map([["a", "P1"]]),
    });
    expect(res.linkedLevelSeeds.get(stateKey("P1", "doubles"))).toBe(1600);
    expect(res.shadowSeeds.has(stateKey(shadowKey("a"), "doubles"))).toBe(false);
  });
});

describe("profileSeed", () => {
  it("removes recorded match deltas so the quiz / import seed survives", () => {
    expect(
      profileSeed({
        currentElo: 1525,
        ratedCount: 6,
        matchDeltaSum: -105,
        matchRows: 6,
        anyHistoryRows: 7,
        defaultElo: 1000,
        linkedLevelSeed: 1600,
      }),
    ).toEqual({ elo: 1630, count: 0 });
  });

  it("keeps matches counted before history existed", () => {
    expect(
      profileSeed({
        currentElo: 1200,
        ratedCount: 10,
        matchDeltaSum: 12,
        matchRows: 1,
        anyHistoryRows: 1,
        defaultElo: 1000,
        linkedLevelSeed: undefined,
      }),
    ).toEqual({ elo: 1188, count: 9 });
  });

  it("starts an untouched ladder of a linked player from their LT level", () => {
    const base = {
      currentElo: 1000,
      ratedCount: 0,
      matchDeltaSum: 0,
      matchRows: 0,
      anyHistoryRows: 0,
      defaultElo: 1000,
    };
    expect(profileSeed({ ...base, linkedLevelSeed: 1350 })).toEqual({ elo: 1350, count: 0 });
    expect(profileSeed({ ...base, linkedLevelSeed: undefined })).toEqual({ elo: 1000, count: 0 });
  });
});

describe("replayRatings", () => {
  const ev = (
    id: string,
    ts: string,
    side1: string,
    side2: string,
    winner: "p1" | "p2" = "p1",
  ): ReplayEvent => ({
    type: "match",
    id,
    source: id.startsWith("lt") ? "liga_tennisa" : "playtennis",
    ts,
    tieKey: "0000:00000",
    discipline: "singles",
    side1: [side1],
    side2: [side2],
    winnerSide: winner,
    kind: "tournament",
  });

  it("matches the incremental engine for a single match", () => {
    const res = replayRatings({
      cfg,
      seeds: seeds([
        ["P1|singles", 1500, 12],
        ["P2|singles", 1400, 3],
      ]),
      defaultSeed: 1000,
      events: [ev("m1", "2026-05-10T10:00:00Z", "P1", "P2", "p2")],
    });
    const expected = computeMatchEloDelta({
      p1Elo: 1500,
      p2Elo: 1400,
      p1Matches: 12,
      p2Matches: 3,
      winnerSide: "p2",
      kind: "tournament",
      cfg,
    });
    expect(res.state.get("P1|singles")).toEqual({ elo: expected.p1NewElo, count: 13 });
    expect(res.state.get("P2|singles")).toEqual({ elo: expected.p2NewElo, count: 4 });
  });

  it("merges sources: an LT match moves the profile rating used by the next own match", () => {
    const events = [
      ev("lt1", "2026-05-01T10:00:00Z", "P1", "x:b"),
      ev("m1", "2026-05-10T10:00:00Z", "P1", "P2"),
    ];
    const res = replayRatings({
      cfg,
      seeds: seeds([
        ["P1|singles", 1200],
        ["P2|singles", 1200],
        ["x:b|singles", 1350],
      ]),
      defaultSeed: 1000,
      events,
    });
    const p1Rows = res.history.filter((h) => h.key === "P1");
    expect(p1Rows.map((h) => h.source)).toEqual(["liga_tennisa", "playtennis"]);
    expect(p1Rows[1].oldElo).toBe(p1Rows[0].newElo);
    expect(res.state.get("P1|singles")?.count).toBe(2);
  });

  it("is deterministic regardless of input order (time, then tie key, then id)", () => {
    const events = [
      ev("m3", "2026-05-03T10:00:00Z", "P1", "P2", "p2"),
      ev("m1", "2026-05-01T10:00:00Z", "P1", "P2"),
      ev("m2b", "2026-05-02T10:00:00Z", "P2", "P3"),
      ev("m2a", "2026-05-02T10:00:00Z", "P1", "P3"),
    ];
    const run = (list: ReplayEvent[]) =>
      replayRatings({ cfg, seeds: new Map(), defaultSeed: 1000, events: list });
    const a = run(events);
    const b = run([...events].reverse());
    expect(b.history).toEqual(a.history);
    expect([...b.state]).toEqual([...a.state]);
    expect(a.history.map((h) => h.eventId)).toEqual([
      "m1",
      "m1",
      "m2a",
      "m2a",
      "m2b",
      "m2b",
      "m3",
      "m3",
    ]);
  });

  it("keeps the delta of a deleted match at its original time", () => {
    const res = replayRatings({
      cfg,
      seeds: seeds([["P1|singles", 1300]]),
      defaultSeed: 1000,
      events: [
        {
          type: "fixed",
          id: "h1",
          ts: "2026-05-01T10:00:00Z",
          tieKey: "",
          discipline: "singles",
          key: "P1",
          delta: -17,
          k: 40,
          multiplier: 1,
        },
      ],
    });
    expect(res.state.get("P1|singles")).toEqual({ elo: 1283, count: 1 });
    expect(res.history[0]).toMatchObject({ oldElo: 1300, newElo: 1283, type: "fixed" });
  });

  it("rates doubles on the doubles ladder only", () => {
    const res = replayRatings({
      cfg,
      seeds: new Map(),
      defaultSeed: 1000,
      events: [
        {
          type: "match",
          id: "lt-d",
          source: "liga_tennisa",
          ts: "2026-05-01T10:00:00Z",
          tieKey: "",
          discipline: "doubles",
          side1: ["P1", "x:a"],
          side2: ["x:b", "x:c"],
          winnerSide: "p1",
          kind: "tournament",
        },
      ],
    });
    expect(res.state.get("P1|doubles")?.elo).toBeGreaterThan(1000);
    expect(res.state.has("P1|singles")).toBe(false);
    expect(res.history).toHaveLength(4);
  });
});

describe("replayRatings — doubles start from singles", () => {
  const doubles = (id: string, ts: string, winnerSide: "p1" | "p2" = "p1"): ReplayEvent => ({
    type: "match",
    source: "playtennis",
    id,
    ts,
    tieKey: "0000:00000",
    discipline: "doubles",
    side1: ["A", "B"],
    side2: ["C", "D"],
    winnerSide,
    kind: "friendly",
  });
  const singles = (id: string, ts: string): ReplayEvent => ({
    type: "match",
    source: "playtennis",
    id,
    ts,
    tieKey: "0000:00000",
    discipline: "singles",
    side1: ["A"],
    side2: ["E"],
    winnerSide: "p1",
    kind: "friendly",
  });

  it("first doubles match starts from the current singles Elo once singles has a result", () => {
    const r = replayRatings({
      cfg,
      seeds: seeds([
        ["A|singles", 1700, 10],
        ["A|doubles", 1350],
        ["B|doubles", 1200],
      ]),
      defaultSeed: 1000,
      events: [doubles("d1", "2026-05-01T10:00:00Z")],
    });
    const rowA = r.history.find((h) => h.key === "A")!;
    const rowB = r.history.find((h) => h.key === "B")!;
    expect(rowA.oldElo).toBe(1700);
    // B has no singles ladder: keeps its own seed.
    expect(rowB.oldElo).toBe(1200);
  });

  it("keeps the doubles seed without singles results, and never resets a played ladder", () => {
    const r = replayRatings({
      cfg,
      seeds: seeds([
        ["A|singles", 1700, 0],
        ["A|doubles", 1350],
      ]),
      defaultSeed: 1000,
      events: [
        doubles("d1", "2026-05-01T10:00:00Z"),
        singles("s1", "2026-05-02T10:00:00Z"),
        doubles("d2", "2026-05-03T10:00:00Z"),
      ],
    });
    const aRows = r.history.filter((h) => h.key === "A" && h.discipline === "doubles");
    expect(aRows[0].oldElo).toBe(1350);
    expect(aRows[1].oldElo).toBe(aRows[0].newElo);
  });
});
