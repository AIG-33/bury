import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  MATCH_FEED_COLUMNS,
  feedSearchPattern,
  parseFeedRows,
  resolveDateRange,
  type FeedFilters,
  type FeedMatch,
} from "@/lib/matches/feed";

export type MatchFeedResult = {
  matches: FeedMatch[];
  total: number;
  hasMore: boolean;
  failed: boolean;
};

/** One server-side page of `public_match_feed` (newest first), honouring every filter. */
export async function loadMatchFeed(
  filters: FeedFilters,
  now: Date = new Date(),
): Promise<MatchFeedResult> {
  const supabase = await createSupabaseServerClient();
  let query = supabase
    .from("public_match_feed")
    .select(MATCH_FEED_COLUMNS, { count: "exact" })
    .order("event_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false })
    .range(0, filters.limit - 1);

  const { gte, lt } = resolveDateRange(filters, now);
  if (gte) query = query.gte("event_at", gte);
  if (lt) query = query.lt("event_at", lt);
  if (filters.source !== "all") query = query.eq("source", filters.source);
  if (filters.status !== "all") query = query.eq("status", filters.status);
  if (filters.city) query = query.eq("city", filters.city);
  if (filters.q) query = query.ilike("search_names", feedSearchPattern(filters.q));

  const { data, count, error } = (await query) as {
    data: unknown[] | null;
    count: number | null;
    error: { message: string } | null;
  };
  if (error) {
    console.error("[match-feed] load failed", { message: error.message });
    return { matches: [], total: 0, hasMore: false, failed: true };
  }
  const matches = parseFeedRows(data);
  const total = count ?? matches.length;
  return { matches, total, hasMore: total > filters.limit, failed: false };
}

/** City options for the filter, busiest first. */
export async function loadMatchFeedCities(): Promise<string[]> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = (await supabase
    .from("public_match_feed_cities")
    .select("city, matches_count")
    .order("matches_count", { ascending: false })
    .limit(50)) as {
    data: Array<{ city: string | null }> | null;
    error: { message: string } | null;
  };
  if (error) {
    console.error("[match-feed] cities load failed", { message: error.message });
    return [];
  }
  return (data ?? []).map((r) => r.city).filter((c): c is string => !!c);
}
