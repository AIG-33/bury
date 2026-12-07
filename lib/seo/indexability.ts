export type PlayerIndexSignals = {
  rated_matches_count: number | null;
  rated_matches_count_doubles: number | null;
  hasExternalRating: boolean;
};

/**
 * A public player profile is worth indexing only when it carries real tennis
 * data: at least one rated match (singles or doubles) or a linked Liga Tennisa
 * rating. Empty sign-up profiles are near-identical "thin" pages that Google
 * reports as "Crawled — currently not indexed"; they stay reachable for users
 * but get `noindex` and are left out of sitemap.xml. The page and the sitemap
 * must use this same predicate so the sitemap never lists a noindex URL.
 */
export function isPlayerProfileIndexable(p: PlayerIndexSignals): boolean {
  const matches = (p.rated_matches_count ?? 0) + (p.rated_matches_count_doubles ?? 0);
  return matches > 0 || p.hasExternalRating;
}

export type ClubRatingIndexSignals = {
  /** `club_rating_settings.enabled`; a club without a settings row is enabled. */
  enabled: boolean;
  /** Rows in `club_member_ratings` for the club, singles and doubles together. */
  ratedEntries: number;
};

/**
 * A club rating page is indexable only when the ladder is enabled and has at
 * least one rated player; otherwise it is an empty "no rated matches yet"
 * stub. Shared by the page metadata and sitemap.xml, like player profiles.
 */
export function isClubRatingIndexable(c: ClubRatingIndexSignals): boolean {
  return c.enabled && c.ratedEntries > 0;
}
