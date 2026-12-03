// =============================================================================
// Server-side entry point of the unified Elo replay.
//
// The computation itself is the Postgres function `recalc_ratings_full`
// (PlayTennis + Liga Tennisa matches on one timeline, see lib/rating/replay.ts
// for the reference rules). It is cheap (~1 s on the full history) and skips
// itself when nothing changed since the last applied run, so callers can
// fire it after every LT sync and every link/unlink.
// =============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { RatingRecalcResult, type RatingRecalcTrigger } from "@/lib/validators/rating-recalc";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnySupabase = SupabaseClient<any, any, any>;

export type FullRecalcOutcome =
  | { ok: true; result: RatingRecalcResult }
  | { ok: false; error: string };

/** Must be called with the service-role client (the function is service-only). */
export async function runFullRatingRecalc(
  service: AnySupabase,
  trigger: RatingRecalcTrigger,
  opts: { force?: boolean; dryRun?: boolean } = {},
): Promise<FullRecalcOutcome> {
  const { data, error } = await service.rpc("recalc_ratings_full", {
    p_trigger: trigger,
    p_force: opts.force ?? false,
    p_dry_run: opts.dryRun ?? false,
  });
  if (error) {
    console.error("[rating] recalc_ratings_full failed", { trigger, message: error.message });
    return { ok: false, error: error.message };
  }
  const parsed = RatingRecalcResult.safeParse(data);
  if (!parsed.success) {
    console.error("[rating] recalc_ratings_full returned an unexpected payload", { trigger });
    return { ok: false, error: "invalid_result" };
  }
  return { ok: true, result: parsed.data };
}
