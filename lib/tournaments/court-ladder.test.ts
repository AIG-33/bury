import { describe, expect, it } from "vitest";
import {
  buildLadderRound,
  computeLadderStandings,
  courtsInUse,
  isFullLadder,
  isRoundComplete,
  ladderDestinations,
  ladderMatchesFromRows,
  ladderRngSeed,
  pairHistory,
  pairUp,
  restValue,
  restsByRound,
  type LadderMatch,
  type LadderRoundDraw,
} from "./court-ladder";
import { mulberry32 } from "./draw";
import {
  CourtLadderSettingsSchema,
  DEFAULT_COURT_LADDER_SETTINGS,
  courtLadderSettingsFromRow,
  ladderSchedule,
  roundsThatFit,
} from "@/lib/validators/court-ladder";

const players = (n: number) =>
  Array.from({ length: n }, (_, i) => `p${String(i + 1).padStart(2, "0")}`);
const TID = "11111111-2222-3333-4444-555555555555";

function draw(
  round: number,
  order: string[],
  previous: LadderMatch[],
  courts = 4,
): LadderRoundDraw {
  const r = buildLadderRound({
    round,
    order,
    previous,
    courts,
    rngSeed: ladderRngSeed(TID, round),
  });
  if (!r.ok) throw new Error(r.error);
  return r.draw;
}

/** Score a drawn round: pair a wins when `aWins(match)` (default: always). */
function score(
  d: LadderRoundDraw,
  aWins: (m: { court: number; a: [string, string]; b: [string, string] }) => boolean = () => true,
): LadderMatch[] {
  return d.matches.map((m) => {
    const win = aWins(m);
    return { round: d.round, court: m.court, a: m.a, b: m.b, sa: win ? 21 : 17, sb: win ? 17 : 21 };
  });
}

const playersOf = (m: { a: [string, string]; b: [string, string] }) => [...m.a, ...m.b];
const pairKey = (x: string, y: string) => [x, y].sort().join("|");

describe("ladderRngSeed", () => {
  it("is deterministic and differs between rounds and tournaments", () => {
    expect(ladderRngSeed(TID, 1)).toBe(ladderRngSeed(TID, 1));
    expect(ladderRngSeed(TID, 1)).not.toBe(ladderRngSeed(TID, 2));
    expect(ladderRngSeed(TID, 1)).not.toBe(ladderRngSeed("other", 1));
  });
});

describe("isFullLadder / courtsInUse", () => {
  it("needs a multiple of 4 that fits the courts", () => {
    expect(isFullLadder(16, 4)).toBe(true);
    expect(isFullLadder(12, 4)).toBe(true);
    expect(isFullLadder(4, 1)).toBe(true);
    expect(isFullLadder(18, 4)).toBe(false);
    expect(isFullLadder(20, 4)).toBe(false);
    expect(isFullLadder(2, 4)).toBe(false);
  });
  it("uses at most the available courts", () => {
    expect(courtsInUse(16, 4)).toBe(4);
    expect(courtsInUse(18, 4)).toBe(4);
    expect(courtsInUse(10, 4)).toBe(2);
  });
});

describe("pairUp", () => {
  const empty = pairHistory([]);
  const m = (round: number, a: [string, string], b: [string, string]): LadderMatch => ({
    round,
    court: 1,
    a,
    b,
    sa: 1,
    sb: 0,
  });
  // The arriving pairs (x0,x1) and (y0,y1) partnered in the previous round.
  const arrived = [m(1, ["x0", "x1"], ["q1", "q2"]), m(1, ["y0", "y1"], ["q3", "q4"])];

  it("order mode pairs 1+4 vs 2+3 when nothing repeats", () => {
    const r = pairUp(["s1", "s2", "s3", "s4"], empty, mulberry32(7), "order");
    expect(r).toEqual({ a: ["s1", "s4"], b: ["s2", "s3"], repeat: false });
  });

  it("never keeps an arriving pair together", () => {
    const history = pairHistory(arrived);
    for (let s = 0; s < 50; s++) {
      const { a, b, repeat } = pairUp(["x0", "x1", "y0", "y1"], history, mulberry32(s), "ladder");
      expect(repeat).toBe(false);
      for (const pair of [a, b]) {
        expect(pairKey(...pair)).not.toBe(pairKey("x0", "x1"));
        expect(pairKey(...pair)).not.toBe(pairKey("y0", "y1"));
      }
    }
  });

  it("a repeat partner is a hard no while a fresh pairing exists", () => {
    const history = pairHistory([...arrived, m(0, ["x0", "y0"], ["q5", "q6"])]);
    for (let s = 0; s < 50; s++) {
      const r = pairUp(["x0", "x1", "y0", "y1"], history, mulberry32(s), "ladder");
      expect(r.repeat).toBe(false);
      expect(new Set([pairKey(...r.a), pairKey(...r.b)])).toEqual(
        new Set([pairKey("x0", "y1"), pairKey("x1", "y0")]),
      );
    }
  });

  it("opponent repeats never outweigh a partner repeat (30 rounds of history)", () => {
    // x0+y1 / x1+y0 is fresh but everyone has faced each other 29 times.
    const faced = Array.from({ length: 29 }, (_, i) => m(i + 2, ["x0", "x1"], ["y0", "y1"]));
    const history = pairHistory([m(1, ["x0", "y0"], ["x1", "y1"]), ...faced]);
    const r = pairUp(["x0", "x1", "y0", "y1"], history, mulberry32(1), "ladder");
    expect(r.repeat).toBe(false);
    expect(new Set([pairKey(...r.a), pairKey(...r.b)])).toEqual(
      new Set([pairKey("x0", "y1"), pairKey("x1", "y0")]),
    );
  });

  it("when every pairing repeats: fewest repeated pairs, then the oldest, flagged", () => {
    const history = pairHistory([
      m(1, ["x0", "y1"], ["q1", "q2"]), // option 1 repeats one pair (round 1)
      m(2, ["x0", "y0"], ["q3", "q4"]), // option 2 repeats one pair (round 2)
      ...arrived.map((x) => ({ ...x, round: 3 })), // option 3 repeats both
    ]);
    const r = pairUp(["x0", "x1", "y0", "y1"], history, mulberry32(3), "ladder");
    expect(r.repeat).toBe(true);
    expect(new Set([pairKey(...r.a), pairKey(...r.b)])).toEqual(
      new Set([pairKey("x0", "y1"), pairKey("x1", "y0")]),
    );
  });

  it("prefers fresh opponents when partners are equally fresh", () => {
    // Option {x0,y1 | x1,y0} faces x0-x1, x0-y0, y1-x1, y1-y0; make those repeats.
    const history = pairHistory([
      { round: 1, court: 1, a: ["x0", "q"], b: ["x1", "r"], sa: 1, sb: 0 },
    ]);
    const { a, b } = pairUp(["x0", "x1", "y0", "y1"], history, mulberry32(1), "ladder");
    expect(new Set([pairKey(...a), pairKey(...b)])).toEqual(
      new Set([pairKey("x0", "y0"), pairKey("x1", "y1")]),
    );
  });

  it("is deterministic for the same rng seed", () => {
    const r1 = pairUp(["a", "b", "c", "d"], empty, mulberry32(42), "ladder");
    const r2 = pairUp(["a", "b", "c", "d"], empty, mulberry32(42), "ladder");
    expect(r1).toEqual(r2);
  });
});

describe("buildLadderRound — round 1", () => {
  it("puts seeds 1–4 on court 1, 5–8 on court 2, … paired 1+4 vs 2+3", () => {
    const order = players(16);
    const d = draw(1, order, []);
    expect(d.ladder).toBe(false);
    expect(d.rest).toEqual([]);
    expect(d.matches.map((m) => m.court)).toEqual([1, 2, 3, 4]);
    d.matches.forEach((m, c) => {
      const [s1, s2, s3, s4] = order.slice(c * 4, c * 4 + 4);
      expect(m).toEqual({ court: c + 1, a: [s1, s4], b: [s2, s3], repeat: false });
    });
  });

  it("is deterministic", () => {
    expect(draw(1, players(16), [])).toEqual(draw(1, players(16), []));
  });

  it("refuses fewer than 4 players", () => {
    const r = buildLadderRound({
      round: 1,
      order: players(3),
      previous: [],
      courts: 4,
      rngSeed: 1,
    });
    expect(r).toEqual({ ok: false, error: "not_enough_players" });
  });

  it("uses fewer courts when there are fewer players", () => {
    expect(draw(1, players(8), []).matches).toHaveLength(2);
  });
});

describe("buildLadderRound — ladder movement", () => {
  const order = players(16);
  const r1 = score(draw(1, order, []), (m) => m.court % 2 === 1);

  it("moves winners up and losers down, edge courts keep their own", () => {
    const d2 = draw(2, order, r1);
    expect(d2.ladder).toBe(true);
    const win = (c: number) => {
      const m = r1.find((x) => x.court === c)!;
      return m.sa! > m.sb! ? m.a : m.b;
    };
    const lose = (c: number) => {
      const m = r1.find((x) => x.court === c)!;
      return m.sa! > m.sb! ? m.b : m.a;
    };
    const court = (c: number) => new Set(playersOf(d2.matches.find((m) => m.court === c)!));
    expect(court(1)).toEqual(new Set([...win(1), ...win(2)]));
    expect(court(2)).toEqual(new Set([...lose(1), ...win(3)]));
    expect(court(3)).toEqual(new Set([...lose(2), ...win(4)]));
    expect(court(4)).toEqual(new Set([...lose(3), ...lose(4)]));
  });

  it("agrees with ladderDestinations", () => {
    const d2 = draw(2, order, r1);
    const dest = ladderDestinations(r1);
    for (const m of d2.matches) for (const id of playersOf(m)) expect(dest.get(id)).toBe(m.court);
  });

  it("splits every arriving pair, so round 2 has no repeat partners", () => {
    const d2 = draw(2, order, r1);
    const r1Pairs = new Set(r1.flatMap((m) => [pairKey(...m.a), pairKey(...m.b)]));
    for (const m of d2.matches) {
      expect(r1Pairs.has(pairKey(...m.a))).toBe(false);
      expect(r1Pairs.has(pairKey(...m.b))).toBe(false);
    }
  });

  it("refuses to move on while the previous round is unscored or tied", () => {
    const unscored = r1.map((m, i) => (i === 0 ? { ...m, sa: null, sb: null } : m));
    expect(
      buildLadderRound({ round: 2, order, previous: unscored, courts: 4, rngSeed: 1 }),
    ).toEqual({ ok: false, error: "previous_round_incomplete" });
    const tied = r1.map((m, i) => (i === 0 ? { ...m, sa: 20, sb: 20 } : m));
    expect(buildLadderRound({ round: 2, order, previous: tied, courts: 4, rngSeed: 1 })).toEqual({
      ok: false,
      error: "previous_round_incomplete",
    });
  });

  it("rotates all three partnerings on a single court", () => {
    const four = players(4);
    let all: LadderMatch[] = [];
    const seen = new Set<string>();
    for (let r = 1; r <= 3; r++) {
      const d = draw(r, four, all, 1);
      const scored = score(d);
      all = [...all, ...scored];
      seen.add(pairKey(...scored[0].a));
      seen.add(pairKey(...scored[0].b));
    }
    expect(seen.size).toBe(6);
  });

  it("court-1 winners stay on court 1, last-court losers stay on the last court", () => {
    const r1all = score(draw(1, order, []));
    const d2 = draw(2, order, r1all);
    const court = (c: number) => new Set(playersOf(d2.matches.find((m) => m.court === c)!));
    const m1 = r1all.find((m) => m.court === 1)!;
    const m4 = r1all.find((m) => m.court === 4)!;
    for (const id of m1.a) expect(court(1).has(id)).toBe(true);
    for (const id of m1.b) expect(court(2).has(id)).toBe(true);
    for (const id of m4.b) expect(court(4).has(id)).toBe(true);
    for (const id of m4.a) expect(court(3).has(id)).toBe(true);
  });
});

describe("Mexicano simulation — movement and the partner rule", () => {
  /** Fewest already-partnered pairs any of the three pairings of `four` has (independent of pairUp). */
  const minRepeats = (four: string[], seen: Set<string>) => {
    const [p, q, r, s] = four;
    const options: Array<Array<[string, string]>> = [
      [
        [p, q],
        [r, s],
      ],
      [
        [p, r],
        [q, s],
      ],
      [
        [p, s],
        [q, r],
      ],
    ];
    return Math.min(...options.map((o) => o.filter(([x, y]) => seen.has(pairKey(x, y))).length));
  };

  function simulate(n: number, courts: number, rounds: number, resultSeed: number) {
    const order = players(n);
    const rng = mulberry32(resultSeed);
    let all: LadderMatch[] = [];
    const draws: LadderRoundDraw[] = [];
    let repeats = 0;
    for (let r = 1; r <= rounds; r++) {
      const standings = computeLadderStandings({
        playerIds: order,
        seedRank: new Map(order.map((id, i) => [id, i + 1])),
        matches: all,
        restPoints: "round_average",
      }).map((x) => x.player_id);
      const d = draw(r, r === 1 ? order : standings, all, courts);
      const seen = new Set(all.flatMap((m) => [pairKey(...m.a), pairKey(...m.b)]));
      for (const m of d.matches) {
        const chosen = [m.a, m.b].filter((p) => seen.has(pairKey(...p))).length;
        // Hard rule: a repeat only when every pairing on this court repeats.
        expect(chosen).toBe(minRepeats(playersOf(m), seen));
        expect(m.repeat).toBe(chosen > 0);
        repeats += chosen;
      }
      if (r > 1 && d.ladder) {
        const dest = ladderDestinations(all.filter((m) => m.round === r - 1));
        for (const m of d.matches)
          for (const id of playersOf(m)) expect(dest.get(id)).toBe(m.court);
      }
      draws.push(d);
      all = [
        ...all,
        ...d.matches.map((m) => {
          const aWins = rng() < 0.5;
          return {
            round: r,
            court: m.court,
            a: m.a,
            b: m.b,
            sa: aWins ? 21 : 15,
            sb: aWins ? 15 : 21,
          };
        }),
      ];
    }
    return { all, draws, repeats };
  }

  it("16 players × 8 rounds × 100 result sets: full ladder, exact up/down, repeats only when forced", () => {
    for (let seed = 1; seed <= 100; seed++) {
      const { draws } = simulate(16, 4, 8, seed);
      for (const d of draws) {
        expect(d.matches).toHaveLength(4);
        expect(d.rest).toEqual([]);
        expect(new Set(d.matches.flatMap(playersOf)).size).toBe(16);
        expect(d.ladder).toBe(d.round > 1);
      }
      // Round 2 can always be fresh: the arriving pairs come from four different courts' pairs.
      expect(draws[1].matches.every((m) => !m.repeat)).toBe(true);
    }
  });

  it("is reproducible for the same results", () => {
    expect(simulate(16, 4, 8, 7).all).toEqual(simulate(16, 4, 8, 7).all);
  });

  it("sit-outs: 18 players on 4 courts and 14 players on 4 courts rotate rests evenly", () => {
    for (const [n, restPerRound] of [
      [18, 2],
      [14, 2],
    ] as const) {
      for (let seed = 1; seed <= 20; seed++) {
        const { draws } = simulate(n, 4, 8, seed);
        const rests = new Map<string, number>(players(n).map((id) => [id, 0]));
        for (const d of draws) {
          expect(d.ladder).toBe(false);
          expect(d.rest).toHaveLength(restPerRound);
          expect(d.matches.flatMap(playersOf).length + d.rest.length).toBe(n);
          for (const id of d.rest) rests.set(id, rests.get(id)! + 1);
        }
        const counts = [...rests.values()];
        expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("buildLadderRound — incomplete ladder", () => {
  it("18 players on 4 courts: two rest, rotation spreads rests evenly", () => {
    const order = players(18);
    let all: LadderMatch[] = [];
    const restCount = new Map<string, number>(order.map((id) => [id, 0]));
    for (let r = 1; r <= 9; r++) {
      const standings = computeLadderStandings({
        playerIds: order,
        seedRank: new Map(order.map((id, i) => [id, i + 1])),
        matches: all,
        restPoints: "round_average",
      }).map((x) => x.player_id);
      const d = draw(r, r === 1 ? order : standings, all);
      expect(d.ladder).toBe(false);
      expect(d.rest).toHaveLength(2);
      expect(d.matches).toHaveLength(4);
      for (const id of d.rest) restCount.set(id, restCount.get(id)! + 1);
      all = [...all, ...score(d, (m) => m.court % 2 === 0)];
    }
    expect([...restCount.values()].every((n) => n === 1)).toBe(true);
  });

  it("round 1 rests the lowest seeds", () => {
    expect(new Set(draw(1, players(18), []).rest)).toEqual(new Set(["p17", "p18"]));
  });

  it("a withdrawal breaks the ladder and falls back to regrouping", () => {
    const order = players(16);
    const r1 = score(draw(1, order, []));
    const d2 = draw(2, order.slice(0, 15), r1);
    expect(d2.ladder).toBe(false);
    expect(d2.rest).toHaveLength(3);
  });
});

describe("standings", () => {
  const m = (
    round: number,
    court: number,
    a: [string, string],
    b: [string, string],
    sa: number | null,
    sb: number | null,
  ): LadderMatch => ({ round, court, a, b, sa, sb });

  it("credits each player the score of their own pair", () => {
    const rows = computeLadderStandings({
      playerIds: ["a", "b", "c", "d"],
      seedRank: new Map([
        ["a", 1],
        ["b", 2],
        ["c", 3],
        ["d", 4],
      ]),
      matches: [m(1, 1, ["a", "d"], ["b", "c"], 23, 19)],
      restPoints: "round_average",
    });
    const by = new Map(rows.map((r) => [r.player_id, r]));
    expect(by.get("a")).toMatchObject({ points: 23, diff: 4, played: 1, wins: 1, court: 1 });
    expect(by.get("d")).toMatchObject({ points: 23, diff: 4 });
    expect(by.get("b")).toMatchObject({ points: 19, diff: -4, wins: 0 });
    expect(rows.map((r) => r.player_id)).toEqual(["a", "d", "b", "c"]);
  });

  it("breaks ties by difference, then by seed", () => {
    const rows = computeLadderStandings({
      playerIds: ["a", "b", "c", "d", "e", "f", "g", "h"],
      seedRank: new Map(["a", "b", "c", "d", "e", "f", "g", "h"].map((id, i) => [id, i + 1])),
      matches: [
        m(1, 1, ["a", "b"], ["c", "d"], 20, 10),
        m(1, 2, ["e", "f"], ["g", "h"], 20, 19),
        m(2, 1, ["c", "d"], ["e", "f"], 20, 10),
      ],
      restPoints: "none",
    });
    // c,d: 30 pts, diff 0; e,f: 30 pts, diff -9; a,b: 20 pts, +10.
    expect(rows.map((r) => r.player_id)).toEqual(["c", "d", "e", "f", "a", "b", "g", "h"]);
  });

  it("gives resting players the round average (to 0.5), only for complete rounds", () => {
    const ids = ["a", "b", "c", "d", "e"];
    const base = {
      playerIds: ids,
      seedRank: new Map(ids.map((id, i) => [id, i + 1])),
      restPoints: "round_average" as const,
    };
    const done = computeLadderStandings({
      ...base,
      matches: [m(1, 1, ["a", "b"], ["c", "d"], 21, 18)],
    });
    expect(done.find((r) => r.player_id === "e")).toMatchObject({ points: 19.5, rests: 1 });
    const open = computeLadderStandings({
      ...base,
      matches: [m(1, 1, ["a", "b"], ["c", "d"], null, null)],
    });
    expect(open.find((r) => r.player_id === "e")).toMatchObject({ points: 0, rests: 0 });
    const off = computeLadderStandings({
      ...base,
      restPoints: "none",
      matches: [m(1, 1, ["a", "b"], ["c", "d"], 21, 18)],
    });
    expect(off.find((r) => r.player_id === "e")).toMatchObject({ points: 0, rests: 0 });
  });

  it("does not credit a withdrawn player for rounds after their last match", () => {
    const matches = [
      m(1, 1, ["a", "b"], ["c", "d"], 21, 18),
      m(2, 1, ["a", "c"], ["b", "e"], 21, 18),
    ];
    const rests = restsByRound(matches, ["a", "b", "c", "d", "e"], new Set(["d"]));
    expect(rests).toEqual([
      { round: 1, rest: ["e"] },
      { round: 2, rest: [] },
    ]);
  });

  it("restValue rounds to the nearest half point", () => {
    expect(restValue([m(1, 1, ["a", "b"], ["c", "d"], 21, 18)])).toBe(19.5);
    expect(restValue([m(1, 1, ["a", "b"], ["c", "d"], 20, 17)])).toBe(18.5);
    expect(restValue([])).toBe(0);
  });

  it("isRoundComplete needs scores without ties", () => {
    expect(isRoundComplete([m(1, 1, ["a", "b"], ["c", "d"], 3, 2)])).toBe(true);
    expect(isRoundComplete([m(1, 1, ["a", "b"], ["c", "d"], 3, 3)])).toBe(false);
    expect(isRoundComplete([])).toBe(false);
  });
});

describe("ladderMatchesFromRows", () => {
  it("maps doubles rows and skips incomplete ones", () => {
    const rows = ladderMatchesFromRows([
      {
        round: 1,
        bracket_slot: 2,
        p1_id: "a",
        p1_partner_id: "b",
        p2_id: "c",
        p2_partner_id: "d",
        sets: [{ p1: 23, p2: 19 }],
        outcome: "completed",
      },
      {
        round: 1,
        bracket_slot: 1,
        p1_id: "e",
        p1_partner_id: "f",
        p2_id: "g",
        p2_partner_id: "h",
        sets: [],
        outcome: "pending",
      },
      {
        round: 1,
        bracket_slot: 3,
        p1_id: "e",
        p1_partner_id: null,
        p2_id: "g",
        p2_partner_id: "h",
        sets: null,
        outcome: "pending",
      },
    ]);
    expect(rows).toEqual([
      { round: 1, court: 2, a: ["a", "b"], b: ["c", "d"], sa: 23, sb: 19 },
      { round: 1, court: 1, a: ["e", "f"], b: ["g", "h"], sa: null, sb: null },
    ]);
  });
});

describe("court ladder settings", () => {
  it("defaults match Mandarin Slam 27", () => {
    expect(courtLadderSettingsFromRow(null)).toMatchObject({
      courts: 4,
      rounds: 8,
      match_minutes: 15,
      scoring: "points",
    });
    expect(courtLadderSettingsFromRow({ courts: 99 })).toEqual(DEFAULT_COURT_LADDER_SETTINGS);
    expect(CourtLadderSettingsSchema.parse({ courts: "3", end_time: "" })).toMatchObject({
      courts: 3,
      end_time: null,
    });
  });

  it("fits 8 rounds into 15:00–17:30 and ends play at 17:24", () => {
    const s = DEFAULT_COURT_LADDER_SETTINGS;
    expect(roundsThatFit(s, "15:00")).toBe(8);
    const slots = ladderSchedule(s, "15:00");
    expect(slots[0]).toEqual({ round: 1, start: "15:10", end: "15:25" });
    expect(slots[7]).toEqual({ round: 8, start: "17:09", end: "17:24" });
    expect(roundsThatFit({ ...s, end_time: null }, "15:00")).toBeNull();
    expect(ladderSchedule(s, null)).toEqual([]);
  });
});
