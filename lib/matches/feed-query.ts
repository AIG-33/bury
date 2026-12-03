import { createSupabaseAnonClient } from "@/lib/supabase/anon";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  MATCH_FEED_COLUMNS,
  parseFeedRows,
  resolveDateRange,
  type FeedFilters,
  type FeedMatch,
} from "@/lib/matches/feed";
import {
  PLAYER_SUGGESTION_LIMIT,
  parsePlayerKey,
  parseSuggestionRows,
  playerFeedOrFilter,
  rankSuggestions,
  type PlayerSuggestion,
} from "@/lib/matches/player-search";
import { feedTextOrFilter } from "@/lib/matches/text-search";
import {
  TOURNAMENT_SUGGESTION_LIMIT,
  formatTournamentKey,
  parseTournamentKey,
  parseTournamentRows,
  rankTournaments,
  tournamentFeedFilters,
  type TournamentSuggestion,
} from "@/lib/matches/tournament-search";

export type MatchFeedResult = {
  matches: FeedMatch[];
  total: number;
  hasMore: boolean;
  failed: boolean;
};

/**
 * One server-side page of the feed (newest first), honouring every filter.
 * `public_match_feed_search` = `public_match_feed` + normalised name columns.
 */
export async function loadMatchFeed(
  filters: FeedFilters,
  now: Date = new Date(),
): Promise<MatchFeedResult> {
  const supabase = await createSupabaseServerClient();
  let query = supabase
    .from("public_match_feed_search")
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
  const text = feedTextOrFilter(filters.q);
  if (text) query = query.or(text);
  const playerKey = parsePlayerKey(filters.player);
  if (playerKey) query = query.or(playerFeedOrFilter(playerKey));
  const tournamentKey = parseTournamentKey(filters.tournament);
  if (tournamentKey) {
    for (const [column, value] of tournamentFeedFilters(tournamentKey)) {
      query = query.eq(column, value);
    }
  }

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

const SUGGESTION_COLUMNS =
  "player_key, player_id, lt_external_id, display_name, avatar_url, matches_count, pt_matches, lt_matches";

/**
 * Combobox suggestions. Anonymous client on purpose: the data is public and
 * the response is CDN-cacheable (no auth cookies involved).
 */
export async function searchFeedPlayers(q: string): Promise<PlayerSuggestion[] | null> {
  const supabase = createSupabaseAnonClient();
  const { data, error } = (await supabase.rpc(
    "search_match_feed_players" as never,
    {
      p_query: q,
      p_limit: 24,
    } as never,
  )) as { data: unknown[] | null; error: { message: string } | null };
  if (error) {
    console.error("[match-feed] player search failed", { message: error.message });
    return null;
  }
  return rankSuggestions(parseSuggestionRows(data), q, PLAYER_SUGGESTION_LIMIT);
}

/** The picked person for the chip in the search field. */
export async function loadFeedPlayer(key: string | null): Promise<PlayerSuggestion | null> {
  const parsed = parsePlayerKey(key);
  if (!parsed) return null;
  const supabase = await createSupabaseServerClient();
  const { data, error } = (await supabase
    .from("public_match_feed_players")
    .select(SUGGESTION_COLUMNS)
    .eq("player_key", `${parsed.kind}:${parsed.id}`)
    .limit(1)) as { data: unknown[] | null; error: { message: string } | null };
  if (error) {
    console.error("[match-feed] player load failed", { message: error.message });
    return null;
  }
  return parseSuggestionRows(data)[0] ?? null;
}

const TOURNAMENT_COLUMNS = "tournament_key, source, name, starts_on, ends_on, matches_count";

/** «Турниры» group of the combobox (anonymous client, CDN-cacheable like players). */
export async function searchFeedTournaments(q: string): Promise<TournamentSuggestion[] | null> {
  const supabase = createSupabaseAnonClient();
  const { data, error } = (await supabase.rpc(
    "search_match_feed_tournaments" as never,
    {
      p_query: q,
      p_limit: 18,
    } as never,
  )) as { data: unknown[] | null; error: { message: string } | null };
  if (error) {
    console.error("[match-feed] tournament search failed", { message: error.message });
    return null;
  }
  return rankTournaments(parseTournamentRows(data), q, TOURNAMENT_SUGGESTION_LIMIT);
}

/** The picked tournament for the chip in the search field. */
export async function loadFeedTournament(
  key: string | null,
  client: "server" | "anon" = "server",
): Promise<TournamentSuggestion | null> {
  const parsed = parseTournamentKey(key);
  if (!parsed) return null;
  const supabase =
    client === "anon" ? createSupabaseAnonClient() : await createSupabaseServerClient();
  const { data, error } = (await supabase
    .from("public_match_feed_tournaments")
    .select(TOURNAMENT_COLUMNS)
    .eq("tournament_key", formatTournamentKey(parsed))
    .limit(1)) as { data: unknown[] | null; error: { message: string } | null };
  if (error) {
    console.error("[match-feed] tournament load failed", { message: error.message });
    return null;
  }
  return parseTournamentRows(data)[0] ?? null;
}
