/**
 * A player's match history across both sources, as if Liga Tennisa were one
 * of our clubs: PlayTennis matches (`matches`) and the linked league
 * account's matches (`external_matches`) in one viewer-first row shape,
 * merged newest first, plus the combined win/loss record.
 */

import type { LtCardMatch, LtPlayerCard } from "@/lib/external-tournaments/player-card";
import type { LtDiscipline } from "@/lib/external-tournaments/lt-elo";
import type { RatingMatchRow } from "@/lib/rating/history";
import type { HistoryPerson } from "@/lib/rating/history-matches";
import { ltLastMove, type EloMove } from "@/lib/rating/last-move";
import { DEFAULT_FEED_FILTERS, feedQueryString } from "@/lib/matches/feed";
import { formatPlayerKey } from "@/lib/matches/player-search";

export type MyMatchSource = "pt" | "lt";

export type MyMatch = {
  id: string;
  source: MyMatchSource;
  playedAt: string | null;
  won: boolean | null;
  isDoubles: boolean;
  opponents: HistoryPerson[];
  partner: string | null;
  /** `key` is `pt:<uuid>` / `lt:<external id>` — stable across both sources for grouping. */
  tournament: { key: string; name: string; href: string } | null;
  /** Viewer first. */
  sets: Array<{ p1: number; p2: number }>;
  note: "walkover" | "retired" | null;
  /** Our (PlayTennis) Elo change; for LT matches only when the account is linked and rated. */
  ptDelta: number | null;
  /** The league's own change (LT matches only). */
  ltDelta: number | null;
  /** The viewer's ratings right before the match (see lib/rating/at-match.ts). */
  ptBefore?: number | null;
  ltBefore?: number | null;
};

export type MyMatchSurface = "web" | "mobile";

const tournamentBase = (surface: MyMatchSurface) =>
  surface === "mobile" ? "/m/tournaments" : "/tournaments";

/**
 * `matches.sets` holds `{p1_games, p2_games}` (friendlies) or `{p1, p2}`
 * (tournament matches); returns games viewer first, malformed sets dropped.
 */
export function viewerSets(sets: readonly unknown[] | null, isP1: boolean): MyMatch["sets"] {
  const out: MyMatch["sets"] = [];
  for (const raw of sets ?? []) {
    if (!raw || typeof raw !== "object") continue;
    const s = raw as Record<string, unknown>;
    const a = typeof s.p1_games === "number" ? s.p1_games : s.p1;
    const b = typeof s.p2_games === "number" ? s.p2_games : s.p2;
    if (typeof a !== "number" || typeof b !== "number") continue;
    out.push(isP1 ? { p1: a, p2: b } : { p1: b, p2: a });
  }
  return out;
}

/** Our completed match → row; cancelled matches are not history. */
export function myMatchFromPt(m: RatingMatchRow, surface: MyMatchSurface): MyMatch | null {
  if (m.outcome !== "completed") return null;
  return {
    id: m.id,
    source: "pt",
    playedAt: m.played_at,
    won: m.i_am_winner,
    isDoubles: m.is_doubles,
    opponents: [
      {
        name: m.opponent.display_name ?? "—",
        href: `/players/${m.opponent.id}`,
        elo: m.opponent_elo_before ?? null,
      },
      ...(m.opponent_partner_name ? [{ name: m.opponent_partner_name, href: null }] : []),
    ],
    partner: m.my_partner_name,
    tournament:
      m.tournament_id && m.tournament_name
        ? {
            key: `pt:${m.tournament_id}`,
            name: m.tournament_name,
            href: `${tournamentBase(surface)}/${m.tournament_id}`,
          }
        : null,
    sets: viewerSets(m.sets, m.is_p1),
    note: null,
    ptDelta: m.delta,
    ltDelta: null,
    ptBefore: m.new_elo != null && m.delta != null ? m.new_elo - m.delta : null,
  };
}

/** A played league match (a winner or sets) → row; scheduled ones are skipped. */
export function myMatchFromLt(
  m: LtCardMatch,
  ptDelta: number | null,
  surface: MyMatchSurface,
): MyMatch | null {
  if (m.winnerSide == null && m.sets.length === 0) return null;
  return {
    id: m.id,
    source: "lt",
    playedAt: m.playedAt,
    won: m.winnerSide == null ? null : m.winnerSide === m.side,
    isDoubles: m.discipline === "doubles",
    opponents: m.opponents,
    partner: m.partner?.name ?? null,
    tournament: m.tournament
      ? {
          key: `lt:${m.tournament.externalId}`,
          name: m.tournament.name,
          href: `${tournamentBase(surface)}/lt/${encodeURIComponent(m.tournament.externalId)}`,
        }
      : null,
    sets: m.side === 1 ? m.sets : m.sets.map((s) => ({ p1: s.p2, p2: s.p1 })),
    note: m.walkover ? "walkover" : m.retired ? "retired" : null,
    ptDelta,
    ltDelta: m.ltDelta,
    ltBefore: m.ltBefore ?? null,
  };
}

const timeOf = (iso: string | null) => {
  const t = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(t) ? t : Number.NEGATIVE_INFINITY;
};
const atOf = (m: MyMatch) => timeOf(m.playedAt);

/** Any rows newest first by their date; undated rows sink (stable otherwise). */
export function newestFirst<T>(rows: readonly T[], at: (row: T) => string | null): T[] {
  return rows
    .map((row, i) => ({ row, i, t: timeOf(at(row)) }))
    .sort((a, b) => b.t - a.t || a.i - b.i)
    .map((x) => x.row);
}

/** Newest first; undated rows sink; one row per (source, id). */
export function mergeMyMatches(...lists: ReadonlyArray<readonly MyMatch[]>): MyMatch[] {
  const seen = new Set<string>();
  const out: MyMatch[] = [];
  for (const m of lists.flat()) {
    const k = `${m.source}:${m.id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(m);
  }
  return out.sort((a, b) => atOf(b) - atOf(a) || a.id.localeCompare(b.id));
}

export type MyRecord = {
  played: number;
  wins: number;
  losses: number;
  winrate: number | null;
};

/** Played-out matches only: a known result and not a walkover. */
export function myMatchRecord(matches: readonly MyMatch[]): MyRecord {
  let wins = 0;
  let losses = 0;
  for (const m of matches) {
    if (m.won == null || m.note === "walkover") continue;
    if (m.won) wins += 1;
    else losses += 1;
  }
  const played = wins + losses;
  return { played, wins, losses, winrate: played > 0 ? Math.round((wins / played) * 100) : null };
}

/** Profile header tiles: our full-history counts + the league record (W/O excluded). */
export function combineHeaderStats(
  pt: { matches_total: number; wins: number },
  lt: { wins: number; losses: number } | null,
): { matches_total: number; wins: number; winrate: number | null } {
  const matches_total = pt.matches_total + (lt ? lt.wins + lt.losses : 0);
  const wins = pt.wins + (lt?.wins ?? 0);
  return {
    matches_total,
    wins,
    winrate: matches_total > 0 ? Math.round((wins / matches_total) * 100) : null,
  };
}

export type LtEloTile = { elo: number | null; move: EloMove | null };

/** League Elo per discipline + LT's own change after the last match. */
export function ltEloTiles(
  card: Pick<LtPlayerCard, "player" | "series">,
): Record<LtDiscipline, LtEloTile> {
  const move = (d: LtDiscipline) =>
    ltLastMove(
      d === "singles" ? card.player.lt_elo_diff : card.player.lt_doubles_elo_diff,
      card.player.lt_elo_checked_at,
      card.series[d].map((p) => ({ delta: p.delta, observed_at: p.at, source: p.source })),
    );
  return {
    singles: { elo: card.player.lt_elo, move: move("singles") },
    doubles: { elo: card.player.lt_doubles_elo, move: move("doubles") },
  };
}

/**
 * «Лига тенниса» in a player's clubs: opens the match feed narrowed to the
 * league and this player (there is no clubs row to link to).
 */
export function ltClubFeedHref(surface: MyMatchSurface, playerId: string): string {
  const base = surface === "mobile" ? "/m/matches" : "/matches";
  return `${base}${feedQueryString(DEFAULT_FEED_FILTERS, {
    source: "liga_tennisa",
    player: formatPlayerKey({ kind: "pt", id: playerId }),
  })}`;
}

/** Mobile has no /m/players/[id]; only the league mirror card has a mobile route. */
export function mobilePersonHref(href: string | null): string | null {
  if (!href) return null;
  return href.startsWith("/players/lt/") ? `/m${href}` : href;
}
