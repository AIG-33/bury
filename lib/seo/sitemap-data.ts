import { createSupabaseAnonClient } from "@/lib/supabase/anon";
import { isClubRatingIndexable, isPlayerProfileIndexable } from "./indexability";
import { LOCALES, SITE_URL } from "./site";

export type SitemapEntry = {
  url: string;
  lastModified?: Date;
  changeFrequency?: "always" | "hourly" | "daily" | "weekly" | "monthly" | "yearly" | "never";
  priority?: number;
};

const STATIC_PUBLIC_PATHS: Array<{
  path: string;
  priority: number;
  changeFrequency: SitemapEntry["changeFrequency"];
}> = [
  { path: "", priority: 1.0, changeFrequency: "daily" },
  { path: "/open-matches", priority: 0.95, changeFrequency: "hourly" },
  { path: "/tournaments", priority: 0.95, changeFrequency: "daily" },
  { path: "/players", priority: 0.9, changeFrequency: "daily" },
  { path: "/coaches", priority: 0.9, changeFrequency: "weekly" },
  { path: "/coaches/map", priority: 0.75, changeFrequency: "weekly" },
  { path: "/venues", priority: 0.9, changeFrequency: "weekly" },
  { path: "/clubs", priority: 0.85, changeFrequency: "weekly" },
  { path: "/matches", priority: 0.9, changeFrequency: "hourly" },
  { path: "/help", priority: 0.5, changeFrequency: "monthly" },
  { path: "/help/guide", priority: 0.55, changeFrequency: "monthly" },
  { path: "/support", priority: 0.4, changeFrequency: "monthly" },
  { path: "/privacy", priority: 0.3, changeFrequency: "yearly" },
];

function localeUrl(locale: string, path: string): string {
  return `${SITE_URL}/${locale}${path}`;
}

/**
 * Loads all indexable public URLs for sitemap.xml.
 * Uses the anon Supabase client — only rows visible to anonymous users are included.
 */
export async function loadSitemapEntries(): Promise<SitemapEntry[]> {
  const entries: SitemapEntry[] = [];
  const now = new Date();

  for (const locale of LOCALES) {
    for (const item of STATIC_PUBLIC_PATHS) {
      entries.push({
        url: localeUrl(locale, item.path),
        lastModified: now,
        changeFrequency: item.changeFrequency,
        priority: item.priority,
      });
    }
  }

  try {
    const supabase = createSupabaseAnonClient();

    const [
      tournamentsRes,
      venuesRes,
      clubsRes,
      coachesRes,
      openMatchesRes,
      playersRes,
      externalRatingsRes,
      clubRatingRowsRes,
      clubRatingSettingsRes,
    ] = await Promise.all([
      supabase
        .from("tournaments")
        .select("id, updated_at")
        .eq("privacy", "public")
        .in("status", ["registration", "in_progress", "finished"])
        .limit(2000),
      supabase.from("venues").select("id, updated_at").eq("country", "BY").limit(500),
      supabase.from("clubs").select("id, slug, updated_at").limit(500),
      supabase.from("public_coach_directory").select("id").limit(500),
      supabase
        .from("open_matches")
        .select("id, updated_at")
        .in("status", ["open", "filled"])
        .gte("starts_at", now.toISOString())
        .limit(500),
      supabase
        .from("public_player_directory")
        .select("id, last_match_at, rated_matches_count, rated_matches_count_doubles")
        .order("current_elo", { ascending: false })
        .limit(1000),
      supabase
        .from("external_ratings")
        .select("player_id")
        .eq("source", "liga_tennisa")
        .limit(5000),
      supabase.from("club_member_ratings").select("club_id").limit(10000),
      supabase.from("club_rating_settings").select("club_id, enabled").limit(500),
    ]);

    type DatedPath = { path: string; lastModified: Date };

    const toDate = (value: string | null | undefined): Date => (value ? new Date(value) : now);

    const pushPaths = (
      paths: DatedPath[],
      priority: number,
      changeFrequency: SitemapEntry["changeFrequency"],
    ) => {
      for (const { path, lastModified } of paths) {
        for (const locale of LOCALES) {
          entries.push({ url: localeUrl(locale, path), lastModified, changeFrequency, priority });
        }
      }
    };

    type IdRow = { id: string; updated_at?: string | null };
    type ClubRow = { id: string; slug: string; updated_at?: string | null };
    type PlayerRow = {
      id: string;
      last_match_at: string | null;
      rated_matches_count: number | null;
      rated_matches_count_doubles: number | null;
    };

    const tournamentPaths = ((tournamentsRes.data ?? []) as IdRow[]).map((r) => ({
      path: `/tournaments/${r.id}`,
      lastModified: toDate(r.updated_at),
    }));
    const venuePaths = ((venuesRes.data ?? []) as IdRow[]).map((r) => ({
      path: `/venues/${r.id}`,
      lastModified: toDate(r.updated_at),
    }));
    const clubRows = (clubsRes.data ?? []) as ClubRow[];
    const clubPaths = clubRows.map((r) => ({
      path: `/clubs/${r.slug}`,
      lastModified: toDate(r.updated_at),
    }));
    const ratedEntriesByClub = new Map<string, number>();
    for (const { club_id } of (clubRatingRowsRes.data ?? []) as Array<{ club_id: string }>) {
      ratedEntriesByClub.set(club_id, (ratedEntriesByClub.get(club_id) ?? 0) + 1);
    }
    const disabledRatingClubs = new Set(
      ((clubRatingSettingsRes.data ?? []) as Array<{ club_id: string; enabled: boolean }>)
        .filter((r) => !r.enabled)
        .map((r) => r.club_id),
    );
    const clubRatingPaths = clubRows
      .filter((r) =>
        isClubRatingIndexable({
          enabled: !disabledRatingClubs.has(r.id),
          ratedEntries: ratedEntriesByClub.get(r.id) ?? 0,
        }),
      )
      .map((r) => ({
        path: `/clubs/${r.slug}/rating`,
        lastModified: toDate(r.updated_at),
      }));
    const coachPaths = ((coachesRes.data ?? []) as IdRow[]).map((r) => ({
      path: `/coaches/${r.id}`,
      lastModified: now,
    }));
    const openMatchPaths = ((openMatchesRes.data ?? []) as IdRow[]).map((r) => ({
      path: `/open-matches/${r.id}`,
      lastModified: toDate(r.updated_at),
    }));
    const ratedExternally = new Set(
      ((externalRatingsRes.data ?? []) as Array<{ player_id: string }>).map((r) => r.player_id),
    );
    const playerPaths = ((playersRes.data ?? []) as PlayerRow[])
      .filter((r) =>
        isPlayerProfileIndexable({ ...r, hasExternalRating: ratedExternally.has(r.id) }),
      )
      .map((r) => ({
        path: `/players/${r.id}`,
        lastModified: toDate(r.last_match_at),
      }));

    pushPaths(tournamentPaths, 0.75, "weekly");
    pushPaths(venuePaths, 0.7, "monthly");
    pushPaths(clubPaths, 0.7, "weekly");
    pushPaths(clubRatingPaths, 0.6, "weekly");
    pushPaths(coachPaths, 0.65, "weekly");
    pushPaths(openMatchPaths, 0.7, "daily");
    pushPaths(playerPaths, 0.6, "weekly");
  } catch {
    // Sitemap still returns static routes if Supabase is unavailable at build time.
  }

  return entries;
}
