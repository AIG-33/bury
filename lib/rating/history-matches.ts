/**
 * One row shape for the «история рейтинга» screens (/m/rating/pt and
 * /m/rating/lt): our matches and Liga Tennisa matches, seen from the viewer,
 * sets viewer-first, with the Elo change of the ladder the screen is about.
 */

import type { LtCardMatch } from "@/lib/external-tournaments/player-card";
import type { LtDiscipline } from "@/lib/external-tournaments/lt-elo";
import type { RatingLtMatchRow, RatingMatchRow } from "@/lib/rating/history";
import { viewerSets } from "@/lib/rating/my-matches";

export type HistoryPerson = {
  name: string;
  href: string | null;
  /** Rating at match time on the list's ladder (see lib/rating/at-match.ts). */
  elo?: number | null;
};

export type HistoryMatch = {
  id: string;
  source: "pt" | "lt";
  playedAt: string | null;
  won: boolean | null;
  opponents: HistoryPerson[];
  partner: string | null;
  tournament: { name: string; href: string } | null;
  /** Viewer first. */
  sets: Array<{ p1: number; p2: number }>;
  note: "walkover" | "retired" | null;
  delta: number | null;
  /** The viewer's rating on this ladder right before the match. */
  before?: number | null;
};

const byNewest = (a: HistoryMatch, b: HistoryMatch) =>
  (b.playedAt ?? "").localeCompare(a.playedAt ?? "");

/** PlayTennis ladder: our completed matches + league matches rated into it. */
export function ptHistoryMatches(
  ours: readonly RatingMatchRow[],
  league: readonly RatingLtMatchRow[],
): HistoryMatch[] {
  const own: HistoryMatch[] = ours
    .filter((m) => m.outcome === "completed")
    .map((m) => ({
      id: m.id,
      source: "pt",
      playedAt: m.played_at,
      won: m.i_am_winner,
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
          ? { name: m.tournament_name, href: `/m/tournaments/${m.tournament_id}` }
          : null,
      sets: viewerSets(m.sets, m.is_p1),
      note: null,
      delta: m.delta,
      before: m.new_elo != null && m.delta != null ? m.new_elo - m.delta : null,
    }));
  const lt: HistoryMatch[] = league.map((m) => ({
    id: m.id,
    source: "lt",
    playedAt: m.played_at,
    won: m.i_am_winner,
    opponents: [
      {
        name: m.opponent.name,
        href: m.opponent.profile_id
          ? `/players/${m.opponent.profile_id}`
          : `/players/lt/${m.opponent.external_id}`,
      },
      ...(m.opponent_partner_name ? [{ name: m.opponent_partner_name, href: null }] : []),
    ],
    partner: m.my_partner_name,
    tournament: { name: m.tournament.name, href: `/m/tournaments/lt/${m.tournament.external_id}` },
    sets: m.sets.map((s) =>
      m.is_p1 ? { p1: s.p1_games, p2: s.p2_games } : { p1: s.p2_games, p2: s.p1_games },
    ),
    note: null,
    delta: m.delta,
    before: m.new_elo - m.delta,
  }));
  return [...own, ...lt].sort(byNewest);
}

/** League ladder: the viewer's played league matches with the league delta. */
export function ltHistoryMatches(
  matches: readonly LtCardMatch[],
  discipline: LtDiscipline,
): HistoryMatch[] {
  return matches
    .filter((m) => m.discipline === discipline && (m.winnerSide != null || m.sets.length > 0))
    .map((m) => ({
      id: m.id,
      source: "lt" as const,
      playedAt: m.playedAt,
      won: m.winnerSide == null ? null : m.winnerSide === m.side,
      opponents: m.opponents,
      partner: m.partner?.name ?? null,
      tournament: m.tournament
        ? { name: m.tournament.name, href: `/m/tournaments/lt/${m.tournament.externalId}` }
        : null,
      sets: m.side === 1 ? m.sets : m.sets.map((s) => ({ p1: s.p2, p2: s.p1 })),
      note: m.walkover ? ("walkover" as const) : m.retired ? ("retired" as const) : null,
      delta: m.ltDelta,
      before: m.ltBefore ?? null,
    }))
    .sort(byNewest);
}
