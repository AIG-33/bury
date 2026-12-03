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
