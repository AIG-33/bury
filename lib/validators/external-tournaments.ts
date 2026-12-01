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
});
export type ExternalTournamentRow = z.infer<typeof ExternalTournamentRow>;
