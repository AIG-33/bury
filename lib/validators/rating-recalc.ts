// =============================================================================
// Result of `recalc_ratings_full()` (also stored in rating_recalc_runs.stats).
// =============================================================================

import { z } from "zod";

const count = z.number().int().min(0);

export const RatingRecalcTrigger = z.enum(["lt_sync", "lt_link", "lt_unlink", "admin", "manual"]);
export type RatingRecalcTrigger = z.infer<typeof RatingRecalcTrigger>;

export const RatingRecalcChange = z.object({
  player_id: z.string().uuid(),
  discipline: z.enum(["singles", "doubles"]),
  old_elo: z.number().int(),
  new_elo: z.number().int(),
  old_count: count,
  new_count: count,
});
export type RatingRecalcChange = z.infer<typeof RatingRecalcChange>;

export const RatingRecalcStats = z.object({
  events: count,
  our_matches: count,
  lt_rated: count,
  lt_skipped: z.record(z.string(), count),
  fixed: count,
  linked_players: count,
  players_changed: count,
  shadow_players: count.optional(),
  history_deleted: count.optional(),
  history_inserted: count.optional(),
  fixed_updated: count.optional(),
  changes: z.array(RatingRecalcChange).optional(),
});
export type RatingRecalcStats = z.infer<typeof RatingRecalcStats>;

export const RatingRecalcResult = RatingRecalcStats.extend({
  ok: z.literal(true),
  skipped: z.boolean(),
  dry_run: z.boolean().optional(),
  run_id: z.string().uuid(),
  fingerprint: z.string(),
  duration_ms: count.optional(),
});
export type RatingRecalcResult = z.infer<typeof RatingRecalcResult>;
