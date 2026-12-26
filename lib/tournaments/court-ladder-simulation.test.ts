import { describe, expect, it } from "vitest";
import {
  buildLadderRound,
  computeLadderStandings,
  isRoundComplete,
  ladderDestinations,
  ladderMatchesFromRows,
  ladderRngSeed,
  ladderWinner,
  pairHistory,
  restValue,
  restsByRound,
  type LadderMatch,
} from "./court-ladder";
import { buildLadderView, ladderJoinedRounds, type LadderSourceRow } from "./court-ladder-view";
import { DEFAULT_COURT_LADDER_SETTINGS } from "@/lib/validators/court-ladder";

// Mandarin Slam dry run: 16 players, 4 courts, 8 rounds, open tie-break points.
const P = Array.from({ length: 16 }, (_, i) => `p${String(i + 1).padStart(2, "0")}`);
const seedRank = new Map(P.map((id, i) => [id, i + 1] as const));
const TID = "b71c5599-8a22-4b5a-86a5-10723f3bc646";

function round1(): LadderMatch[] {
  const built = buildLadderRound({
    round: 1,
    order: P,
    previous: [],
    courts: 4,
    rngSeed: ladderRngSeed(TID, 1),
  });
  if (!built.ok) throw new Error(built.error);
  return built.draw.matches.map((m) => ({
    round: 1,
    court: m.court,
    a: m.a,
    b: m.b,
    sa: null,
    sb: null,
  }));
}

const score = (ms: LadderMatch[], scores: Array<[number, number]>) =>
  ms.map((m, i) => ({ ...m, sa: scores[i][0], sb: scores[i][1] }));

describe("Mandarin Slam — hand-computed round 1", () => {
  const r1 = score(round1(), [
    [21, 17],
    [15, 12],
    [19, 20],
    [14, 9],
  ]);

  it("round 1 = seeds 1+4 vs 2+3 on every court", () => {
    expect(r1.map((m) => [m.a, m.b])).toEqual([
      [
        ["p01", "p04"],
        ["p02", "p03"],
      ],
      [
        ["p05", "p08"],
        ["p06", "p07"],
      ],
      [
        ["p09", "p12"],
        ["p10", "p11"],
      ],
      [
        ["p13", "p16"],
        ["p14", "p15"],
      ],
    ]);
  });

  it("standings: own pair points → difference → seed", () => {
    const rows = computeLadderStandings({
      playerIds: P,
      seedRank,
      matches: r1,
      restPoints: "round_average",
    });
    expect(rows.map((r) => [r.player_id, r.points, r.diff])).toEqual([
      ["p01", 21, 4],
      ["p04", 21, 4],
      ["p10", 20, 1],
      ["p11", 20, 1],
      ["p09", 19, -1],
      ["p12", 19, -1],
      ["p02", 17, -4],
      ["p03", 17, -4],
      ["p05", 15, 3],
      ["p08", 15, 3],
      ["p13", 14, 5],
      ["p16", 14, 5],
      ["p06", 12, -3],
      ["p07", 12, -3],
      ["p14", 9, -5],
      ["p15", 9, -5],
    ]);
    expect(rows.find((r) => r.player_id === "p10")!.wins).toBe(1);
    expect(rows.find((r) => r.player_id === "p09")!.wins).toBe(0);
  });

  it("round 2 movement: winners up, losers down, court-1 winners and court-4 losers stay", () => {
    const dest = ladderDestinations(r1);
    expect(["p01", "p04"].map((id) => dest.get(id))).toEqual([1, 1]);
    expect(["p02", "p03"].map((id) => dest.get(id))).toEqual([2, 2]);
    expect(["p05", "p08"].map((id) => dest.get(id))).toEqual([1, 1]);
    expect(["p06", "p07"].map((id) => dest.get(id))).toEqual([3, 3]);
    expect(["p10", "p11"].map((id) => dest.get(id))).toEqual([2, 2]);
    expect(["p09", "p12"].map((id) => dest.get(id))).toEqual([4, 4]);
    expect(["p13", "p16"].map((id) => dest.get(id))).toEqual([3, 3]);
    expect(["p14", "p15"].map((id) => dest.get(id))).toEqual([4, 4]);

    const r2 = buildLadderRound({
      round: 2,
      order: P,
      previous: r1,
      courts: 4,
      rngSeed: ladderRngSeed(TID, 2),
    });
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    expect(r2.draw.ladder).toBe(true);
    const h = pairHistory(r1);
    for (const m of r2.draw.matches) {
      expect(m.repeat).toBe(false);
      expect(h.partners(...m.a)).toBe(0);
      expect(h.partners(...m.b)).toBe(0);
      const four = [...m.a, ...m.b].sort();
      expect(four.every((id) => dest.get(id) === m.court)).toBe(true);
    }
  });

  it("a points-only correction after the next round exists recomputes the table", () => {
    const fixed = r1.map((m) => (m.court === 1 ? { ...m, sa: 23 } : m));
    const rows = computeLadderStandings({
      playerIds: P,
      seedRank,
      matches: fixed,
      restPoints: "round_average",
    });
    expect(rows[0]).toMatchObject({ player_id: "p01", points: 23, diff: 6 });
    expect(ladderDestinations(fixed)).toEqual(ladderDestinations(r1));
  });
});

describe("Mandarin Slam — withdrawal to 15 players, sit-out points", () => {
  const r1 = score(round1(), [
    [21, 17],
    [15, 12],
    [19, 20],
    [14, 9],
  ]);
  const withdrawn = new Set(["p16"]);
  const active = P.filter((id) => !withdrawn.has(id));
  const order = computeLadderStandings({
    playerIds: P,
    seedRank,
    matches: r1,
    restPoints: "round_average",
    withdrawn,
  })
    .map((r) => r.player_id)
    .filter((id) => !withdrawn.has(id));

  const built = buildLadderRound({
    round: 2,
    order,
    previous: r1,
    courts: 4,
    rngSeed: ladderRngSeed(TID, 2),
  });

  it("falls back to regrouping by the table: 3 courts, the 3 lowest rest", () => {
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.draw.ladder).toBe(false);
    expect(built.draw.matches).toHaveLength(3);
    expect(built.draw.rest.sort()).toEqual(["p07", "p14", "p15"]);
    expect(built.draw.matches[0]).toMatchObject({
      a: ["p01", "p11"],
      b: ["p04", "p10"],
      repeat: false,
    });
    const used = built.draw.matches.flatMap((m) => [...m.a, ...m.b]);
    expect(used).not.toContain("p16");
    expect(new Set(used).size).toBe(12);
    expect(active.every((id) => used.includes(id) || built.draw.rest.includes(id))).toBe(true);
  });

  it("sit-out value = round average rounded to 0.5 (86 / 6 = 14.33 → 14.5)", () => {
    if (!built.ok) return;
    const r2 = score(
      built.draw.matches.map((m) => ({
        round: 2,
        court: m.court,
        a: m.a,
        b: m.b,
        sa: null,
        sb: null,
      })),
      [
        [18, 16],
        [11, 21],
        [13, 7],
      ],
    );
    expect(restValue(r2)).toBe(14.5);
    const all = [...r1, ...r2];
    const rows = computeLadderStandings({
      playerIds: P,
      seedRank,
      matches: all,
      restPoints: "round_average",
      withdrawn,
    });
    const by = new Map(rows.map((r) => [r.player_id, r]));
    expect(by.get("p15")).toMatchObject({ points: 9 + 14.5, rests: 1, played: 1 });
    expect(by.get("p07")).toMatchObject({ points: 12 + 14.5, rests: 1, played: 1 });
    // Withdrawn after round 1: no sit-out points afterwards.
    expect(by.get("p16")).toMatchObject({ points: 14, rests: 0, played: 1 });
    expect(by.get("p01")).toMatchObject({ points: 21 + 18, diff: 4 + 2, played: 2 });

    // Round 3: those who rested play, rotation picks others.
    const order3 = rows.map((r) => r.player_id).filter((id) => !withdrawn.has(id));
    const b3 = buildLadderRound({
      round: 3,
      order: order3,
      previous: all,
      courts: 4,
      rngSeed: ladderRngSeed(TID, 3),
    });
    expect(b3.ok).toBe(true);
    if (!b3.ok) return;
    expect(b3.draw.rest).toHaveLength(3);
    for (const id of ["p07", "p14", "p15"]) expect(b3.draw.rest).not.toContain(id);
  });

  it("no sit-out points while the round is incomplete", () => {
    if (!built.ok) return;
    const r2 = built.draw.matches.map((m, i) => ({
      round: 2,
      court: m.court,
      a: m.a,
      b: m.b,
      sa: i === 0 ? 18 : null,
      sb: i === 0 ? 16 : null,
    }));
    const rows = computeLadderStandings({
      playerIds: P,
      seedRank,
      matches: [...r1, ...r2],
      restPoints: "round_average",
      withdrawn,
    });
    expect(rows.find((r) => r.player_id === "p15")).toMatchObject({ points: 9, rests: 0 });
  });
});

describe("late entry", () => {
  const row = (round: number, court: number, ids: string[], created: string): LadderSourceRow => ({
    id: `${round}-${court}`,
    round,
    bracket_slot: court,
    p1_id: ids[0],
    p1_partner_id: ids[1],
    p2_id: ids[2],
    p2_partner_id: ids[3],
    sets: [{ p1: 10, p2: 8 }],
    outcome: "completed",
    winner_side: "p1",
    created_at: created,
  });
  const parts = [...P.slice(0, 4), "late"].map((id, i) => ({
    player_id: id,
    seed: i + 1,
    withdrawn: false,
    status: "approved",
    registered_at: id === "late" ? "2026-12-26T12:40:00Z" : "2026-12-23T10:00:00Z",
  }));
  const rows = [
    row(1, 1, P.slice(0, 4), "2026-12-26T12:05:00Z"),
    row(2, 1, [P[0], P[2], P[1], P[3]], "2026-12-26T12:25:00Z"),
  ];

  it("joins from the next round created after registration", () => {
    expect(ladderJoinedRounds(parts, rows).get("late")).toBe(3);
    expect(
      ladderJoinedRounds(parts, [...rows, row(3, 1, P.slice(0, 4), "2026-12-26T12:45:00Z")]).get(
        "late",
      ),
    ).toBe(3);
    expect(ladderJoinedRounds(parts, rows).has("p01")).toBe(false);
  });

  it("gets no sit-out points for rounds before joining", () => {
    const view = buildLadderView({
      settings: { ...DEFAULT_COURT_LADDER_SETTINGS, courts: 1 },
      startTime: "15:00",
      participants: parts,
      rows,
    });
    expect(view.rounds.every((r) => !r.rest.includes("late"))).toBe(true);
    expect(view.standings.find((r) => r.player_id === "late")).toMatchObject({
      points: 0,
      rests: 0,
    });
    expect(view.activeIds).toContain("late");
  });
});

describe("retirement and walkover", () => {
  it("retirement: points as they stood, the retiring pair loses even when ahead", () => {
    const [m] = ladderMatchesFromRows([
      {
        round: 1,
        bracket_slot: 1,
        p1_id: "a",
        p1_partner_id: "b",
        p2_id: "c",
        p2_partner_id: "d",
        sets: [{ p1: 9, p2: 6 }],
        outcome: "retired_p1",
        winner_side: "p2",
      },
    ]);
    expect(ladderWinner(m)).toBe("b");
    expect(isRoundComplete([m])).toBe(true);
    const rows = computeLadderStandings({
      playerIds: ["a", "b", "c", "d"],
      seedRank: new Map(),
      matches: [m],
      restPoints: "none",
    });
    const by = new Map(rows.map((r) => [r.player_id, r]));
    expect(by.get("a")).toMatchObject({ points: 9, diff: 3, wins: 0 });
    expect(by.get("c")).toMatchObject({ points: 6, diff: -3, wins: 1 });
  });

  it("walkover 0:0 completes the round and moves the present pair up", () => {
    const ms = ladderMatchesFromRows([
      {
        round: 1,
        bracket_slot: 1,
        p1_id: "a",
        p1_partner_id: "b",
        p2_id: "c",
        p2_partner_id: "d",
        sets: [{ p1: 12, p2: 10 }],
        outcome: "completed",
        winner_side: "p1",
      },
      {
        round: 1,
        bracket_slot: 2,
        p1_id: "e",
        p1_partner_id: "f",
        p2_id: "g",
        p2_partner_id: "h",
        sets: [{ p1: 0, p2: 0 }],
        outcome: "walkover_p2",
        winner_side: "p2",
      },
    ]);
    expect(isRoundComplete(ms)).toBe(true);
    const dest = ladderDestinations(ms);
    expect(dest.get("g")).toBe(1);
    expect(dest.get("e")).toBe(2);
    expect(restValue(ms)).toBe(5.5);
  });

  it("a level completed score never completes a round (deciding point required)", () => {
    const [m] = ladderMatchesFromRows([
      {
        round: 1,
        bracket_slot: 1,
        p1_id: "a",
        p1_partner_id: "b",
        p2_id: "c",
        p2_partner_id: "d",
        sets: [{ p1: 7, p2: 7 }],
        outcome: "completed",
        winner_side: null,
      },
    ]);
    expect(ladderWinner(m)).toBeNull();
    expect(isRoundComplete([m])).toBe(false);
  });
});

describe("tie-breaks", () => {
  const seeds = new Map(
    ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8"].map((id, i) => [id, i + 1]),
  );
  it("equal points and difference → better seed", () => {
    const ms: LadderMatch[] = [
      { round: 1, court: 1, a: ["s1", "s4"], b: ["s2", "s3"], sa: 15, sb: 13 },
      { round: 2, court: 1, a: ["s1", "s3"], b: ["s2", "s4"], sa: 12, sb: 14 },
    ];
    const rows = computeLadderStandings({
      playerIds: ["s1", "s2", "s3", "s4"],
      seedRank: seeds,
      matches: ms,
      restPoints: "none",
    });
    // s4 15+14=29 (+4); s1 15+12=27 (0); s2 13+14=27 (0); s3 13+12=25 (−4).
    expect(rows.map((r) => [r.player_id, r.points, r.diff])).toEqual([
      ["s4", 29, 4],
      ["s1", 27, 0],
      ["s2", 27, 0],
      ["s3", 25, -4],
    ]);
  });

  it("equal points → bigger difference first, regardless of seed", () => {
    const ms: LadderMatch[] = [
      { round: 1, court: 1, a: ["s1", "s4"], b: ["s2", "s3"], sa: 15, sb: 13 },
      { round: 1, court: 2, a: ["s5", "s8"], b: ["s6", "s7"], sa: 15, sb: 10 },
    ];
    const rows = computeLadderStandings({
      playerIds: [...seeds.keys()],
      seedRank: seeds,
      matches: ms,
      restPoints: "none",
    });
    expect(rows.slice(0, 4).map((r) => r.player_id)).toEqual(["s5", "s8", "s1", "s4"]);
  });
});

describe("full Mandarin Slam simulation: 16 players × 8 rounds", () => {
  // Deterministic scores: stronger seeds score more, plus round noise.
  const pts = (pair: [string, string], round: number, court: number) =>
    8 + ((seedRank.get(pair[0])! * 7 + seedRank.get(pair[1])! * 3 + round * 5 + court) % 13);

  function simulate() {
    let all: LadderMatch[] = [];
    for (let round = 1; round <= 8; round++) {
      const order =
        round === 1
          ? P
          : computeLadderStandings({
              playerIds: P,
              seedRank,
              matches: all,
              restPoints: "round_average",
            }).map((r) => r.player_id);
      const built = buildLadderRound({
        round,
        order,
        previous: all,
        courts: 4,
        rngSeed: ladderRngSeed(TID, round),
      });
      if (!built.ok) throw new Error(built.error);
      const ms = built.draw.matches.map((m) => {
        let sa = pts(m.a, round, m.court);
        const sb = pts(m.b, round, m.court);
        if (sa === sb) sa += 1; // deciding point
        return { round, court: m.court, a: m.a, b: m.b, sa, sb, repeat: m.repeat };
      });
      if (round > 1) {
        const dest = ladderDestinations(all.filter((m) => m.round === round - 1));
        for (const m of ms) for (const id of [...m.a, ...m.b]) expect(dest.get(id)).toBe(m.court);
      }
      all = [...all, ...ms];
    }
    return all;
  }

  it("every round full, everyone plays 8, standings match an independent tally", () => {
    const all = simulate();
    expect(all).toHaveLength(32);
    const ref = new Map(P.map((id) => [id, { points: 0, diff: 0, played: 0, wins: 0 }]));
    for (const m of all) {
      for (const [pair, own, other] of [
        [m.a, m.sa!, m.sb!],
        [m.b, m.sb!, m.sa!],
      ] as const) {
        for (const id of pair) {
          const r = ref.get(id)!;
          r.points += own;
          r.diff += own - other;
          r.played += 1;
          if (own > other) r.wins += 1;
        }
      }
    }
    const expected = [...ref.entries()]
      .sort(
        ([x, a], [y, b]) =>
          b.points - a.points || b.diff - a.diff || seedRank.get(x)! - seedRank.get(y)!,
      )
      .map(([id, r]) => ({ player_id: id, ...r }));
    const rows = computeLadderStandings({
      playerIds: P,
      seedRank,
      matches: all,
      restPoints: "round_average",
    });
    expect(
      rows.map(({ player_id, points, diff, played, wins }) => ({
        player_id,
        points,
        diff,
        played,
        wins,
      })),
    ).toEqual(expected);
    expect(rows.every((r) => r.played === 8 && r.rests === 0)).toBe(true);
    expect(restsByRound(all, P).every((r) => r.rest.length === 0)).toBe(true);
    // Sum of all points = sum of all scores × 2 (both partners credited).
    const total = all.reduce((s, m) => s + (m.sa! + m.sb!) * 2, 0);
    expect(rows.reduce((s, r) => s + r.points, 0)).toBe(total);
  });

  it("a repeat partnership only when all three pairings on that court repeat", () => {
    const all = simulate();
    for (let round = 2; round <= 8; round++) {
      const h = pairHistory(all.filter((m) => m.round < round));
      for (const m of all.filter((x) => x.round === round)) {
        const [x0, x1] = m.a;
        const [y0, y1] = m.b;
        const options = [
          [
            [x0, x1],
            [y0, y1],
          ],
          [
            [x0, y0],
            [x1, y1],
          ],
          [
            [x0, y1],
            [x1, y0],
          ],
        ] as const;
        const repeats = (o: (typeof options)[number]) => o.some((p) => h.partners(p[0], p[1]) > 0);
        const actual = h.partners(x0, x1) > 0 || h.partners(y0, y1) > 0;
        if (actual) expect(options.every(repeats)).toBe(true);
      }
    }
  });
});
