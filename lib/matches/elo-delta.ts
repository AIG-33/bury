import type { FeedMatch } from "@/lib/matches/feed";

// =============================================================================
// Per-match Elo change shown next to player names: «(+12)» / «(−12)».
//
// Source: our own rating_history (reason = 'match'), one row per player and
// rated match: PlayTennis matches via `match_id`, Liga Tennisa matches via
// `external_match_id` (written by recalc_ratings_full for LINKED players only,
// singles and doubles). The league publishes no per-match change of its own
// rating, so LT cards show our delta, and only next to linked players;
// unlinked players' shadow ratings never leave the database.
//
// LT cards additionally carry the league's own change (`ltEloDelta`, any LT
// player) observed from its player pages — see lib/external-tournaments/lt-elo.ts.
//
// Both sources also give the rating AT MATCH TIME (before the match):
// rating_history.old_elo for ours, elo_after − delta for the league's.
// =============================================================================

export type EloDeltaRow = {
  match_id: string | null;
  external_match_id?: string | null;
  player_id: string;
  delta: number | null;
  /** Rating right before the match (rating_history.old_elo). */
  old_elo?: number | null;
};

/** One player's rating in one match: change and the rating before it. */
export type EloChange = { delta: number; before: number | null };

export type EloDeltaMap = ReadonlyMap<string, EloChange>;

const key = (matchId: string, playerId: string) => `${matchId}:${playerId}`;

const finiteInt = (v: number | null | undefined): number | null =>
  v != null && Number.isFinite(v) ? Math.round(v) : null;

/** Kept when it moved the rating or tells the rating at match time. */
function change(delta: number | null | undefined, before: number | null): EloChange | null {
  const d = finiteInt(delta);
  if (d == null || (d === 0 && before == null)) return null;
  return { delta: d, before };
}

/** match × player → change (with the pre-match rating when known). */
export function eloDeltaMap(rows: readonly EloDeltaRow[] | null | undefined): EloDeltaMap {
  const map = new Map<string, EloChange>();
  for (const r of rows ?? []) {
    const matchId = r.match_id ?? r.external_match_id;
    const c = matchId ? change(r.delta, finiteInt(r.old_elo)) : null;
    if (matchId && c) map.set(key(matchId, r.player_id), c);
  }
  return map;
}

export function lookupEloChange(
  map: EloDeltaMap,
  matchId: string,
  playerId: string | null | undefined,
): EloChange | null {
  return playerId ? (map.get(key(matchId, playerId)) ?? null) : null;
}

/** Non-zero change, else null. */
export function lookupEloDelta(
  map: EloDeltaMap,
  matchId: string,
  playerId: string | null | undefined,
): number | null {
  const d = lookupEloChange(map, matchId, playerId)?.delta;
  return d ? d : null;
}

/** Rating at match time (before the match), else null. */
export function lookupEloBefore(
  map: EloDeltaMap,
  matchId: string,
  playerId: string | null | undefined,
): number | null {
  return lookupEloChange(map, matchId, playerId)?.before ?? null;
}

const ratedFeedMatch = (m: FeedMatch) => m.status === "played" && !m.walkover;

/** Feed rows whose deltas are worth fetching (played, no walkover), by source. */
export function eloDeltaMatchIds(matches: readonly FeedMatch[]): { ours: string[]; lt: string[] } {
  const rated = matches.filter(ratedFeedMatch);
  return {
    ours: rated.filter((m) => m.source === "playtennis").map((m) => m.id),
    lt: rated.filter((m) => m.source === "liga_tennisa").map((m) => m.id),
  };
}

/** Our own matches (`matches.outcome`) that can carry a rating change: played out, not W/O. */
export function ratedOutcomeMatchIds(
  matches: ReadonlyArray<{ id: string; outcome: string | null }>,
): string[] {
  return matches
    .filter((m) => m.outcome === "completed" || (m.outcome?.startsWith("retired_") ?? false))
    .map((m) => m.id);
}

/** Liga Tennisa matches (`external_matches`) that were played out: a winner or sets, no W/O. */
export function ratedExternalMatchIds(
  matches: ReadonlyArray<{
    id: string;
    winner_side: number | null;
    score: { walkover: boolean; sets: unknown[] } | null;
  }>,
): string[] {
  return matches
    .filter((m) => !m.score?.walkover && (m.winner_side != null || (m.score?.sets.length ?? 0) > 0))
    .map((m) => m.id);
}

/** Copies the deltas onto each player of the eligible matches. */
export function withEloDeltas(matches: FeedMatch[], map: EloDeltaMap): FeedMatch[] {
  if (map.size === 0) return matches;
  return matches.map((m) =>
    ratedFeedMatch(m)
      ? {
          ...m,
          sides: m.sides.map((side) =>
            side.map((p) => ({
              ...p,
              eloDelta: lookupEloDelta(map, m.id, p.ourId),
              eloBefore: lookupEloBefore(map, m.id, p.ourId),
            })),
          ) as FeedMatch["sides"],
        }
      : m,
  );
}

export type LtEloDeltaRow = {
  external_match_id: string;
  player_lt_id: string;
  delta: number | null;
  /** League Elo right after the match (external_player_elo_history.elo_after). */
  elo_after?: number | null;
};

/** match × LT player id → league Elo change (`external_match_lt_elo`), before = after − delta. */
export function ltEloDeltaMap(rows: readonly LtEloDeltaRow[] | null | undefined): EloDeltaMap {
  const map = new Map<string, EloChange>();
  for (const r of rows ?? []) {
    const d = finiteInt(r.delta);
    const after = finiteInt(r.elo_after);
    const c = change(d, after != null && d != null ? after - d : null);
    if (c) map.set(key(r.external_match_id, r.player_lt_id), c);
  }
  return map;
}

/** Copies the league's deltas onto the LT players of played Liga Tennisa matches. */
export function withLtEloDeltas(matches: FeedMatch[], map: EloDeltaMap): FeedMatch[] {
  if (map.size === 0) return matches;
  return matches.map((m) =>
    m.source === "liga_tennisa" && ratedFeedMatch(m)
      ? {
          ...m,
          sides: m.sides.map((side) =>
            side.map((p) => ({
              ...p,
              ltEloDelta: lookupEloDelta(map, m.id, p.ltId),
              ltEloBefore: lookupEloBefore(map, m.id, p.ltId),
            })),
          ) as FeedMatch["sides"],
        }
      : m,
  );
}

export type EloDeltaView = { text: string; tone: "up" | "down"; signed: string };

/**
 * «+12» / «−12» (U+2212 minus) for display; `signed` keeps an ASCII-free
 * label for screen readers. Zero / missing → null (nothing is shown).
 */
export function formatEloDelta(delta: number | null | undefined): EloDeltaView | null {
  if (delta == null || !Number.isFinite(delta)) return null;
  const n = Math.round(delta);
  if (n === 0) return null;
  const signed = n > 0 ? `+${n}` : `\u2212${Math.abs(n)}`;
  return { text: `(${signed})`, tone: n > 0 ? "up" : "down", signed };
}

/** Rating after the match from the pre-match rating and the change (null when unknown). */
export function eloAfter(before: number | null | undefined, delta: number | null | undefined) {
  if (before == null || !Number.isFinite(before)) return null;
  return Math.round(before + (delta != null && Number.isFinite(delta) ? delta : 0));
}
