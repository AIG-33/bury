import type { LtPlayerCard } from "@/lib/external-tournaments/player-card";
import type { LtDiscipline } from "@/lib/external-tournaments/lt-elo";
import { loadFeedMatchesByIds } from "@/lib/matches/feed-query";
import {
  ltPointInfo,
  ltPointMatchIds,
  ptPointInfo,
  ptPointMatchIds,
  type ChartPointInfoMap,
  type LtChartPoint,
  type PtChartPoint,
} from "@/lib/rating/chart-points";

/** Tooltip context of a PlayTennis Elo chart (points keyed by rating_history id). */
export async function loadPtChartPointInfo(
  playerId: string,
  points: readonly PtChartPoint[],
): Promise<ChartPointInfoMap> {
  const matches = await loadFeedMatchesByIds(ptPointMatchIds(points));
  return ptPointInfo(points, matches, { ourId: playerId });
}

/** Chart point id of the league series (see LtEloChartBlock). */
export const ltChartPointId = (discipline: LtDiscipline, index: number) => `${discipline}-${index}`;

/** Tooltip context of a league Elo chart, both disciplines. */
export async function loadLtChartPointInfo(card: LtPlayerCard): Promise<ChartPointInfoMap> {
  const windowMatches = (d: LtDiscipline) =>
    card.matches
      .filter((m) => m.discipline === d)
      .map((m) => ({
        id: m.id,
        playedAt: m.playedAt,
        played: !m.walkover && (m.winnerSide != null || m.sets.length > 0),
      }));
  const series = (d: LtDiscipline): LtChartPoint[] =>
    card.series[d].map((p, i) => ({
      id: ltChartPointId(d, i),
      at: p.at,
      source: p.source,
      matchId: p.matchId,
      delta: p.delta,
    }));
  const singles = series("singles");
  const doubles = series("doubles");
  const ids = {
    ...ltPointMatchIds(singles, windowMatches("singles")),
    ...ltPointMatchIds(doubles, windowMatches("doubles")),
  };
  const matches = await loadFeedMatchesByIds(Object.values(ids).flat());
  const viewer = { ltId: card.player.external_id, ourId: card.ourPlayerId };
  return {
    ...ltPointInfo(singles, ids, matches, viewer),
    ...ltPointInfo(doubles, ids, matches, viewer),
  };
}
