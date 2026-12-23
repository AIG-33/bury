// Round-1 seeding of a Mexicano (court_ladder) tournament. Pure — the data
// comes from court-ladder-seeding-data.ts. Spec: docs/tournament-formats/mexicano.md.

import { mulberry32 } from "./draw";
import type { SeedingMethod } from "./schema";
import type { LadderSeedingRating } from "@/lib/validators/court-ladder";

export type LadderSeedCandidate = {
  player_id: string;
  isGuest: boolean;
  ptSingles: number | null;
  ptSinglesCount: number;
  ptDoubles: number | null;
  ptDoublesCount: number;
  /** Liga Tennisa rating: the account's LT link or the guest's LT player. */
  ltSingles: number | null;
  ltDoubles: number | null;
  /**
   * Guests only: PlayTennis-scale Elo our rating replay computes from the
   * linked LT player's matches (external_player_ratings).
   */
  replaySingles: number | null;
  replayDoubles: number | null;
};

export type LadderSeedSource =
  | "pt_doubles"
  | "pt_singles"
  | "replay_doubles"
  | "replay_singles"
  | "lt_doubles"
  | "lt_singles"
  | "none";

export type LadderSeedEntry = {
  player_id: string;
  /** 1 = top seed. */
  seed: number;
  elo: number | null;
  source: LadderSeedSource;
  isGuest: boolean;
};

type Rated = { elo: number | null; source: LadderSeedSource };

function guestRating(c: LadderSeedCandidate, singlesFirst: boolean): Rated {
  const chain: Rated[] = singlesFirst
    ? [
        { elo: c.replaySingles, source: "replay_singles" },
        { elo: c.replayDoubles, source: "replay_doubles" },
        { elo: c.ltSingles, source: "lt_singles" },
        { elo: c.ltDoubles, source: "lt_doubles" },
      ]
    : [
        { elo: c.replayDoubles, source: "replay_doubles" },
        { elo: c.replaySingles, source: "replay_singles" },
        { elo: c.ltDoubles, source: "lt_doubles" },
        { elo: c.ltSingles, source: "lt_singles" },
      ];
  return chain.find((r) => r.elo != null) ?? { elo: null, source: "none" };
}

/**
 * The rating a player is seeded by.
 *   pt          — PT doubles Elo once the player has a rated doubles match,
 *                 otherwise PT singles Elo.
 *   doubles /
 *   singles     — that PT Elo only.
 *   lt_doubles  — LT doubles rating, then PT doubles / singles.
 * Guests have no PT Elo of their own: the replayed PT-scale Elo of their
 * linked LT player, then the raw LT rating; unlinked guests have none and
 * are seeded last.
 */
export function ladderSeedRating(c: LadderSeedCandidate, rating: LadderSeedingRating): Rated {
  if (c.isGuest) {
    if (rating === "lt_doubles") {
      return c.ltDoubles != null
        ? { elo: c.ltDoubles, source: "lt_doubles" }
        : c.ltSingles != null
          ? { elo: c.ltSingles, source: "lt_singles" }
          : { elo: null, source: "none" };
    }
    return guestRating(c, rating === "singles");
  }
  const ptDoubles: Rated = { elo: c.ptDoubles, source: "pt_doubles" };
  const ptSingles: Rated = { elo: c.ptSingles, source: "pt_singles" };
  const usable = (r: Rated) => r.elo != null;
  switch (rating) {
    case "singles":
      return usable(ptSingles) ? ptSingles : { elo: null, source: "none" };
    case "doubles":
      return usable(ptDoubles) ? ptDoubles : { elo: null, source: "none" };
    case "lt_doubles":
      if (c.ltDoubles != null) return { elo: c.ltDoubles, source: "lt_doubles" };
      break;
    case "pt":
      break;
  }
  if (c.ptDoublesCount > 0 && usable(ptDoubles)) return ptDoubles;
  if (usable(ptSingles)) return ptSingles;
  if (usable(ptDoubles)) return ptDoubles;
  return { elo: null, source: "none" };
}

/**
 * Round-1 seed list. `candidates` come in the manual order (stored seed,
 * then registration). rating = Elo high → low (no rating last, ties keep
 * the manual order); random = deterministic shuffle from `rngSeed`;
 * manual = as given. Ratings are filled in for every method (display).
 */
export function rankLadderSeeds(opts: {
  candidates: LadderSeedCandidate[];
  method: SeedingMethod;
  rating: LadderSeedingRating;
  rngSeed: number;
}): LadderSeedEntry[] {
  const { candidates, method, rating, rngSeed } = opts;
  const rated = candidates.map((c, i) => ({ c, i, r: ladderSeedRating(c, rating) }));
  let ordered = rated;
  if (method === "rating") {
    ordered = [...rated].sort((x, y) => {
      if (x.r.elo == null && y.r.elo == null) return x.i - y.i;
      if (x.r.elo == null) return 1;
      if (y.r.elo == null) return -1;
      return y.r.elo - x.r.elo || x.i - y.i;
    });
  } else if (method === "random") {
    const rng = mulberry32(rngSeed);
    ordered = [...rated];
    for (let i = ordered.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
    }
  }
  return ordered.map(({ c, r }, i) => ({
    player_id: c.player_id,
    seed: i + 1,
    elo: r.elo,
    source: r.source,
    isGuest: c.isGuest,
  }));
}
