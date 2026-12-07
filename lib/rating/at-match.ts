import type { FeedMatch, FeedPlayer } from "@/lib/matches/feed";
import type { ChartViewer } from "@/lib/rating/chart-points";

// =============================================================================
// Ratings at match time for a player's own match lists (profile, rating
// history, league card): the viewer's and each opponent's rating right before
// the match, on both ladders — PlayTennis (rating_history.old_elo) and the
// league's (elo_after − delta, attributed matches only). Read off the feed
// row of the match, which already carries every player's numbers.
// =============================================================================

export type LadderRatings = { pt: number | null; lt: number | null };

export type MatchRatings = {
  me: LadderRatings;
  partner: LadderRatings | null;
  /** Opponents in slot order (captain, partner), like the list rows. */
  opponents: LadderRatings[];
};

const ratings = (p: FeedPlayer): LadderRatings => ({ pt: p.eloBefore, lt: p.ltEloBefore });

const isViewer = (p: FeedPlayer, v: ChartViewer) =>
  (v.ourId != null && p.ourId === v.ourId) || (v.ltId != null && p.ltId === v.ltId);

/** Null when the viewer is not in the match. */
export function matchRatings(m: FeedMatch | undefined, viewer: ChartViewer): MatchRatings | null {
  if (!m) return null;
  const side = m.sides.findIndex((s) => s.some((p) => isViewer(p, viewer)));
  if (side < 0) return null;
  const mine = m.sides[side];
  const me = mine.find((p) => isViewer(p, viewer));
  const partner = mine.find((p) => p !== me);
  return {
    me: me ? ratings(me) : { pt: null, lt: null },
    partner: partner ? ratings(partner) : null,
    opponents: m.sides[side === 0 ? 1 : 0].map(ratings),
  };
}

/** The number to show for a ladder; null when not known. */
export const onLadder = (r: LadderRatings | null | undefined, ladder: "pt" | "lt") =>
  r ? r[ladder] : null;

type PersonRow = { opponents: Array<{ name: string; href: string | null; elo?: number | null }> };

function withOpponentElo<T extends PersonRow>(row: T, r: MatchRatings, ladder: "pt" | "lt"): T {
  return {
    ...row,
    opponents: row.opponents.map((p, i) => ({ ...p, elo: onLadder(r.opponents[i], ladder) })),
  };
}

/** Rating-history rows of one ladder: the viewer's rating before + opponents' on that ladder. */
export function applyHistoryRatings<T extends PersonRow & { id: string; before?: number | null }>(
  rows: readonly T[],
  feed: ReadonlyMap<string, FeedMatch>,
  viewer: ChartViewer,
  ladder: "pt" | "lt",
): T[] {
  return rows.map((row) => {
    const r = matchRatings(feed.get(row.id), viewer);
    if (!r) return row;
    return { ...withOpponentElo(row, r, ladder), before: onLadder(r.me, ladder) };
  });
}

/**
 * Both-source lists (profile): the viewer's rating before on both ladders;
 * opponents on the ladder of the main change — ours for PlayTennis matches,
 * the league's for league ones.
 */
export function applyMyMatchRatings<
  T extends PersonRow & {
    id: string;
    source: "pt" | "lt";
    ptBefore?: number | null;
    ltBefore?: number | null;
  },
>(rows: readonly T[], feed: ReadonlyMap<string, FeedMatch>, viewer: ChartViewer): T[] {
  return rows.map((row) => {
    const r = matchRatings(feed.get(row.id), viewer);
    if (!r) return row;
    return { ...withOpponentElo(row, r, row.source), ptBefore: r.me.pt, ltBefore: r.me.lt };
  });
}
