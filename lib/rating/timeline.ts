// =============================================================================
// Pure helpers for the internal Elo timeline (chart + hero stats).
// =============================================================================

const SEED_REASONS = new Set(["onboarding", "external_import"]);

/**
 * The full replay (recalc_ratings_full) treats the quiz / LT-import value as
 * the rating the player STARTED with, so Liga Tennisa matches played before
 * the sign-up are replayed on top of it. A seed row recorded after such
 * matches would draw a fake jump in the middle of the chart — drop seed rows
 * that come after the first match row. Input and output are oldest → newest.
 */
export function dropLateSeedRows<T extends { reason: string }>(rows: T[]): T[] {
  let seenMatch = false;
  return rows.filter((r) => {
    if (r.reason === "match") {
      seenMatch = true;
      return true;
    }
    return !(seenMatch && SEED_REASONS.has(r.reason));
  });
}
