import type { FeedMatch } from "@/lib/matches/feed";

// =============================================================================
// Per-match Elo change shown next to player names: «(+12)» / «(−12)».
//
// Source: our own rating_history (reason = 'match', one row per player and
// rated PlayTennis match). Liga Tennisa matches get nothing here — the league
// publishes no per-match change of its rating, and our replayed Elo for
// linked LT players lives in their rating history, not on league cards.
// =============================================================================

export type EloDeltaRow = { match_id: string | null; player_id: string; delta: number | null };

export type EloDeltaMap = ReadonlyMap<string, number>;

const key = (matchId: string, playerId: string) => `${matchId}:${playerId}`;

/** match × player → non-zero delta. */
export function eloDeltaMap(rows: readonly EloDeltaRow[] | null | undefined): EloDeltaMap {
  const map = new Map<string, number>();
  for (const r of rows ?? []) {
    if (!r.match_id || r.delta == null || !Number.isFinite(r.delta) || r.delta === 0) continue;
    map.set(key(r.match_id, r.player_id), Math.round(r.delta));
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

/** Feed rows whose deltas are worth fetching: played PlayTennis matches, no walkover. */
export function eloDeltaMatchIds(matches: readonly FeedMatch[]): string[] {
  return matches
    .filter((m) => m.source === "playtennis" && m.status === "played" && !m.walkover)
    .map((m) => m.id);
}

/** Our own matches (`matches.outcome`) that can carry a rating change: played out, not W/O. */
export function ratedOutcomeMatchIds(
  matches: ReadonlyArray<{ id: string; outcome: string | null }>,
): string[] {
  return matches
    .filter((m) => m.outcome === "completed" || (m.outcome?.startsWith("retired_") ?? false))
    .map((m) => m.id);
}

/** Copies the deltas onto each player of the eligible matches. */
export function withEloDeltas(matches: FeedMatch[], map: EloDeltaMap): FeedMatch[] {
  if (map.size === 0) return matches;
  const ids = new Set(eloDeltaMatchIds(matches));
  return matches.map((m) =>
    ids.has(m.id)
      ? {
          ...m,
          sides: m.sides.map((side) =>
            side.map((p) => ({ ...p, eloDelta: lookupEloDelta(map, m.id, p.ourId) })),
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
