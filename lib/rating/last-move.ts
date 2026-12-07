/**
 * «Динамика после последнего матча» for the home rating tiles: the most
 * recent Elo change that a match produced. Rows without a delta (first league
 * snapshot, seed rows) never count; a newer non-match row (manual adjustment,
 * decay) does not hide the last match change.
 */

export type EloMoveRow = {
  delta: number | null;
  at: string;
  /** Produced by a match (PT reason = match; LT history source = match or a verified snapshot). */
  fromMatch: boolean;
};

export type EloMove = { delta: number; at: string; trend: "up" | "down" | "flat" };

export function lastEloMove(rows: readonly EloMoveRow[]): EloMove | null {
  let best: EloMoveRow | null = null;
  for (const r of rows) {
    if (!r.fromMatch || r.delta == null || !Number.isFinite(Date.parse(r.at))) continue;
    if (!best || Date.parse(r.at) > Date.parse(best.at)) best = r;
  }
  if (!best || best.delta == null) return null;
  const delta = best.delta;
  return { delta, at: best.at, trend: delta > 0 ? "up" : delta < 0 ? "down" : "flat" };
}

/**
 * League history row → move row. Only attributed rows are a match's change: a
 * snapshot's delta is the move between two reads, league recalculations included.
 */
export function ltMoveRow(r: {
  delta: number | null;
  observed_at: string;
  source: "match" | "snapshot";
}): EloMoveRow {
  return { delta: r.delta, at: r.observed_at, fromMatch: r.source === "match" };
}

/**
 * LT «after the last match»: the league's own number from the latest read
 * (external_players.lt_*_diff); players not read since it is stored fall back
 * to our newest attributed match.
 */
export function ltLastMove(
  leagueDiff: number | null | undefined,
  checkedAt: string | null | undefined,
  rows: ReadonlyArray<{ delta: number | null; observed_at: string; source: "match" | "snapshot" }>,
): EloMove | null {
  if (leagueDiff != null && checkedAt) {
    return lastEloMove([{ delta: leagueDiff, at: checkedAt, fromMatch: true }]);
  }
  return lastEloMove(rows.map(ltMoveRow));
}
