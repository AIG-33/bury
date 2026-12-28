import { BracketBoard } from "@/components/domain/bracket-board";
import { getBracketBoardLabels } from "@/components/domain/bracket-board-labels";
import {
  fillPendingSlots,
  type BoardColumn,
  type BoardMatch,
  type BoardSide,
} from "@/lib/brackets/board";
import { isTournamentMatchLive } from "@/lib/matches/live";
import { getTranslations } from "next-intl/server";
import { lookupEloBefore, ratedOutcomeMatchIds, type EloDeltaMap } from "@/lib/matches/elo-delta";
import { loadEloDeltas } from "@/lib/matches/elo-delta-query";
import { loadLiveOverlays } from "@/lib/matches/live-score-query";
import type { LiveOverlay } from "@/lib/validators/live-score";
import {
  playoffStageKey,
  playoffStageTitle,
  type PlayoffStageLabels,
} from "@/lib/tournaments/round-names";

// =============================================================================
// Visual playoff bracket for the PUBLIC tournament pages (web + /m mobile):
// adapts our match rows (round 1..N, bracket_position 1..2^(N-r)) to the
// shared BracketBoard. Read-only: score entry lives in the organizer bracket
// (bracket-section.tsx).
// =============================================================================

/** Subset of PublicTournamentDetail["matches"] the bracket needs. */
export type BracketViewMatch = {
  id: string;
  round: number | null;
  bracket_position: number | null;
  p1_id: string | null;
  p2_id: string | null;
  p1_name: string | null;
  p2_name: string | null;
  winner_id: string | null;
  sets: Array<{ p1: number; p2: number; tb_p1?: number | null; tb_p2?: number | null }> | null;
  outcome: string;
  stage: "group" | "playoff" | "third_place" | null;
  scheduled_at?: string | null;
  played_at?: string | null;
};

export type PlayoffBracketLabels = PlayoffStageLabels & {
  stage_third_place: string;
  tbd: string;
  bye: string;
};

/** Our Elo at match time next to bracket names. */
type BoardRatings = { map: EloDeltaMap; title: string };

function toBoardMatch(
  m: BracketViewMatch,
  now: Date,
  ratings: BoardRatings,
  live: Record<string, LiveOverlay>,
): BoardMatch {
  const isBye =
    (m.outcome === "walkover_p1" || m.outcome === "walkover_p2") &&
    (m.p1_id == null || m.p2_id == null) &&
    (!m.sets || m.sets.length === 0);
  const side = (id: string | null, name: string | null): BoardSide => ({
    entrants:
      id && name
        ? [
            {
              name,
              href: `/players/${id}`,
              external: false,
              badgeHref: null,
              elo: lookupEloBefore(ratings.map, m.id, id),
              eloTitle: ratings.title,
            },
          ]
        : [],
    placeholder: isBye ? "bye" : "tbd",
    winner: m.winner_id != null && id != null && m.winner_id === id,
  });
  return {
    id: m.id,
    sides: [side(m.p1_id, m.p1_name), side(m.p2_id, m.p2_name)],
    sets: m.sets ?? [],
    decided: m.winner_id != null,
    walkover: !isBye && m.outcome.startsWith("walkover"),
    retired: m.outcome.startsWith("retired"),
    note: null,
    pending: false,
    live: isTournamentMatchLive(m, now),
    liveScore: live[m.id] ?? null,
  };
}

/**
 * @param matches Elimination matches only: stage `playoff` / `third_place`
 *   of a hybrid, or all matches of a legacy single-elimination tournament.
 * @param size    `mobile` — компактные карточки под 390px, `web` — desktop.
 */
export async function PlayoffBracketView({
  matches,
  labels,
  size = "web",
}: {
  matches: BracketViewMatch[];
  labels: PlayoffBracketLabels;
  size?: "mobile" | "web";
}) {
  const main = matches.filter((m) => m.stage !== "third_place" && m.round != null && m.round > 0);
  if (main.length === 0) return null;
  const [board, tFeed, eloMap, live] = await Promise.all([
    getBracketBoardLabels(),
    getTranslations("matchFeed"),
    loadEloDeltas(ratedOutcomeMatchIds(matches)),
    loadLiveOverlays(
      matches.filter((m) => m.winner_id == null).map((m) => m.id),
      "viewer",
    ),
  ]);
  const ratings: BoardRatings = { map: eloMap, title: tFeed("card.at_match_short") };
  const now = new Date();
  const maxRound = Math.max(...main.map((m) => m.round as number));

  const columns: BoardColumn[] = [];
  for (let round = 1; round <= maxRound; round += 1) {
    const slots: Array<BoardMatch | null> = new Array<BoardMatch | null>(
      2 ** (maxRound - round),
    ).fill(null);
    const inRound = main
      .filter((m) => m.round === round)
      .sort((a, b) => (a.bracket_position ?? 0) - (b.bracket_position ?? 0));
    for (const m of inRound) {
      const want = (m.bracket_position ?? 0) - 1;
      const at =
        want >= 0 && want < slots.length && slots[want] == null ? want : slots.indexOf(null);
      if (at >= 0) slots[at] = toBoardMatch(m, now, ratings, live);
    }
    const key = playoffStageKey(round, maxRound);
    columns.push({
      key: `r${round}`,
      title: playoffStageTitle(round, maxRound, labels),
      short: key ? board.short[key] : board.shortRound(round),
      kind: "main",
      slots,
    });
  }

  const thirdPlace = matches.find((m) => m.stage === "third_place");
  const filled = fillPendingSlots(columns);
  const champion = filled.at(-1)?.slots[0]?.sides.find((s) => s.winner)?.entrants ?? null;

  return (
    <BracketBoard
      size={size}
      data={{
        columns: filled,
        thirdPlace: thirdPlace ? toBoardMatch(thirdPlace, now, ratings, live) : null,
        champion: champion && champion.length > 0 ? champion : null,
        nowIso: now.toISOString(),
      }}
      labels={{
        ...board.labels,
        tbd: labels.tbd,
        bye: labels.bye,
        third_place: labels.stage_third_place,
        live_finished: tFeed("live_score.finished_tournament"),
      }}
    />
  );
}
