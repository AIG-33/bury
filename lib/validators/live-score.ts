import { z } from "zod";

// =============================================================================
// JSONB shapes of match_live_scores.state and match_live_score_events.payload
// (supabase/migrations/20261207130000_match_live_scores.sql). Side 1 / side 2
// follow the match row: p1 / p2 for our matches, side1 / side2 for Liga
// Tennisa — the same order as the feed (`s1_*` / `s2_*`).
// =============================================================================

const games = z.number().int().min(0).max(99);

export const LiveSetSchema = z.object({
  p1: games,
  p2: games,
  tb_p1: games.nullable().optional(),
  tb_p2: games.nullable().optional(),
});
export type LiveSet = z.infer<typeof LiveSetSchema>;

/**
 * best_of — sets in the match (1 = one set / pro-set / timed);
 * set_games — games to take a set (6; 8 for a pro-set; 99 = no limit, timed);
 * tiebreak — at set_games:set_games the next game decides the set (7:6);
 * super_tiebreak — the deciding set is a match tie-break to 10 (points);
 * win_by_two — a set needs a two-game lead (off for «first to N games»).
 */
export const LiveFormatSchema = z.object({
  best_of: z.union([z.literal(1), z.literal(3), z.literal(5)]),
  set_games: z.number().int().min(1).max(99),
  tiebreak: z.boolean(),
  super_tiebreak: z.boolean(),
  win_by_two: z.boolean(),
});
export type LiveFormat = z.infer<typeof LiveFormatSchema>;

const LiveSnapshotSchema = z.object({
  sets: z.array(LiveSetSchema).max(5),
  current: z.object({ p1: games, p2: games }),
});
export type LiveSnapshot = z.infer<typeof LiveSnapshotSchema>;

export const LIVE_HISTORY_LIMIT = 60;

export const LiveScoreStateSchema = LiveSnapshotSchema.extend({
  format: LiveFormatSchema,
  /** Undo stack: snapshots before each change, newest last. */
  history: z.array(LiveSnapshotSchema).max(LIVE_HISTORY_LIMIT),
});
export type LiveScoreState = z.infer<typeof LiveScoreStateSchema>;

export const LiveSideSchema = z.union([z.literal(1), z.literal(2)]);
export type LiveSide = z.infer<typeof LiveSideSchema>;

export const LiveScoreActionSchema = z.discriminatedUnion("type", [
  /** +1 game (or +1 point in a super tie-break) for a side. */
  z.object({ type: z.literal("game"), side: LiveSideSchema }),
  /** Tie-break points of a set that ended 7:6 (optional detail). */
  z.object({
    type: z.literal("tiebreak"),
    set_index: z.number().int().min(0).max(4),
    p1: games,
    p2: games,
  }),
  z.object({ type: z.literal("undo") }),
]);
export type LiveScoreAction = z.infer<typeof LiveScoreActionSchema>;

export const LIVE_STATUSES = ["live", "finished", "abandoned"] as const;
export type LiveStatus = (typeof LIVE_STATUSES)[number];

/** A match_live_scores row as read by the app (anon / RLS-scoped select or Realtime). */
export const LiveScoreRowSchema = z.object({
  id: z.string().uuid(),
  match_id: z.string().uuid().nullable(),
  external_match_id: z.string().uuid().nullable(),
  subject_id: z.string().uuid(),
  state: LiveScoreStateSchema,
  status: z.enum(LIVE_STATUSES),
  version: z.number().int().min(1),
  started_at: z.string(),
  finished_at: z.string().nullable(),
  updated_at: z.string(),
  updated_by: z.string().uuid().nullable(),
});
export type LiveScoreRow = z.infer<typeof LiveScoreRowSchema>;

/** What cards need of a live score (wire shape of FeedMatch.live and the Realtime overlay). */
export const LiveOverlaySchema = z.object({
  subjectId: z.string(),
  status: z.enum(LIVE_STATUSES),
  version: z.number().int(),
  state: LiveScoreStateSchema,
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  updatedAt: z.string(),
});
export type LiveOverlay = z.infer<typeof LiveOverlaySchema>;

export const LIVE_SCORE_COLUMNS =
  "id, match_id, external_match_id, subject_id, state, status, version, started_at, finished_at, updated_at, updated_by";
