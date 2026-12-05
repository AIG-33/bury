// =============================================================================
// Pure helpers for the internal Elo timeline (chart + hero stats).
// =============================================================================

const SEED_REASONS = new Set(["onboarding", "external_import"]);

/**
 * The full replay (recalc_ratings_full) can place historical match rows before
 * the signup-time seed row. That seed row would draw a fake jump in the
 * middle of the chart, so drop seed rows that come after the first match row.
 * Input and output are oldest → newest.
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
