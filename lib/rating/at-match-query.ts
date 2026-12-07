import { loadFeedMatchesByIds } from "@/lib/matches/feed-query";
import { applyHistoryRatings, applyMyMatchRatings } from "@/lib/rating/at-match";
import type { ChartViewer } from "@/lib/rating/chart-points";
import type { HistoryMatch } from "@/lib/rating/history-matches";
import type { MyMatch } from "@/lib/rating/my-matches";

/** Rating-history list of one ladder with ratings at match time. */
export async function withHistoryRatings(
  rows: HistoryMatch[],
  viewer: ChartViewer,
  ladder: "pt" | "lt",
): Promise<HistoryMatch[]> {
  if (rows.length === 0) return rows;
  const feed = await loadFeedMatchesByIds(rows.map((r) => r.id));
  return applyHistoryRatings(rows, feed, viewer, ladder);
}

/** Profile match list (both sources) with ratings at match time. */
export async function withMyMatchRatings(rows: MyMatch[], viewer: ChartViewer): Promise<MyMatch[]> {
  if (rows.length === 0) return rows;
  const feed = await loadFeedMatchesByIds(rows.map((r) => r.id));
  return applyMyMatchRatings(rows, feed, viewer);
}
