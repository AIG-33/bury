import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  DEFAULT_FEED_FILTERS,
  MATCH_FEED_COLUMNS,
  parseFeedRows,
  type FeedMatch,
} from "@/lib/matches/feed";
import { loadMatchTimeline } from "@/lib/matches/feed-query";
import { playerFeedOrFilter } from "@/lib/matches/player-search";
import {
  UPCOMING_GRACE_MS,
  myUpcomingFromFeed,
  pickLiveMatches,
  type MyUpcomingMatch,
} from "@/lib/matches/home";

/** «Матчи сейчас» on the home screen: same «now» window as /m/matches. */
export async function loadLiveMatches(now: Date = new Date()): Promise<FeedMatch[]> {
  const feed = await loadMatchTimeline(DEFAULT_FEED_FILTERS, { kind: "around" }, now, {
    client: "anon",
    withTotal: false,
  });
  if (feed.failed) return [];
  return pickLiveMatches(feed.matches, now);
}

const UPCOMING_LIMIT = 8;

/**
 * My upcoming matches from the public feed — our public tournament matches
 * and, for a linked league account, Liga Tennisa matches (the feed carries
 * the linked profile id in the s*_p*_id columns).
 */
export async function loadMyUpcomingFeed(
  userId: string,
  now: Date = new Date(),
): Promise<MyUpcomingMatch[]> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = (await supabase
    .from("public_match_feed_search")
    .select(MATCH_FEED_COLUMNS)
    .eq("status", "upcoming")
    .gte("event_at", new Date(now.getTime() - UPCOMING_GRACE_MS).toISOString())
    .or(playerFeedOrFilter({ kind: "pt", id: userId }))
    .order("sort_at", { ascending: true })
    .limit(UPCOMING_LIMIT)) as { data: unknown[] | null; error: { message: string } | null };
  if (error) {
    console.error("[home] my upcoming failed", { message: error.message });
    return [];
  }
  return myUpcomingFromFeed(parseFeedRows(data), userId, now);
}
