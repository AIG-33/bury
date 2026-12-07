import { createSupabaseAnonClient } from "@/lib/supabase/anon";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  FEED_PAGE_SIZE,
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
import { eloDeltaMatchIds, withEloDeltas, withLtEloDeltas } from "@/lib/matches/elo-delta";
import { loadEloDeltas, loadLtEloDeltas } from "@/lib/matches/elo-delta-query";
import { feedStatusFilter } from "@/lib/matches/live";
import { withLiveOverlays } from "@/lib/matches/live-score-query";
import { feedTextOrFilter } from "@/lib/matches/text-search";
import { cursorOrFilter, mergeTimeline, type TimelineRequest } from "@/lib/matches/timeline";
import {
  TOURNAMENT_SUGGESTION_LIMIT,
  formatTournamentKey,
  parseTournamentKey,
  parseTournamentRows,
  rankTournaments,
  tournamentFeedFilters,
  type TournamentSuggestion,
} from "@/lib/matches/tournament-search";

export type MatchTimelineResult = {
  /** Ascending by (sort_at, id). */
  matches: FeedMatch[];
  /** Rows matching the filters, all time directions. */
  total: number;
  hasBefore: boolean;
  hasAfter: boolean;
  failed: boolean;
};

type FeedClient = "server" | "anon";

/**
 * One filtered query on `public_match_feed_search` (the feed + normalised
 * name columns + `sort_at`). Several OR-groups (free text, player, cursor)
 * are folded into a single `or=(and(or(..),or(..)))` so they AND together.
 */
async function feedQuery(filters: FeedFilters, now: Date, client: FeedClient, extraOr: string[]) {
  const supabase =
    client === "anon" ? createSupabaseAnonClient() : await createSupabaseServerClient();
  return (select: string, count: boolean) => {
    let query = supabase
      .from("public_match_feed_search")
      .select(select, count ? { count: "exact", head: true } : undefined);
    const { gte, lt } = resolveDateRange(filters, now);
    if (gte) query = query.gte("event_at", gte);
    if (lt) query = query.lt("event_at", lt);
    if (filters.source !== "all") query = query.eq("source", filters.source);
    const status = filters.status !== "all" ? feedStatusFilter(filters.status, now) : null;
    for (const [column, value] of status?.eq ?? []) query = query.eq(column, value);
    if (status?.lte) query = query.lte(status.lte[0], status.lte[1]);
    if (filters.city) query = query.eq("city", filters.city);
    const tournamentKey = parseTournamentKey(filters.tournament);
    if (tournamentKey) {
      for (const [column, value] of tournamentFeedFilters(tournamentKey)) {
        query = query.eq(column, value);
      }
    }
    const groups: string[] = [];
    if (status?.or) groups.push(status.or);
    const text = feedTextOrFilter(filters.q);
    if (text) groups.push(text);
    const playerKey = parsePlayerKey(filters.player);
    if (playerKey) groups.push(playerFeedOrFilter(playerKey));
    if (!count) groups.push(...extraOr);
    if (groups.length === 1) query = query.or(groups[0]);
    else if (groups.length > 1) query = query.or(`and(${groups.map((g) => `or(${g})`).join(",")})`);
    return query;
  };
}

type Rows = { data: unknown[] | null; error: { message: string } | null };

async function chunk(
  filters: FeedFilters,
  now: Date,
  client: FeedClient,
  side: "before" | "after",
  bound: string,
): Promise<{ rows: FeedMatch[]; more: boolean } | null> {
  const build = await feedQuery(filters, now, client, [bound]);
  const { data, error } = (await build(MATCH_FEED_COLUMNS, false)
    .order("sort_at", { ascending: side === "after" })
    .order("id", { ascending: side === "after" })
    .limit(FEED_PAGE_SIZE + 1)) as Rows;
  if (error) {
    console.error("[match-feed] chunk failed", { side, message: error.message });
    return null;
  }
  const rows = parseFeedRows(data);
  return { rows: rows.slice(0, FEED_PAGE_SIZE), more: rows.length > FEED_PAGE_SIZE };
}

/**
 * One timeline window (see lib/matches/timeline.ts): around «now» on open,
 * or one chunk before / after a cursor. Every filter applies to every chunk.
 */
export async function loadMatchTimeline(
  filters: FeedFilters,
  request: TimelineRequest,
  now: Date = new Date(),
  { client = "server", withTotal = true }: { client?: FeedClient; withTotal?: boolean } = {},
): Promise<MatchTimelineResult> {
  const nowIso = now.toISOString();
  const nowBound = (side: "before" | "after") =>
    side === "before" ? `sort_at.lt."${nowIso}"` : `sort_at.gte."${nowIso}"`;

  const totalP = withTotal
    ? feedQuery(filters, now, client, []).then(
        async (build) => (await build("id", true)) as { count: number | null; error: unknown },
      )
    : Promise.resolve({ count: null, error: null });

  let before: { rows: FeedMatch[]; more: boolean } | null = { rows: [], more: true };
  let after: { rows: FeedMatch[]; more: boolean } | null = { rows: [], more: true };
  if (request.kind === "around") {
    [before, after] = await Promise.all([
      chunk(filters, now, client, "before", nowBound("before")),
      chunk(filters, now, client, "after", nowBound("after")),
    ]);
  } else if (request.kind === "before") {
    before = await chunk(filters, now, client, "before", cursorOrFilter("before", request.cursor));
  } else {
    after = await chunk(filters, now, client, "after", cursorOrFilter("after", request.cursor));
  }
  const total = await totalP;
  if (!before || !after) {
    return { matches: [], total: 0, hasBefore: false, hasAfter: false, failed: true };
  }
  const merged = mergeTimeline(before.rows, after.rows);
  const deltaIds = eloDeltaMatchIds(merged);
  const [ours, league] = await Promise.all([
    loadEloDeltas(deltaIds.ours, deltaIds.lt),
    loadLtEloDeltas(deltaIds.lt),
  ]);
  const matches = await withLiveOverlays(withLtEloDeltas(withEloDeltas(merged, ours), league));
  return {
    matches,
    total: typeof total.count === "number" ? total.count : matches.length,
    hasBefore: before.more,
    hasAfter: after.more,
    failed: false,
  };
}

const BY_ID_BATCH = 150;

/**
 * Feed rows by id (PlayTennis and Liga Tennisa alike) with every player's
 * Elo change and rating at match time attached. Missing / private ids are
 * simply absent from the result.
 */
export async function loadFeedMatchesByIds(
  ids: readonly string[],
): Promise<Map<string, FeedMatch>> {
  const unique = [...new Set(ids)];
  const out = new Map<string, FeedMatch>();
  if (unique.length === 0) return out;
  const supabase = createSupabaseAnonClient();
  const results = await Promise.all(
    Array.from(
      { length: Math.ceil(unique.length / BY_ID_BATCH) },
      (_, i) =>
        supabase
          .from("public_match_feed_search")
          .select(MATCH_FEED_COLUMNS)
          .in(
            "id",
            unique.slice(i * BY_ID_BATCH, (i + 1) * BY_ID_BATCH),
          ) as unknown as Promise<Rows>,
    ),
  );
  const rows: FeedMatch[] = [];
  for (const r of results) {
    if (r.error) {
      console.warn("[match-feed] by-id load failed", { message: r.error.message });
      continue;
    }
    rows.push(...parseFeedRows(r.data));
  }
  const deltaIds = eloDeltaMatchIds(rows);
  const [ours, league] = await Promise.all([
    loadEloDeltas(deltaIds.ours, deltaIds.lt),
    loadLtEloDeltas(deltaIds.lt),
  ]);
  for (const m of withLtEloDeltas(withEloDeltas(rows, ours), league)) out.set(m.id, m);
  return out;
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
