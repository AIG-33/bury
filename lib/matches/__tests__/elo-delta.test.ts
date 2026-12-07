import { describe, expect, it } from "vitest";
import {
  eloAfter,
  eloDeltaMap,
  eloDeltaMatchIds,
  formatEloDelta,
  lookupEloBefore,
  lookupEloChange,
  lookupEloDelta,
  ratedExternalMatchIds,
  ratedOutcomeMatchIds,
  ltEloDeltaMap,
  withEloDeltas,
  withLtEloDeltas,
} from "@/lib/matches/elo-delta";
import type { FeedMatch, FeedPlayer } from "@/lib/matches/feed";

const p = (ourId: string | null, name = "X", ltId: string | null = null): FeedPlayer => ({
  name,
  ourId,
  avatarUrl: null,
  externalUrl: null,
  ltId,
  eloDelta: null,
  eloBefore: null,
  ltEloDelta: null,
  ltEloBefore: null,
});

const match = (over: Partial<FeedMatch>): FeedMatch => ({
  id: "m1",
  source: "playtennis",
  status: "played",
  eventAt: null,
  sortAt: null,
  timeTbd: false,
  isDoubles: false,
  sets: [],
  scoreNote: null,
  winnerSide: 1,
  walkover: false,
  retired: false,
  dsq: false,
  sides: [[p("a")], [p("b")]],
  tournament: null,
  roundCode: null,
  city: null,
  ...over,
});

describe("formatEloDelta", () => {
  it("signs with a real minus and wraps in brackets", () => {
    expect(formatEloDelta(12)).toEqual({ text: "(+12)", tone: "up", signed: "+12" });
    expect(formatEloDelta(-7)).toEqual({ text: "(\u22127)", tone: "down", signed: "\u22127" });
    expect(formatEloDelta(3.6)?.signed).toBe("+4");
  });

  it("shows nothing for zero, null or garbage", () => {
    expect(formatEloDelta(0)).toBeNull();
    expect(formatEloDelta(-0.4)).toBeNull();
    expect(formatEloDelta(null)).toBeNull();
    expect(formatEloDelta(undefined)).toBeNull();
    expect(formatEloDelta(Number.NaN)).toBeNull();
  });
});

describe("eloDeltaMap / lookupEloDelta", () => {
  it("keys by match and player, skipping empty rows", () => {
    const map = eloDeltaMap([
      { match_id: "m1", player_id: "a", delta: 14 },
      { match_id: "m1", player_id: "b", delta: -14 },
      { match_id: "m2", player_id: "a", delta: 0 },
      { match_id: null, player_id: "a", delta: 9 },
      { match_id: "m3", player_id: "a", delta: null },
    ]);
    expect(map.size).toBe(2);
    expect(lookupEloDelta(map, "m1", "b")).toBe(-14);
    expect(lookupEloDelta(map, "m2", "a")).toBeNull();
    expect(lookupEloDelta(map, "m1", null)).toBeNull();
  });
});

describe("feed matches", () => {
  const map = eloDeltaMap([
    { match_id: "m1", player_id: "a", delta: 10 },
    { match_id: "m1", player_id: "b", delta: -10 },
    { match_id: "wo", player_id: "a", delta: 5 },
    { match_id: null, external_match_id: "lt", player_id: "a", delta: 7 },
    { match_id: null, external_match_id: "ltd", player_id: "a", delta: 4 },
    { match_id: null, external_match_id: "ltd", player_id: "c", delta: 3 },
  ]);

  it("splits eligible ids by source: played, no walkover", () => {
    const list = [
      match({}),
      match({ id: "wo", walkover: true }),
      match({ id: "up", status: "upcoming" }),
      match({ id: "lt", source: "liga_tennisa" }),
      match({ id: "ltwo", source: "liga_tennisa", walkover: true }),
    ];
    expect(eloDeltaMatchIds(list)).toEqual({ ours: ["m1"], lt: ["lt"] });
    const out = withEloDeltas(list, map);
    expect(out[0].sides.map((s) => s[0].eloDelta)).toEqual([10, -10]);
    expect(out[1].sides[0][0].eloDelta).toBeNull();
  });

  it("shows the LT delta only next to the linked player", () => {
    const lt = match({ id: "lt", source: "liga_tennisa", sides: [[p("a")], [p(null, "Shadow")]] });
    const out = withEloDeltas([lt], map)[0];
    expect(out.sides[0][0].eloDelta).toBe(7);
    expect(out.sides[1][0].eloDelta).toBeNull();
  });

  it("fills each doubles partner separately (LT doubles ladder)", () => {
    const doubles = match({
      id: "ltd",
      source: "liga_tennisa",
      isDoubles: true,
      sides: [
        [p("a"), p(null)],
        [p("b"), p("c")],
      ],
    });
    const out = withEloDeltas([doubles], map)[0];
    expect(out.sides[0].map((x) => x.eloDelta)).toEqual([4, null]);
    expect(out.sides[1].map((x) => x.eloDelta)).toEqual([null, 3]);
  });
});

describe("ratedExternalMatchIds", () => {
  it("keeps LT matches with a winner or sets, never walkovers", () => {
    expect(
      ratedExternalMatchIds([
        { id: "w", winner_side: 1, score: { walkover: false, sets: [{}] } },
        { id: "s", winner_side: null, score: { walkover: false, sets: [{}] } },
        { id: "wo", winner_side: 2, score: { walkover: true, sets: [] } },
        { id: "up", winner_side: null, score: null },
      ]),
    ).toEqual(["w", "s"]);
  });
});

describe("ratedOutcomeMatchIds", () => {
  it("keeps completed and retired matches only", () => {
    expect(
      ratedOutcomeMatchIds([
        { id: "a", outcome: "completed" },
        { id: "b", outcome: "retired_p1" },
        { id: "c", outcome: "walkover_p2" },
        { id: "d", outcome: "scheduled" },
        { id: "e", outcome: null },
      ]),
    ).toEqual(["a", "b"]);
  });
});

describe("league Elo deltas on LT cards", () => {
  const lt = match({
    id: "e1",
    source: "liga_tennisa",
    sides: [[p("our-1", "Linked", "10")], [p(null, "Unlinked", "20")]],
  });

  it("keys by match × LT player id; every LT player can carry one, linked or not", () => {
    const map = ltEloDeltaMap([
      { external_match_id: "e1", player_lt_id: "10", delta: 7 },
      { external_match_id: "e1", player_lt_id: "20", delta: -5 },
      { external_match_id: "e1", player_lt_id: "30", delta: 0 },
    ]);
    const [out] = withLtEloDeltas([lt], map);
    expect(out.sides[0][0].ltEloDelta).toBe(7);
    expect(out.sides[1][0].ltEloDelta).toBe(-5);
    expect(map.size).toBe(2);
  });

  it("leaves PlayTennis matches and walkovers alone", () => {
    const map = ltEloDeltaMap([{ external_match_id: "e1", player_lt_id: "10", delta: 7 }]);
    const [wo] = withLtEloDeltas([{ ...lt, walkover: true }], map);
    expect(wo.sides[0][0].ltEloDelta).toBeNull();
    const [ours] = withLtEloDeltas([{ ...lt, source: "playtennis" }], map);
    expect(ours.sides[0][0].ltEloDelta).toBeNull();
  });
});

describe("rating at match time", () => {
  it("keeps the pre-match rating, also for a zero change", () => {
    const map = eloDeltaMap([
      { match_id: "m1", player_id: "a", delta: 12, old_elo: 1513 },
      { match_id: "m1", player_id: "b", delta: 0, old_elo: 1490 },
      { match_id: "m2", player_id: "a", delta: 0, old_elo: null },
    ]);
    expect(lookupEloChange(map, "m1", "a")).toEqual({ delta: 12, before: 1513 });
    expect(lookupEloDelta(map, "m1", "b")).toBeNull();
    expect(lookupEloBefore(map, "m1", "b")).toBe(1490);
    expect(lookupEloBefore(map, "m2", "a")).toBeNull();
    expect(map.size).toBe(2);
  });

  it("derives the league's pre-match Elo as after − delta", () => {
    const map = ltEloDeltaMap([
      { external_match_id: "e1", player_lt_id: "10", delta: 7, elo_after: 1607 },
      { external_match_id: "e1", player_lt_id: "20", delta: -5, elo_after: null },
    ]);
    expect(lookupEloChange(map, "e1", "10")).toEqual({ delta: 7, before: 1600 });
    expect(lookupEloChange(map, "e1", "20")).toEqual({ delta: -5, before: null });
  });

  it("copies both ratings onto feed players", () => {
    const lt = match({
      id: "e1",
      source: "liga_tennisa",
      sides: [[p("our-1", "Linked", "10")], [p(null, "Unlinked", "20")]],
    });
    const ours = eloDeltaMap([
      { match_id: null, external_match_id: "e1", player_id: "our-1", delta: 9, old_elo: 1420 },
    ]);
    const league = ltEloDeltaMap([
      { external_match_id: "e1", player_lt_id: "10", delta: 7, elo_after: 1607 },
      { external_match_id: "e1", player_lt_id: "20", delta: -7, elo_after: 1593 },
    ]);
    const [out] = withLtEloDeltas(withEloDeltas([lt], ours), league);
    expect(out.sides[0][0]).toMatchObject({
      eloDelta: 9,
      eloBefore: 1420,
      ltEloDelta: 7,
      ltEloBefore: 1600,
    });
    expect(out.sides[1][0]).toMatchObject({ eloBefore: null, ltEloBefore: 1600 });
  });

  it("eloAfter adds the change to the pre-match rating", () => {
    expect(eloAfter(1513, 12)).toBe(1525);
    expect(eloAfter(1513, null)).toBe(1513);
    expect(eloAfter(null, 12)).toBeNull();
  });
});
