// =============================================================================
// External-tournament Zod schemas.
//
// `LtTournamentFeedItem` whitelists the fields of one row of
// https://www.ligatennisa.com/api/tournaments that the card needs. Everything
// else in the upstream row (draw, matches, predictions, ...) is stripped by
// `z.object` — it never reaches our code or DB. `players_order` is kept only
// as a string so we can count entries; player ids are discarded after that.
// =============================================================================

import { z } from "zod";

const looseString = z.union([z.string(), z.null(), z.undefined()]).transform((v) => {
  if (v == null) return null;
  const trimmed = v.trim();
  return trimmed.length === 0 ? null : trimmed;
});

const looseInt = z.union([z.number().int(), z.null(), z.undefined()]).transform((v) => v ?? null);

export const LtTournamentFeedItem = z.object({
  id: z.number().int().positive(),
  name: z.string().trim().min(1),
  logo_url: looseString,
  address: looseString,
  start_date: z.string().min(10),
  city: looseString,
  tournament_type: looseInt,
  tournament_level: looseInt,
  /** 1 = registration open («Запись» tab on ligatennisa.com), 2 = in progress. */
  status: z.number().int(),
  players_order: looseString,
});
export type LtTournamentFeedItem = z.infer<typeof LtTournamentFeedItem>;

/** `players_order` JSON: entrant ids plus formed doubles pairs. */
export const LtPlayersOrder = z.object({
  players: z.array(z.number()).default([]),
  pairs: z.array(z.array(z.number())).optional(),
});

/** One row of `/api/tournaments/playedTournaments?page=N` (finished archive, 50 per page). */
export const LtPlayedTournament = z.object({
  id: z.number().int().positive(),
  start_date: z.string().min(10),
  status: z.number().int(),
  winnerName: looseString,
});
export type LtPlayedTournament = z.infer<typeof LtPlayedTournament>;

/**
 * Entrant as embedded in the tournament page props. Upstream also sends
 * avatar, levels and calibration metadata — only id + public name survive.
 */
export const LtRegisteredPlayer = z.object({
  id: z.number().int().positive(),
  first_name: looseString,
  last_name: looseString,
});
export type LtRegisteredPlayer = z.infer<typeof LtRegisteredPlayer>;

const looseId = z.union([z.number().int(), z.string(), z.null(), z.undefined()]).transform((v) => {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
});

/** One upstream match. Doubles: side 1 = player1 + player3, side 2 = player2 + player4. */
export const LtMatch = z.object({
  id: z.number().int().positive(),
  player1_id: looseId,
  player2_id: looseId,
  player3_id: looseId,
  player4_id: looseId,
  /** Bracket column; null for the 3rd-place match and team-format meetings. */
  stage: looseInt,
  winner_id: looseId,
  score: looseString,
  time: looseString,
});
export type LtMatch = z.infer<typeof LtMatch>;

const LtBracketSlot = z.object({ matchId: z.number().int().optional() });

/** `pageProps` of ligatennisa.com/tournaments/[id] (Next.js data route). */
export const LtTournamentPageProps = z.object({
  tournament: LtTournamentFeedItem,
  tournamentMatches: z.array(z.unknown()).default([]),
  brackets: z
    .array(z.array(LtBracketSlot).catch([]))
    .nullable()
    .default(null)
    .transform((v) => v ?? []),
  registeredPlayers: z.array(z.unknown()).default([]),
  qualStageCount: looseInt,
  thirdPlaceMatchId: looseInt,
});
export type LtTournamentPageProps = z.infer<typeof LtTournamentPageProps>;

export const ExternalMatchRound = z
  .string()
  .regex(/^(qualification|round_of_\d+|quarterfinal|semifinal|final|third_place|group)$/u);

/** `external_matches.score` jsonb. */
export const ExternalMatchScore = z.object({
  sets: z.array(
    z.object({ p1: z.number().int().min(0).max(99), p2: z.number().int().min(0).max(99) }),
  ),
  walkover: z.boolean(),
  retired: z.boolean(),
});
export type ExternalMatchScore = z.infer<typeof ExternalMatchScore>;

const count = z.number().int().min(0);

/** `external_sync_runs.stats` jsonb — counters of one cron run. */
export const ExternalSyncStats = z.object({
  tournaments: z
    .object({ fetched: count, upserted: count, added: count, open: count, closed_missing: count })
    .nullable(),
  results: z
    .object({
      archive_rows: count,
      candidates: count,
      synced: count,
      failed: count,
      matches: count,
      matches_added: count,
      matches_updated: count,
      matches_removed: count,
      players: count,
    })
    .nullable(),
  /** Unified Elo replay after the sync (recalc_ratings_full); absent on older runs. */
  ratings: z
    .object({
      skipped: z.boolean(),
      players_changed: count,
      lt_rated: count,
      run_id: z.string().uuid(),
    })
    .nullable()
    .optional(),
  /** League Elo snapshots of players (lt-elo-sync.ts); absent on older runs. */
  elo: z
    .object({
      queued: count,
      checked: count,
      failed: count,
      baselines: count,
      changed: count,
      attributed: count,
      pending: count,
      /** Absent on runs before LT avatars were read. */
      avatars: count.optional(),
    })
    .nullable()
    .optional(),
  /** «My match» notifications sent to linked players (my-matches-sync.ts). */
  notifications: z
    .object({ candidates: count, scheduled: count, results: count, elo: count })
    .nullable()
    .optional(),
  errors: z.array(z.string().max(500)).max(20),
});
export type ExternalSyncStats = z.infer<typeof ExternalSyncStats>;

export const ExternalTournamentStatus = z.enum(["registration", "in_progress", "finished"]);
export type ExternalTournamentStatus = z.infer<typeof ExternalTournamentStatus>;

export const ExternalTournamentRegistrationStatus = z.enum(["open", "closed"]);
export type ExternalTournamentRegistrationStatus = z.infer<
  typeof ExternalTournamentRegistrationStatus
>;

/** Row shape as read from `public.external_tournaments` for the public UI. */
export const ExternalTournamentRow = z.object({
  id: z.string().uuid(),
  source: z.literal("liga_tennisa"),
  external_id: z.string(),
  name: z.string(),
  starts_on: z.string(),
  ends_on: z.string().nullable(),
  city: z.string().nullable(),
  venue: z.string().nullable(),
  category: z.string().nullable(),
  discipline: z.enum(["singles", "doubles"]).nullable(),
  registration_status: ExternalTournamentRegistrationStatus,
  registration_url: z.string().url(),
  participants_count: z.number().int().nullable(),
  max_participants: z.number().int().nullable(),
  fee_byn: z
    .union([z.number(), z.string()])
    .nullable()
    .transform((v) => (v == null ? null : Number(v))),
  image_url: z.string().url().nullable(),
  status: ExternalTournamentStatus,
  winner_name: z.string().nullable(),
  finalist_name: z.string().nullable(),
  matches_count: z.number().int().nullable(),
});
export type ExternalTournamentRow = z.infer<typeof ExternalTournamentRow>;

export const ExternalPlayerRow = z.object({
  id: z.string().uuid(),
  external_id: z.string(),
  display_name: z.string(),
  profile_url: z.string().url(),
});
export type ExternalPlayerRow = z.infer<typeof ExternalPlayerRow>;

export const ExternalMatchRow = z.object({
  id: z.string().uuid(),
  external_id: z.string(),
  round: ExternalMatchRound,
  stage_index: z.number().int().nullable(),
  position: z.number().int().nullable(),
  played_at: z.string().nullable(),
  side1_player1_id: z.string().uuid().nullable(),
  side1_player2_id: z.string().uuid().nullable(),
  side2_player1_id: z.string().uuid().nullable(),
  side2_player2_id: z.string().uuid().nullable(),
  score_text: z.string().nullable(),
  score: ExternalMatchScore.nullable().catch(null),
  winner_side: z.union([z.literal(1), z.literal(2)]).nullable(),
});
export type ExternalMatchRow = z.infer<typeof ExternalMatchRow>;
