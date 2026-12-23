// =============================================================================
// Unified rating replay — PlayTennis matches + Liga Tennisa (LT) matches on
// one chronological timeline.
//
// The production engine is the Postgres function `recalc_ratings_full`
// (supabase/migrations/20261203120000_unified_rating_replay.sql). This module
// is its TypeScript reference: same filters, same ordering, same math (the
// per-match deltas come from lib/rating/elo.ts, which the incremental
// recalc also uses). Vitest pins the rules here and the SQL output is
// reconciled against this implementation on production data.
//
// Rating keys:
//   – a PlayTennis profile → its profile id;
//   – an LT player linked to a profile (external_ratings) → that profile id
//     (one person, one rating);
//   – any other LT player → `x:<external_player_id>`, a hidden "shadow"
//     rating that exists only so LT opponents have a meaningful strength.
// =============================================================================

import {
  computeDoublesMatchEloDelta,
  computeMatchEloDelta,
  doublesStartElo,
  type MatchKind,
  type RatingConfig,
} from "./elo";

export type Discipline = "singles" | "doubles";
export type RatingSource = "playtennis" | "liga_tennisa";

/**
 * Starting rating of a shadow LT player, by the level of the first LT
 * tournament they played. LT splits its events into skill levels, so the
 * level is a much better prior than a flat 1000 — calibrated on the LT
 * ratings of linked players (median per level, rounded to 50).
 */
export const LT_LEVEL_SEEDS: Readonly<Record<string, number>> = {
  Rookies: 1000,
  Satellite: 1150,
  Futures: 1350,
  Challenger: 1600,
  Masters: 1700,
  Supreme: 1850,
};

/** Shadow seed for LT players seen only in events without a level (team cups etc.). */
export const LT_UNLEVELLED_SEED = 1250;

export type LtScore = {
  sets: Array<{ p1: number; p2: number }>;
  walkover: boolean;
  retired: boolean;
};

export type LtMatchInput = {
  id: string;
  /** ISO timestamp: played_at, or the tournament start when the time is unknown. */
  ts: string;
  tieKey: string;
  round: string;
  category: string | null;
  side1: [string | null, string | null];
  side2: [string | null, string | null];
  winnerSide: 1 | 2 | null;
  score: LtScore | null;
};

export type LtSkipReason =
  | "no_result"
  | "walkover"
  | "no_score"
  | "one_point_format"
  | "missing_player"
  | "self_match"
  | "mixed_sides"
  | "duplicate";

export type LtClassification =
  | {
      ok: true;
      discipline: Discipline;
      side1: string[];
      side2: string[];
      kind: MatchKind;
    }
  | { ok: false; reason: LtSkipReason };

/**
 * Decide whether an LT match is rated. Mirrors our own engine: only a match
 * that was actually played and has a winner counts; walkovers and unplayed
 * matches never move Elo. Doubles go to the doubles ladder (team = average).
 */
export function classifyLtMatch(m: LtMatchInput): LtClassification {
  if (m.winnerSide == null) return { ok: false, reason: "no_result" };
  if (m.score?.walkover) return { ok: false, reason: "walkover" };
  const sets = m.score?.sets ?? [];
  if (sets.length === 0) return { ok: false, reason: "no_score" };
  // "One Point Slam" style events: every "set" is a single point (1-0).
  if (sets.every((s) => s.p1 + s.p2 <= 1)) return { ok: false, reason: "one_point_format" };

  const [a1, a2] = m.side1;
  const [b1, b2] = m.side2;
  if (a1 == null || b1 == null) return { ok: false, reason: "missing_player" };
  if ((a2 == null) !== (b2 == null)) return { ok: false, reason: "mixed_sides" };
  const side1 = a2 == null ? [a1] : [a1, a2];
  const side2 = b2 == null ? [b1] : [b1, b2];
  if (new Set([...side1, ...side2]).size !== side1.length + side2.length) {
    return { ok: false, reason: "self_match" };
  }
  return {
    ok: true,
    discipline: side1.length === 2 ? "doubles" : "singles",
    side1,
    side2,
    kind: m.round === "final" ? "tournament_final" : "tournament",
  };
}

// Belarus has no DST (UTC+3 all year), so a fixed offset equals Europe/Minsk.
const MINSK_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Calendar day number in Europe/Minsk. */
export function minskDay(ts: string): number {
  return Math.floor((Date.parse(ts) + MINSK_OFFSET_MS) / DAY_MS);
}

function sidesSignature(side1: string[], side2: string[]): string {
  const a = [...side1].sort().join("+");
  const b = [...side2].sort().join("+");
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export type DuplicateIndex = Map<string, number[]>;

/** Index of our rated matches: same players (any side order) → Minsk days. */
export function buildDuplicateIndex(
  matches: Array<{ side1: string[]; side2: string[]; ts: string }>,
): DuplicateIndex {
  const idx: DuplicateIndex = new Map();
  for (const m of matches) {
    const key = sidesSignature(m.side1, m.side2);
    const days = idx.get(key) ?? [];
    days.push(minskDay(m.ts));
    idx.set(key, days);
  }
  return idx;
}

/**
 * The same real match can be recorded both on PlayTennis and on LT when every
 * player is linked. Ours wins: the LT copy is skipped when we have a rated
 * match with the same players within ±1 Minsk calendar day.
 */
export function isDuplicateOfOurMatch(
  idx: DuplicateIndex,
  side1: string[],
  side2: string[],
  ts: string,
): boolean {
  const days = idx.get(sidesSignature(side1, side2));
  if (!days) return false;
  const d = minskDay(ts);
  return days.some((x) => Math.abs(x - d) <= 1);
}

// ─── Replay core ─────────────────────────────────────────────────────────────

export type ReplayMatchEvent = {
  type: "match";
  id: string;
  source: RatingSource;
  ts: string;
  tieKey: string;
  discipline: Discipline;
  side1: string[];
  side2: string[];
  winnerSide: "p1" | "p2";
  kind: MatchKind;
};

/**
 * A rating_history row whose match was deleted: its delta stays applied at
 * its original time (deleting a match never reverted Elo before the replay
 * existed, and the replay must not silently change that).
 */
export type ReplayFixedEvent = {
  type: "fixed";
  id: string;
  ts: string;
  tieKey: string;
  discipline: Discipline;
  key: string;
  delta: number;
  k: number;
  multiplier: number;
};

export type ReplayEvent = ReplayMatchEvent | ReplayFixedEvent;

export type ReplayHistoryRow = {
  key: string;
  eventId: string;
  type: "match" | "fixed";
  source: RatingSource;
  discipline: Discipline;
  oldElo: number;
  newElo: number;
  k: number;
  multiplier: number;
  ts: string;
};

export type RatingState = { elo: number; count: number };

export type ReplayResult = {
  history: ReplayHistoryRow[];
  /** Final state keyed by `${key}|${discipline}`. */
  state: Map<string, RatingState>;
};

export function stateKey(key: string, discipline: Discipline): string {
  return `${key}|${discipline}`;
}

/** Deterministic order: time, then tie key (byte order), then id. */
export function compareEvents(a: ReplayEvent, b: ReplayEvent): number {
  const ta = Date.parse(a.ts);
  const tb = Date.parse(b.ts);
  if (ta !== tb) return ta - tb;
  if (a.tieKey !== b.tieKey) return a.tieKey < b.tieKey ? -1 : 1;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}

/**
 * Replay every event in chronological order starting from `seeds`
 * (`${key}|${discipline}` → starting Elo and rated-match count; missing keys
 * start at `defaultSeed` with zero matches). The count seed keeps matches
 * counted before rating history existed, so K-factors stay where they were.
 * Pure and deterministic: the input order of `events` does not matter.
 */
export function replayRatings(args: {
  cfg: RatingConfig;
  seeds: Map<string, RatingState>;
  defaultSeed: number;
  events: ReplayEvent[];
}): ReplayResult {
  const { cfg, seeds, defaultSeed } = args;
  const state = new Map<string, RatingState>();
  const get = (key: string, d: Discipline): RatingState => {
    const sk = stateKey(key, d);
    let s = state.get(sk);
    if (!s) {
      const seed = seeds.get(sk);
      s = seed ? { elo: seed.elo, count: seed.count } : { elo: defaultSeed, count: 0 };
      state.set(sk, s);
    }
    return s;
  };

  /** Current state without creating it (seeded ladders count as existing). */
  const peek = (key: string, d: Discipline): RatingState | undefined =>
    state.get(stateKey(key, d)) ?? seeds.get(stateKey(key, d));

  const history: ReplayHistoryRow[] = [];
  const ordered = [...args.events].sort(compareEvents);

  for (const ev of ordered) {
    if (ev.type === "fixed") {
      const s = get(ev.key, ev.discipline);
      const oldElo = s.elo;
      s.elo = oldElo + ev.delta;
      s.count += 1;
      history.push({
        key: ev.key,
        eventId: ev.id,
        type: "fixed",
        source: "playtennis",
        discipline: ev.discipline,
        oldElo,
        newElo: s.elo,
        k: ev.k,
        multiplier: ev.multiplier,
        ts: ev.ts,
      });
      continue;
    }

    const keys = [...ev.side1, ...ev.side2];
    const before = keys.map((k) => get(k, ev.discipline));
    if (ev.discipline === "doubles") {
      keys.forEach((k, i) => {
        const singles = peek(k, "singles");
        if (!singles) return;
        before[i].elo = doublesStartElo({
          doublesElo: before[i].elo,
          doublesMatches: before[i].count,
          singlesElo: singles.elo,
          singlesMatches: singles.count,
        });
      });
    }
    let updates: Array<{ newElo: number; k: number }>;
    let multiplier: number;

    if (ev.discipline === "doubles") {
      const u = computeDoublesMatchEloDelta({
        team1: [
          { elo: before[0].elo, matches: before[0].count },
          { elo: before[1].elo, matches: before[1].count },
        ],
        team2: [
          { elo: before[2].elo, matches: before[2].count },
          { elo: before[3].elo, matches: before[3].count },
        ],
        winnerSide: ev.winnerSide,
        kind: ev.kind,
        cfg,
      });
      multiplier = u.multiplier;
      updates = [...u.team1, ...u.team2].map((x) => ({ newElo: x.newElo, k: x.k }));
    } else {
      const u = computeMatchEloDelta({
        p1Elo: before[0].elo,
        p2Elo: before[1].elo,
        p1Matches: before[0].count,
        p2Matches: before[1].count,
        winnerSide: ev.winnerSide,
        kind: ev.kind,
        cfg,
      });
      multiplier = u.multiplier;
      updates = [
        { newElo: u.p1NewElo, k: u.k1 },
        { newElo: u.p2NewElo, k: u.k2 },
      ];
    }

    keys.forEach((key, i) => {
      const s = before[i];
      history.push({
        key,
        eventId: ev.id,
        type: "match",
        source: ev.source,
        discipline: ev.discipline,
        oldElo: s.elo,
        newElo: updates[i].newElo,
        k: updates[i].k,
        multiplier,
        ts: ev.ts,
      });
      s.elo = updates[i].newElo;
      s.count += 1;
    });
  }

  return { history, state };
}

// ─── Event assembly ──────────────────────────────────────────────────────────

export type OurMatchInput = {
  id: string;
  ts: string;
  tieKey: string;
  discipline: Discipline;
  side1: string[];
  side2: string[];
  winnerSide: "p1" | "p2";
  kind: MatchKind;
};

export type AssembleResult = {
  events: ReplayEvent[];
  /** Shadow seeds (`x:<id>|<discipline>` → Elo) for LT players without an account. */
  shadowSeeds: Map<string, number>;
  /** Level seeds of linked players (`<profile id>|<discipline>` → Elo), see `profileSeed`. */
  linkedLevelSeeds: Map<string, number>;
  ltRated: number;
  ltSkipped: Record<LtSkipReason, number>;
};

export function shadowKey(externalPlayerId: string): string {
  return `x:${externalPlayerId}`;
}

/**
 * Turn raw inputs into replay events: classify LT matches, map linked LT
 * players onto their profiles, drop LT copies of our own matches and derive
 * shadow seeds from the level of each LT player's first rated tournament.
 */
export function assembleEvents(args: {
  ourMatches: OurMatchInput[];
  ltMatches: LtMatchInput[];
  fixed: ReplayFixedEvent[];
  /** external_player_id → profile id for linked accounts. */
  links: Map<string, string>;
}): AssembleResult {
  const ltSkipped: Record<LtSkipReason, number> = {
    no_result: 0,
    walkover: 0,
    no_score: 0,
    one_point_format: 0,
    missing_player: 0,
    self_match: 0,
    mixed_sides: 0,
    duplicate: 0,
  };

  const events: ReplayEvent[] = [...args.fixed];
  const dupIdx = buildDuplicateIndex(args.ourMatches);
  for (const m of args.ourMatches) events.push({ type: "match", source: "playtennis", ...m });

  const mapKey = (extId: string) => args.links.get(extId) ?? shadowKey(extId);
  const ltEvents: Array<ReplayMatchEvent & { category: string | null; rawSides: string[] }> = [];

  for (const m of args.ltMatches) {
    const c = classifyLtMatch(m);
    if (!c.ok) {
      ltSkipped[c.reason] += 1;
      continue;
    }
    const side1 = c.side1.map(mapKey);
    const side2 = c.side2.map(mapKey);
    const allLinked = [...c.side1, ...c.side2].every((x) => args.links.has(x));
    if (allLinked && isDuplicateOfOurMatch(dupIdx, side1, side2, m.ts)) {
      ltSkipped.duplicate += 1;
      continue;
    }
    ltEvents.push({
      type: "match",
      id: m.id,
      source: "liga_tennisa",
      ts: m.ts,
      tieKey: m.tieKey,
      discipline: c.discipline,
      side1,
      side2,
      winnerSide: m.winnerSide === 1 ? "p1" : "p2",
      kind: c.kind,
      category: m.category,
      rawSides: [...c.side1, ...c.side2],
    });
  }

  // Level of the first levelled LT event per (LT player, discipline).
  const levelSeeds = new Map<string, number>();
  for (const ev of [...ltEvents].sort(compareEvents)) {
    const levelSeed = ev.category != null ? LT_LEVEL_SEEDS[ev.category] : undefined;
    if (levelSeed === undefined) continue;
    for (const extId of ev.rawSides) {
      const sk = stateKey(shadowKey(extId), ev.discipline);
      if (!levelSeeds.has(sk)) levelSeeds.set(sk, levelSeed);
    }
  }

  const shadowSeeds = new Map<string, number>();
  const linkedLevelSeeds = new Map<string, number>();
  for (const ev of ltEvents) {
    for (const extId of ev.rawSides) {
      const seed = levelSeeds.get(stateKey(shadowKey(extId), ev.discipline));
      const profileId = args.links.get(extId);
      if (profileId) {
        if (seed !== undefined) linkedLevelSeeds.set(stateKey(profileId, ev.discipline), seed);
      } else {
        shadowSeeds.set(stateKey(shadowKey(extId), ev.discipline), seed ?? LT_UNLEVELLED_SEED);
      }
    }
  }

  for (const ev of ltEvents) {
    events.push({
      type: "match",
      id: ev.id,
      source: ev.source,
      ts: ev.ts,
      tieKey: ev.tieKey,
      discipline: ev.discipline,
      side1: ev.side1,
      side2: ev.side2,
      winnerSide: ev.winnerSide,
      kind: ev.kind,
    });
  }

  return { events, shadowSeeds, linkedLevelSeeds, ltRated: ltEvents.length, ltSkipped };
}

/**
 * Starting point of a profile's ladder for the replay: the current rating
 * minus every match delta already recorded (i.e. the quiz / LT-import seed
 * plus manual adjustments), and the same for the match counter. A ladder that
 * was never touched (default 1000, no history at all) of a linked player
 * starts from the level of their first LT event instead, like a shadow.
 */
export function profileSeed(args: {
  currentElo: number;
  ratedCount: number;
  matchDeltaSum: number;
  matchRows: number;
  anyHistoryRows: number;
  defaultElo: number;
  linkedLevelSeed: number | undefined;
}): RatingState {
  const untouched =
    args.anyHistoryRows === 0 && args.ratedCount === 0 && args.currentElo === args.defaultElo;
  if (untouched && args.linkedLevelSeed !== undefined) {
    return { elo: args.linkedLevelSeed, count: 0 };
  }
  return {
    elo: args.currentElo - args.matchDeltaSum,
    count: Math.max(0, args.ratedCount - args.matchRows),
  };
}
