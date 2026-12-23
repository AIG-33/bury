import { describe, expect, it } from "vitest";
import {
  ladderSeedRating,
  rankLadderSeeds,
  type LadderSeedCandidate,
} from "./court-ladder-seeding";
import { buildLadderRound } from "./court-ladder";

const base: LadderSeedCandidate = {
  player_id: "x",
  isGuest: false,
  ptSingles: null,
  ptSinglesCount: 0,
  ptDoubles: null,
  ptDoublesCount: 0,
  ltSingles: null,
  ltDoubles: null,
  replaySingles: null,
  replayDoubles: null,
};
const c = (id: string, over: Partial<LadderSeedCandidate>): LadderSeedCandidate => ({
  ...base,
  player_id: id,
  ...over,
});

describe("ladderSeedRating — PT Elo", () => {
  it("uses doubles Elo once the player has rated doubles matches", () => {
    const p = c("a", { ptSingles: 1700, ptSinglesCount: 30, ptDoubles: 1230, ptDoublesCount: 31 });
    expect(ladderSeedRating(p, "pt")).toEqual({ elo: 1230, source: "pt_doubles" });
  });

  it("falls back to singles Elo without doubles matches", () => {
    const p = c("a", { ptSingles: 1540, ptSinglesCount: 4, ptDoubles: 1000, ptDoublesCount: 0 });
    expect(ladderSeedRating(p, "pt")).toEqual({ elo: 1540, source: "pt_singles" });
  });

  it("guests: replayed PT-scale Elo of the LT player, then raw LT, unlinked = none", () => {
    const g = { isGuest: true };
    expect(ladderSeedRating(c("g", { ...g, replayDoubles: 1290, ltDoubles: 1248 }), "pt")).toEqual({
      elo: 1290,
      source: "replay_doubles",
    });
    expect(ladderSeedRating(c("g", { ...g, replaySingles: 1300, ltDoubles: 1248 }), "pt")).toEqual({
      elo: 1300,
      source: "replay_singles",
    });
    expect(ladderSeedRating(c("g", { ...g, ltDoubles: 1248 }), "pt")).toEqual({
      elo: 1248,
      source: "lt_doubles",
    });
    expect(ladderSeedRating(c("g", g), "pt")).toEqual({ elo: null, source: "none" });
  });

  it("lt_doubles mode keeps the LT rating first", () => {
    const p = c("a", { ltDoubles: 1640, ptDoubles: 1230, ptDoublesCount: 31 });
    expect(ladderSeedRating(p, "lt_doubles")).toEqual({ elo: 1640, source: "lt_doubles" });
    expect(ladderSeedRating(c("b", { ptDoubles: 1230, ptDoublesCount: 31 }), "lt_doubles")).toEqual(
      { elo: 1230, source: "pt_doubles" },
    );
  });
});

describe("rankLadderSeeds", () => {
  const candidates = [
    c("low", { ptSingles: 1100, ptSinglesCount: 5 }),
    c("unlinked", { isGuest: true }),
    c("top", { ptDoubles: 1550, ptDoublesCount: 10 }),
    c("guest", { isGuest: true, replayDoubles: 1500 }),
    c("tieA", { ptDoubles: 1300, ptDoublesCount: 3 }),
    c("tieB", { ptDoubles: 1300, ptDoublesCount: 3 }),
  ];

  it("rating: Elo high → low, unrated last, ties keep the manual order", () => {
    const r = rankLadderSeeds({ candidates, method: "rating", rating: "pt", rngSeed: 1 });
    expect(r.map((e) => e.player_id)).toEqual(["top", "guest", "tieA", "tieB", "low", "unlinked"]);
    expect(r.map((e) => e.seed)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("manual keeps the given order; random is a deterministic shuffle", () => {
    const manual = rankLadderSeeds({ candidates, method: "manual", rating: "pt", rngSeed: 1 });
    expect(manual.map((e) => e.player_id)).toEqual(candidates.map((x) => x.player_id));
    const a = rankLadderSeeds({ candidates, method: "random", rating: "pt", rngSeed: 9 });
    const b = rankLadderSeeds({ candidates, method: "random", rating: "pt", rngSeed: 9 });
    expect(a).toEqual(b);
    expect(new Set(a.map((e) => e.player_id))).toEqual(new Set(manual.map((e) => e.player_id)));
  });

  it("round 1 from the seeds: strongest four on court 1, 1+4 vs 2+3", () => {
    const eight = Array.from({ length: 8 }, (_, i) =>
      c(`p${i}`, { ptDoubles: 1000 + i * 10, ptDoublesCount: 1 }),
    );
    const seeds = rankLadderSeeds({
      candidates: eight,
      method: "rating",
      rating: "pt",
      rngSeed: 1,
    });
    const built = buildLadderRound({
      round: 1,
      order: seeds.map((e) => e.player_id),
      previous: [],
      courts: 4,
      rngSeed: 1,
    });
    if (!built.ok) throw new Error(built.error);
    expect(built.draw.matches).toEqual([
      { court: 1, a: ["p7", "p4"], b: ["p6", "p5"], repeat: false },
      { court: 2, a: ["p3", "p0"], b: ["p2", "p1"], repeat: false },
    ]);
  });
});
