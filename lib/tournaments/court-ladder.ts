// =============================================================================
// Mexicano (court_ladder): rotating-partner doubles ladder.
//
// Individual players, doubles matches. Round 1 groups players into fours by
// seed (court 1 = top four) and pairs seed 1+4 vs 2+3 inside every four;
// afterwards winners move one court up and losers one court down (court-1
// winners and last-court losers stay). Of the three ways to pair the four
// players on a court, one without a repeat partner is always chosen when it
// exists (the arriving pairs just played together, so they are always split);
// only when every option repeats does the one with the fewest / oldest
// repeats win. Remaining ties: fewer repeat opponents, then a PRNG seeded from
// the tournament id + round, so the same results always produce the same
// draw. Incomplete ladders (player count not a multiple of 4, or more players
// than courts × 4) fall back to regrouping by standings with rest rotation.
// Full spec: docs/tournament-formats/mexicano.md.
// =============================================================================

import { mulberry32 } from "./draw";
import type { LadderRestPoints } from "@/lib/validators/court-ladder";

export type LadderPair = [string, string];

export type LadderMatch = {
  round: number;
  court: number;
  a: LadderPair;
  b: LadderPair;
  /** Points (or games) of pair a / b; null while unplayed. */
  sa: number | null;
  sb: number | null;
  /**
   * Winner fixed by the outcome (retirement / walkover) rather than by the
   * points — the score then is whatever stood at the stoppage and may be level.
   */
  winner?: "a" | "b" | null;
};

export type LadderDrawMatch = {
  court: number;
  a: LadderPair;
  b: LadderPair;
  /** A pair already partnered earlier — only when all three pairings on this court repeat. */
  repeat: boolean;
};

export type LadderRoundDraw = {
  round: number;
  matches: LadderDrawMatch[];
  /** Players sitting this round out (incomplete ladder only). */
  rest: string[];
  /** true = built by the up/down movement rule, false = by order (round 1 / fallback). */
  ladder: boolean;
};

export type LadderDrawError = "not_enough_players" | "previous_round_incomplete";

/** FNV-1a of `${tournamentId}:${round}` — the per-round PRNG seed. */
export function ladderRngSeed(tournamentId: string, round: number): number {
  const s = `${tournamentId}:${round}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Whether the up/down movement rule applies: n is a multiple of 4 and fits the courts. */
export function isFullLadder(playerCount: number, courts: number): boolean {
  return playerCount >= 4 && playerCount % 4 === 0 && playerCount <= courts * 4;
}

/** Number of courts actually used by a round with this many players. */
export function courtsInUse(playerCount: number, courts: number): number {
  return Math.min(courts, Math.floor(playerCount / 4));
}

const key = (x: string, y: string) => (x < y ? `${x}|${y}` : `${y}|${x}`);

export type PairHistory = {
  partners: (x: string, y: string) => number;
  opponents: (x: string, y: string) => number;
  /** Latest round x and y were partners (0 = never). */
  lastPartnered: (x: string, y: string) => number;
};

export function pairHistory(matches: LadderMatch[]): PairHistory {
  const pa = new Map<string, number>();
  const op = new Map<string, number>();
  const last = new Map<string, number>();
  const inc = (m: Map<string, number>, x: string, y: string) =>
    m.set(key(x, y), (m.get(key(x, y)) ?? 0) + 1);
  for (const m of matches) {
    for (const p of [m.a, m.b]) {
      inc(pa, p[0], p[1]);
      last.set(key(p[0], p[1]), Math.max(last.get(key(p[0], p[1])) ?? 0, m.round));
    }
    for (const x of m.a) for (const y of m.b) inc(op, x, y);
  }
  return {
    partners: (x, y) => pa.get(key(x, y)) ?? 0,
    opponents: (x, y) => op.get(key(x, y)) ?? 0,
    lastPartnered: (x, y) => last.get(key(x, y)) ?? 0,
  };
}

export type PairUpMode = "ladder" | "order";

/**
 * Pair four players. `group` = [x0, x1, y0, y1]; options in preference
 * order: x0+y1 vs x1+y0 (seed 1+4 vs 2+3), x0+y0 vs x1+y1, x0+x1 vs y0+y1.
 * Ranked strictly: repeated pairs → total earlier partnerships → most recent
 * repeat (older is better) → in "ladder" mode the arriving pairs (x0,x1) and
 * (y0,y1) kept together last → repeat opponents. Final ties: the PRNG in
 * "ladder" mode, the preference order in "order" mode (round 1 / regrouping).
 */
export function pairUp(
  group: [string, string, string, string],
  history: PairHistory,
  rng: () => number,
  mode: PairUpMode,
): { a: LadderPair; b: LadderPair; repeat: boolean } {
  const [x0, x1, y0, y1] = group;
  const options: Array<{ a: LadderPair; b: LadderPair; keeps: boolean }> = [
    { a: [x0, y1], b: [x1, y0], keeps: false },
    { a: [x0, y0], b: [x1, y1], keeps: false },
    { a: [x0, x1], b: [y0, y1], keeps: true },
  ];
  const rank = (o: (typeof options)[number]): number[] => {
    const pa = history.partners(...o.a);
    const pb = history.partners(...o.b);
    return [
      (pa > 0 ? 1 : 0) + (pb > 0 ? 1 : 0),
      pa + pb,
      Math.max(history.lastPartnered(...o.a), history.lastPartnered(...o.b)),
      mode === "ladder" && o.keeps ? 1 : 0,
      o.a.reduce((s, x) => s + o.b.reduce((t, y) => t + history.opponents(x, y), 0), 0),
    ];
  };
  const ranks = options.map(rank);
  const cmp = (x: number[], y: number[]) => {
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return 0;
  };
  const best = ranks.reduce((b, r) => (cmp(r, b) < 0 ? r : b));
  const tied = options.filter((_, i) => cmp(ranks[i], best) === 0);
  const pick = mode === "ladder" ? (tied[Math.floor(rng() * tied.length)] ?? tied[0]) : tied[0];
  return { a: pick.a, b: pick.b, repeat: best[0] > 0 };
}

/** "a" / "b" for a scored match, null while unplayed or level without a fixed winner. */
export function ladderWinner(m: LadderMatch): "a" | "b" | null {
  if (m.sa == null || m.sb == null) return null;
  if (m.winner) return m.winner;
  if (m.sa === m.sb) return null;
  return m.sa > m.sb ? "a" : "b";
}

const winnersLosers = (m: LadderMatch): { w: LadderPair; l: LadderPair } =>
  ladderWinner(m) === "a" ? { w: m.a, l: m.b } : { w: m.b, l: m.a };

/** Every match has both scores and a winner (decisive point = no ties). */
export function isRoundComplete(roundMatches: LadderMatch[]): boolean {
  return roundMatches.length > 0 && roundMatches.every((m) => ladderWinner(m) != null);
}

/**
 * Where each player of a completed full-ladder round plays next
 * (player id → court). Empty when the round can't drive the ladder.
 */
export function ladderDestinations(roundMatches: LadderMatch[]): Map<string, number> {
  const out = new Map<string, number>();
  if (!isRoundComplete(roundMatches)) return out;
  const prev = [...roundMatches].sort((x, y) => x.court - y.court);
  const k = prev.length;
  prev.forEach((m, c) => {
    const { w, l } = winnersLosers(m);
    const up = k === 1 ? 1 : c === 0 ? 1 : c;
    const down = k === 1 ? 1 : c === k - 1 ? k : c + 2;
    for (const id of w) out.set(id, up);
    for (const id of l) out.set(id, down);
  });
  return out;
}

/**
 * Build round `round`.
 *   – `order`: active players, best first (seed order for round 1, current
 *     standings afterwards) — used for round 1 and incomplete ladders.
 *   – `previous`: every match of rounds 1…round-1.
 * The ladder rule is used when the previous round was played by exactly the
 * current active players as a full ladder; otherwise players are regrouped
 * by `order` (withdrawals mid-event land here too).
 */
export function buildLadderRound(opts: {
  round: number;
  order: string[];
  previous: LadderMatch[];
  courts: number;
  rngSeed: number;
}): { ok: true; draw: LadderRoundDraw } | { ok: false; error: LadderDrawError } {
  const { round, order, previous, courts, rngSeed } = opts;
  if (order.length < 4) return { ok: false, error: "not_enough_players" };
  const rng = mulberry32(rngSeed);
  const history = pairHistory(previous);
  const prevRound = previous.filter((m) => m.round === round - 1);

  if (round > 1) {
    if (!isRoundComplete(prevRound)) return { ok: false, error: "previous_round_incomplete" };
    const active = new Set(order);
    const prevPlayers = prevRound.flatMap((m) => [...m.a, ...m.b]);
    const samePlayers =
      prevPlayers.length === active.size && prevPlayers.every((id) => active.has(id));
    if (samePlayers && isFullLadder(order.length, courts) && prevRound.length <= courts) {
      const sorted = [...prevRound].sort((x, y) => x.court - y.court);
      const k = sorted.length;
      const W = sorted.map((m) => winnersLosers(m).w);
      const L = sorted.map((m) => winnersLosers(m).l);
      const matches: LadderDrawMatch[] = [];
      for (let c = 0; c < k; c++) {
        const incoming: [LadderPair, LadderPair] =
          k === 1
            ? [W[0], L[0]]
            : c === 0
              ? [W[0], W[1]]
              : c === k - 1
                ? [L[c - 1], L[c]]
                : [L[c - 1], W[c + 1]];
        const { a, b, repeat } = pairUp([...incoming[0], ...incoming[1]], history, rng, "ladder");
        matches.push({ court: c + 1, a, b, repeat });
      }
      return { ok: true, draw: { round, matches, rest: [], ladder: true } };
    }
  }

  // Round 1 / incomplete ladder: rest rotation, then fours by order.
  const playing = courtsInUse(order.length, courts) * 4;
  const restCount = order.length - playing;
  let rest: string[] = [];
  if (restCount > 0) {
    const rests = new Map<string, number>(order.map((id) => [id, 0]));
    for (const r of restsByRound(previous, order)) {
      for (const id of r.rest) rests.set(id, (rests.get(id) ?? 0) + 1);
    }
    rest = order
      .map((id, i) => ({ id, i }))
      .sort((x, y) => (rests.get(x.id) ?? 0) - (rests.get(y.id) ?? 0) || y.i - x.i)
      .slice(0, restCount)
      .map((x) => x.id);
  }
  const restSet = new Set(rest);
  const play = order.filter((id) => !restSet.has(id));
  const matches: LadderDrawMatch[] = [];
  for (let c = 0; c < play.length / 4; c++) {
    const g = play.slice(c * 4, c * 4 + 4) as [string, string, string, string];
    const { a, b, repeat } = pairUp(g, history, rng, "order");
    matches.push({ court: c + 1, a, b, repeat });
  }
  return { ok: true, draw: { round, matches, rest, ladder: false } };
}

/**
 * Who sat out each round: everybody in `playerIds` missing from that round.
 * A withdrawn player stops "resting" after their last played round — pass
 * `withdrawn` so they don't collect rest points afterwards. A late entry is
 * not resting in the rounds created before they joined — pass `joinedRound`
 * (player id → first round they could be drawn into).
 */
export function restsByRound(
  matches: LadderMatch[],
  playerIds: string[],
  withdrawn: ReadonlySet<string> = new Set(),
  joinedRound: ReadonlyMap<string, number> = new Map(),
): Array<{ round: number; rest: string[] }> {
  const rounds = Array.from(new Set(matches.map((m) => m.round))).sort((a, b) => a - b);
  const lastRoundOf = new Map<string, number>();
  for (const m of matches) {
    for (const id of [...m.a, ...m.b]) {
      lastRoundOf.set(id, Math.max(lastRoundOf.get(id) ?? 0, m.round));
    }
  }
  return rounds.map((round) => {
    const inRound = new Set(
      matches.filter((m) => m.round === round).flatMap((m) => [...m.a, ...m.b]),
    );
    const rest = playerIds.filter(
      (id) =>
        !inRound.has(id) &&
        (joinedRound.get(id) ?? 1) <= round &&
        (!withdrawn.has(id) || (lastRoundOf.get(id) ?? 0) > round),
    );
    return { round, rest };
  });
}

/** Average score of all pairs in a round, rounded to 0.5 (rest compensation). */
export function restValue(roundMatches: LadderMatch[]): number {
  const scores = roundMatches.flatMap((m) => (m.sa != null && m.sb != null ? [m.sa, m.sb] : []));
  if (scores.length === 0) return 0;
  const avg = scores.reduce((s, x) => s + x, 0) / scores.length;
  return Math.round(avg * 2) / 2;
}

export type LadderStandingRow = {
  player_id: string;
  points: number;
  diff: number;
  played: number;
  wins: number;
  rests: number;
  /** 1 = top seed. Tie-break after points and diff. */
  seed_rank: number;
  /** Court of the player's latest scheduled match (null = none yet). */
  court: number | null;
  position: number;
};

/**
 * Standings: points (own pair's score summed) → point difference → seed.
 * Rest points (incomplete ladder) are only credited for complete rounds.
 */
export function computeLadderStandings(opts: {
  playerIds: string[];
  /** player id → 1-based seed rank. Missing players rank last. */
  seedRank: ReadonlyMap<string, number>;
  matches: LadderMatch[];
  restPoints: LadderRestPoints;
  withdrawn?: ReadonlySet<string>;
  joinedRound?: ReadonlyMap<string, number>;
}): LadderStandingRow[] {
  const { playerIds, seedRank, matches, restPoints, withdrawn, joinedRound } = opts;
  const rows = new Map<string, LadderStandingRow>();
  for (const id of playerIds) {
    rows.set(id, {
      player_id: id,
      points: 0,
      diff: 0,
      played: 0,
      wins: 0,
      rests: 0,
      seed_rank: seedRank.get(id) ?? Number.MAX_SAFE_INTEGER,
      court: null,
      position: 0,
    });
  }
  const sorted = [...matches].sort((x, y) => x.round - y.round || x.court - y.court);
  for (const m of sorted) {
    for (const id of [...m.a, ...m.b]) {
      const r = rows.get(id);
      if (r) r.court = m.court;
    }
    if (m.sa == null || m.sb == null) continue;
    const winner = ladderWinner(m);
    const credit = (pair: LadderPair, own: number, other: number, won: boolean) => {
      for (const id of pair) {
        const r = rows.get(id);
        if (!r) continue;
        r.points += own;
        r.diff += own - other;
        r.played += 1;
        if (won) r.wins += 1;
      }
    };
    credit(m.a, m.sa, m.sb, winner === "a");
    credit(m.b, m.sb, m.sa, winner === "b");
  }
  if (restPoints === "round_average") {
    for (const { round, rest } of restsByRound(matches, playerIds, withdrawn, joinedRound)) {
      const rm = matches.filter((m) => m.round === round);
      if (!isRoundComplete(rm)) continue;
      const value = restValue(rm);
      for (const id of rest) {
        const r = rows.get(id);
        if (!r) continue;
        r.points += value;
        r.rests += 1;
      }
    }
  }
  const out = [...rows.values()].sort(
    (x, y) =>
      y.points - x.points ||
      y.diff - x.diff ||
      x.seed_rank - y.seed_rank ||
      x.player_id.localeCompare(y.player_id),
  );
  out.forEach((r, i) => {
    r.position = i + 1;
  });
  return out;
}

/** Map DB match rows (doubles, round = round, bracket_slot = court) to ladder matches. */
export function ladderMatchesFromRows(
  rows: Array<{
    round: number | null;
    bracket_slot: number | null;
    p1_id: string | null;
    p1_partner_id: string | null;
    p2_id: string | null;
    p2_partner_id: string | null;
    sets: Array<{ p1: number; p2: number }> | null;
    outcome: string;
    winner_side?: "p1" | "p2" | null;
  }>,
): LadderMatch[] {
  const out: LadderMatch[] = [];
  for (const r of rows) {
    if (r.round == null || r.bracket_slot == null) continue;
    if (!r.p1_id || !r.p1_partner_id || !r.p2_id || !r.p2_partner_id) continue;
    const played = r.outcome !== "pending" && r.sets != null && r.sets.length > 0;
    const sa = played ? r.sets!.reduce((s, x) => s + x.p1, 0) : null;
    const sb = played ? r.sets!.reduce((s, x) => s + x.p2, 0) : null;
    const fixed = played && r.outcome !== "completed" && r.winner_side != null;
    out.push({
      round: r.round,
      court: r.bracket_slot,
      a: [r.p1_id, r.p1_partner_id],
      b: [r.p2_id, r.p2_partner_id],
      sa,
      sb,
      ...(fixed ? { winner: r.winner_side === "p1" ? ("a" as const) : ("b" as const) } : {}),
    });
  }
  return out;
}
