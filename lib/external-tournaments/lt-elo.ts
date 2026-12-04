import { z } from "zod";

// =============================================================================
// Liga Tennisa Elo snapshots — pure logic (IO lives in lt-elo-sync.ts).
//
// The league's public player page carries, per discipline, the Elo, the place
// in the ranking and `difference*Elo` — the change after the player's last
// match in that discipline. There is no public history, so we keep our own
// archive of observations and attribute a change to a match only when that is
// unambiguous:
//   * the Elo moved since the previous snapshot,
//   * exactly one new played-out result of the player in that discipline was
//     seen by our sync since that snapshot, and
//   * the league's own `difference*Elo` equals the observed move (±1 for
//     rounding).
// Anything else is archived as a plain snapshot (delta without a match).
// =============================================================================

export type LtDiscipline = "singles" | "doubles";
export const LT_DISCIPLINES: readonly LtDiscipline[] = ["singles", "doubles"];

export type LtEloReading = { elo: number | null; diff: number | null; rank: number | null };
export type LtPlayerElo = Record<LtDiscipline, LtEloReading>;

const num = z
  .number()
  .finite()
  .nullish()
  .transform((v) => (v == null ? null : Math.round(v)));

/** Only these numbers are read; every other field of the page (PII included) is dropped here. */
const LtPlayerPageNumbers = z.object({
  pageProps: z.object({
    eloPoints: num,
    doublesEloPoints: num,
    positionRanking: num,
    positionRankingDoubles: num,
    differenceElo: num,
    differenceDoublesElo: num,
  }),
});

const ELO_RANGE = (v: number | null) => (v != null && v > 0 && v <= 5000 ? v : null);
const RANK_RANGE = (v: number | null) => (v != null && v > 0 ? v : null);
// The league itself hides |change| ≥ 100 (calibration jumps), so do we.
const DIFF_RANGE = (v: number | null) => (v != null && Math.abs(v) < 100 ? v : null);

/** `/_next/data/{buildId}/players/{id}.json` → the rating numbers, or null if the shape is unknown. */
export function parseLtPlayerElo(json: unknown): LtPlayerElo | null {
  const parsed = LtPlayerPageNumbers.safeParse(json);
  if (!parsed.success) return null;
  const p = parsed.data.pageProps;
  const singles = {
    elo: ELO_RANGE(p.eloPoints),
    diff: DIFF_RANGE(p.differenceElo),
    rank: RANK_RANGE(p.positionRanking),
  };
  const doubles = {
    elo: ELO_RANGE(p.doublesEloPoints),
    diff: DIFF_RANGE(p.differenceDoublesElo),
    rank: RANK_RANGE(p.positionRankingDoubles),
  };
  if (singles.elo == null && doubles.elo == null) return null;
  return { singles, doubles };
}

/** A stored result of the player that could explain an Elo move. */
export type LtResultCandidate = {
  matchId: string;
  discipline: LtDiscipline;
  /** external_matches.result_seen_at */
  seenAt: string | null;
  playedAt: string | null;
  walkover: boolean;
};

/** Results synced long after they were played (archive backfill) never explain a fresh move. */
export const LT_MAX_RESULT_LAG_DAYS = 14;
const ROUNDING_SLACK = 1;

export type LtEloDecision =
  | { kind: "none" }
  | { kind: "unchanged" }
  | { kind: "baseline"; elo: number; delta: number | null; matchId: string | null }
  | { kind: "match"; elo: number; delta: number; matchId: string }
  | { kind: "snapshot"; elo: number; delta: number };

/** Fresh = played out (no W/O) and first seen by our sync after `since`. */
export function freshResults(
  candidates: readonly LtResultCandidate[],
  discipline: LtDiscipline,
  since: string | null,
): LtResultCandidate[] {
  const sinceMs = since ? Date.parse(since) : Number.NEGATIVE_INFINITY;
  return candidates.filter((c) => {
    if (c.discipline !== discipline || c.walkover || !c.seenAt) return false;
    const seen = Date.parse(c.seenAt);
    if (!(seen > sinceMs)) return false;
    if (c.playedAt) {
      const lagDays = (seen - Date.parse(c.playedAt)) / 86_400_000;
      if (lagDays > LT_MAX_RESULT_LAG_DAYS) return false;
    }
    return true;
  });
}

/**
 * What to archive for one discipline after reading the player page.
 *   prev        — stored lt_elo / lt_elo_at (null elo = never observed)
 *   lastMatchId — first observation only: the player's last match in this
 *                 discipline, verified by the caller to be the league's last
 *                 one too; `diff` is then that match's change.
 */
export function decideLtElo(input: {
  prev: { elo: number | null; since: string | null };
  reading: LtEloReading;
  discipline: LtDiscipline;
  candidates: readonly LtResultCandidate[];
  lastMatchId?: string | null;
}): LtEloDecision {
  const { prev, reading, discipline } = input;
  if (reading.elo == null) return { kind: "none" };
  if (prev.elo == null) {
    const matchId = input.lastMatchId && reading.diff ? input.lastMatchId : null;
    return { kind: "baseline", elo: reading.elo, delta: matchId ? reading.diff : null, matchId };
  }
  if (reading.elo === prev.elo) return { kind: "unchanged" };
  const change = reading.elo - prev.elo;
  const fresh = freshResults(input.candidates, discipline, prev.since);
  if (
    fresh.length === 1 &&
    reading.diff != null &&
    reading.diff !== 0 &&
    Math.abs(reading.diff - change) <= ROUNDING_SLACK
  ) {
    return { kind: "match", elo: reading.elo, delta: reading.diff, matchId: fresh[0].matchId };
  }
  return { kind: "snapshot", elo: reading.elo, delta: change };
}

/**
 * First snapshot: which of our matches `differenceElo` belongs to. Our latest
 * played-out match in the discipline must also be the league's latest scored
 * one (from /api/matches?id=…), and old enough for the league to have rated it.
 */
export function verifiedLastMatch(input: {
  ours: ReadonlyArray<{
    id: string;
    externalId: string;
    discipline: LtDiscipline;
    playedAt: string | null;
    walkover: boolean;
  }>;
  league: ReadonlyArray<{ externalId: string; discipline: LtDiscipline; time: string | null }>;
  discipline: LtDiscipline;
  now: number;
  minAgeHours?: number;
}): string | null {
  const latest = <T extends { time: string | null }>(rows: T[]) =>
    rows
      .filter((r) => r.time)
      .sort((a, b) => Date.parse(b.time ?? "") - Date.parse(a.time ?? ""))[0] ?? null;
  const ours = latest(
    input.ours
      .filter((m) => m.discipline === input.discipline)
      .map((m) => ({ ...m, time: m.playedAt })),
  );
  const league = latest(input.league.filter((m) => m.discipline === input.discipline));
  if (!ours || !league || ours.walkover || ours.externalId !== league.externalId) return null;
  const ageHours = (input.now - Date.parse(ours.time ?? "")) / 3_600_000;
  return ageHours >= (input.minAgeHours ?? 6) ? ours.id : null;
}

export type LtRefreshRow = {
  id: string;
  checkedAt: string | null;
  /** The player has a fresh result not yet explained by an observed move. */
  pending: boolean;
};

/**
 * Players to read this run: everyone with a pending result first, then never
 * read, then the stalest (older than `staleHours`), up to `limit`.
 */
export function pickLtEloRefresh(
  rows: readonly LtRefreshRow[],
  opts: { limit: number; now: number; staleHours: number; pendingLimit?: number },
): string[] {
  const pending = rows.filter((r) => r.pending).slice(0, opts.pendingLimit ?? opts.limit);
  const picked = new Set(pending.map((r) => r.id));
  const staleBefore = opts.now - opts.staleHours * 3_600_000;
  const rest = rows
    .filter((r) => !picked.has(r.id) && (!r.checkedAt || Date.parse(r.checkedAt) < staleBefore))
    .sort(
      (a, b) =>
        (a.checkedAt ? Date.parse(a.checkedAt) : 0) - (b.checkedAt ? Date.parse(b.checkedAt) : 0),
    );
  const out = pending.map((r) => r.id);
  for (const r of rest) {
    if (out.length >= opts.limit) break;
    out.push(r.id);
  }
  return out;
}

export type LtEloHistoryRow = {
  discipline: LtDiscipline;
  elo_after: number;
  delta: number | null;
  observed_at: string;
  source: "snapshot" | "match";
  external_match_id: string | null;
};

export type LtEloPoint = {
  at: string;
  elo: number;
  delta: number | null;
  source: "snapshot" | "match";
  matchId: string | null;
};

/** Chart series per discipline, oldest → newest; starts at the first observation. */
export function buildLtEloSeries(
  rows: readonly LtEloHistoryRow[],
): Record<LtDiscipline, LtEloPoint[]> {
  const out: Record<LtDiscipline, LtEloPoint[]> = { singles: [], doubles: [] };
  const sorted = [...rows].sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at));
  for (const r of sorted) {
    out[r.discipline].push({
      at: r.observed_at,
      elo: r.elo_after,
      delta: r.delta,
      source: r.source,
      matchId: r.external_match_id,
    });
  }
  return out;
}

/** Win / loss tally over played-out matches (W/O counted separately). */
export function ltRecord(
  matches: ReadonlyArray<{ side: 1 | 2; winnerSide: 1 | 2 | null; walkover: boolean }>,
): { wins: number; losses: number; walkovers: number } {
  let wins = 0;
  let losses = 0;
  let walkovers = 0;
  for (const m of matches) {
    if (m.winnerSide == null) continue;
    if (m.walkover) walkovers += 1;
    else if (m.winnerSide === m.side) wins += 1;
    else losses += 1;
  }
  return { wins, losses, walkovers };
}
