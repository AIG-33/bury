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
// =============================================================================

export type EloDeltaRow = {
  match_id: string | null;
  external_match_id?: string | null;
  player_id: string;
  delta: number | null;
};

export type EloDeltaMap = ReadonlyMap<string, number>;

const key = (matchId: string, playerId: string) => `${matchId}:${playerId}`;

/** match × player → non-zero delta. */
export function eloDeltaMap(rows: readonly EloDeltaRow[] | null | undefined): EloDeltaMap {
  const map = new Map<string, number>();
  for (const r of rows ?? []) {
    const matchId = r.match_id ?? r.external_match_id;
    if (!matchId || r.delta == null || !Number.isFinite(r.delta) || r.delta === 0) continue;
    map.set(key(matchId, r.player_id), Math.round(r.delta));
  }
  return map;
}

export function lookupEloDelta(
  map: EloDeltaMap,
  matchId: string,
  playerId: string | null | undefined,
): number | null {
  return playerId ? (map.get(key(matchId, playerId)) ?? null) : null;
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
            side.map((p) => ({ ...p, eloDelta: lookupEloDelta(map, m.id, p.ourId) })),
          ) as FeedMatch["sides"],
        }
      : m,
  );
}

export type LtEloDeltaRow = {
  external_match_id: string;
  player_lt_id: string;
  delta: number | null;
};

/** match × LT player id → league Elo change (`external_match_lt_elo`). */
export function ltEloDeltaMap(rows: readonly LtEloDeltaRow[] | null | undefined): EloDeltaMap {
  const map = new Map<string, number>();
  for (const r of rows ?? []) {
    if (r.delta == null || !Number.isFinite(r.delta) || r.delta === 0) continue;
    map.set(key(r.external_match_id, r.player_lt_id), Math.round(r.delta));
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
            side.map((p) => ({ ...p, ltEloDelta: lookupEloDelta(map, m.id, p.ltId) })),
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
