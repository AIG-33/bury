import { loadLtCardForProfile, type LtPlayerCard } from "@/lib/external-tournaments/player-card";
import { lookupEloDelta, ratedExternalMatchIds } from "@/lib/matches/elo-delta";
import { loadEloDeltas } from "@/lib/matches/elo-delta-query";
import { myMatchFromLt, type MyMatch, type MyMatchSurface } from "@/lib/rating/my-matches";

export type PlayerLtMatches = { card: LtPlayerCard; matches: MyMatch[] };

/**
 * League matches of a PlayTennis player with a linked Liga Tennisa account
 * (null when not linked), with both the league's and our Elo change.
 */
export async function loadPlayerLtMatches(
  playerId: string,
  { surface, limit = 100 }: { surface: MyMatchSurface; limit?: number },
): Promise<PlayerLtMatches | null> {
  const card = await loadLtCardForProfile(playerId);
  if (!card) return null;
  const played = card.matches
    .filter((m) => m.winnerSide != null || m.sets.length > 0)
    .slice(0, limit);
  const deltas = await loadEloDeltas(
    [],
    ratedExternalMatchIds(
      played.map((m) => ({
        id: m.id,
        winner_side: m.winnerSide,
        score: { walkover: m.walkover, sets: m.sets },
      })),
    ),
  );
  const matches = played.flatMap((m) => {
    const row = myMatchFromLt(m, lookupEloDelta(deltas, m.id, playerId), surface);
    return row ? [row] : [];
  });
  return { card, matches };
}
