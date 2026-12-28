import { z } from "zod";
import {
  CourtLadderSettingsSchema,
  DEFAULT_COURT_LADDER_SETTINGS,
  type CourtLadderSettings,
} from "@/lib/validators/court-ladder";

// ─── Catalogue values ────────────────────────────────────────────────────────

export const TOURNAMENT_FORMATS = [
  "single_elimination",
  "double_elimination",
  "round_robin",
  "group_playoff",
  "swiss",
  "compass",
  "court_ladder",
] as const;
export type TournamentFormat = (typeof TOURNAMENT_FORMATS)[number];

export const SUPPORTED_FORMATS_MVP: TournamentFormat[] = [
  "single_elimination",
  "round_robin",
  "group_playoff",
  "court_ladder",
];

// Singles (default) vs doubles. In a doubles tournament every participant
// row is a PAIR (player_id = captain, partner_id = partner); matches are
// written with is_doubles + partner columns and rate the doubles Elo ladder.
export const TOURNAMENT_DISCIPLINES = ["singles", "doubles"] as const;
export type TournamentDiscipline = (typeof TOURNAMENT_DISCIPLINES)[number];

// Power-of-two bracket sizes that can be picked when the organiser closes the
// group stage of a hybrid tournament. 2 = direct final, 4 = semis, etc.
export const PLAYOFF_SIZES = [2, 4, 8, 16, 32] as const;
export type PlayoffSize = (typeof PLAYOFF_SIZES)[number];

// Stages a match can belong to inside a hybrid tournament. Null = legacy
// single-elim / round-robin tournament that pre-dates this enum.
export const MATCH_STAGES = ["group", "playoff", "third_place"] as const;
export type MatchStage = (typeof MATCH_STAGES)[number];

export const TOURNAMENT_STATUSES = [
  "draft",
  "registration",
  "in_progress",
  "finished",
  "cancelled",
] as const;
export type TournamentStatus = (typeof TOURNAMENT_STATUSES)[number];

export const SEEDING_METHODS = ["rating", "random", "manual"] as const;
export type SeedingMethod = (typeof SEEDING_METHODS)[number];

// Who can open the tournament. "club" is historical: it means participants and
// organizers only. "club_members" adds approved members of the tournament's
// club. Enforced by the `tournaments_read` policy and is_tournament_visible().
export const PRIVACY_OPTIONS = ["club", "club_members", "public"] as const;
export type Privacy = (typeof PRIVACY_OPTIONS)[number];

// How player applications get confirmed: 'manual' — the organizer approves
// each one by hand (historical behaviour, default); 'auto' — an application
// is approved immediately while registration is open and seats remain.
export const APPLICATION_MODES = ["manual", "auto"] as const;
export type ApplicationMode = (typeof APPLICATION_MODES)[number];

export const SURFACES = ["hard", "clay", "grass", "carpet"] as const;
export type Surface = (typeof SURFACES)[number];

// ─── Match rules (stored as JSONB) ───────────────────────────────────────────

export const MATCH_RULE_KINDS = [
  "best_of_3",
  "best_of_5",
  "single_set",
  "pro_set",
  "first_to_games",
  "timed",
] as const;
export type MatchRuleKind = (typeof MATCH_RULE_KINDS)[number];

/**
 * Free-form match rules. Kept as a single discriminated union to:
 *   – render a simple selector in the coach form,
 *   – be self-contained when stored as JSONB on the tournament row.
 *
 * Defaults match standard amateur tennis: best-of-3 sets, no-ad off,
 * super-tiebreak in lieu of 3rd set is OFF unless explicitly enabled.
 */
export const MatchRulesSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("best_of_3"),
    // Up to 10 so "tiebreak sets" (each set is a race to 10) are possible.
    set_target: z.number().int().min(4).max(10).default(6),
    no_ad: z.boolean().default(false),
    super_tiebreak_decider: z.boolean().default(false),
    set_tiebreak_at: z.number().int().min(5).max(10).default(6),
  }),
  z.object({
    kind: z.literal("best_of_5"),
    set_target: z.number().int().min(4).max(10).default(6),
    no_ad: z.boolean().default(false),
    set_tiebreak_at: z.number().int().min(5).max(10).default(6),
  }),
  z.object({
    kind: z.literal("single_set"),
    set_target: z.number().int().min(4).max(10).default(6),
    no_ad: z.boolean().default(false),
    set_tiebreak_at: z.number().int().min(5).max(10).default(6),
  }),
  z.object({
    kind: z.literal("pro_set"),
    target_games: z.number().int().min(7).max(12).default(8),
    no_ad: z.boolean().default(false),
  }),
  z.object({
    kind: z.literal("first_to_games"),
    target_games: z.number().int().min(2).max(15).default(4),
    no_ad: z.boolean().default(false),
  }),
  z.object({
    kind: z.literal("timed"),
    minutes: z.number().int().min(15).max(180).default(45),
    no_ad: z.boolean().default(false),
  }),
]);

export type MatchRules = z.infer<typeof MatchRulesSchema>;

export const DEFAULT_MATCH_RULES: MatchRules = {
  kind: "best_of_3",
  set_target: 6,
  no_ad: false,
  super_tiebreak_decider: false,
  set_tiebreak_at: 6,
};

// ─── Tournament form ─────────────────────────────────────────────────────────

// Accept string | "" | null | undefined and normalise to a trimmed string or null.
// Using preprocess avoids the "Invalid input" error you get from a chained
// `.optional().or(z.literal(""))` when react-hook-form sends `null` for an
// untouched optional field.
const optionalTextMax = (max: number) =>
  z.preprocess((v) => {
    if (v == null) return null;
    if (typeof v !== "string") return v;
    const trimmed = v.trim();
    return trimmed.length === 0 ? null : trimmed;
  }, z.string().max(max).nullable());

const optionalText = optionalTextMax(2000);

// Public URL of an uploaded regulations document. The bucket enforces mime
// type + size server-side; here we sanity-check the shape and extension.
export const REGULATIONS_FILE_EXT_RE = /\.(pdf|doc|docx)$/i;

const optionalRegulationsFileUrl = z.preprocess(
  (v) => {
    if (v == null) return null;
    if (typeof v === "string" && v.trim().length === 0) return null;
    return v;
  },
  z
    .string()
    .url()
    .max(2048)
    .refine((u) => REGULATIONS_FILE_EXT_RE.test(new URL(u).pathname), {
      message: "expected a PDF/DOC/DOCX file URL",
    })
    .nullable(),
);

const optionalDateString = z.preprocess(
  (v) => {
    if (v == null) return null;
    if (typeof v === "string" && v.trim().length === 0) return null;
    return v;
  },
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD")
    .nullable(),
);

const optionalIntInRange = (min: number, max: number) =>
  z.preprocess((v) => {
    if (v == null) return null;
    if (typeof v === "string" && v.trim().length === 0) return null;
    return v;
  }, z.coerce.number().int().min(min).max(max).nullable());

// HH:MM (24h). Stored in `tournaments.start_time` as `time without time zone`,
// interpreted in Europe/Minsk per AGENTS.md §1. Optional.
const optionalTimeOfDay = z.preprocess(
  (v) => {
    if (v == null) return null;
    if (typeof v === "string" && v.trim().length === 0) return null;
    return v;
  },
  z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "expected HH:MM")
    .nullable(),
);

export const TournamentFormSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: optionalText,
  format: z.enum(TOURNAMENT_FORMATS).default("single_elimination"),
  // Locked once the tournament has participants — flipping it would orphan
  // solo registrations (or strand pairs in a singles draw).
  discipline: z.enum(TOURNAMENT_DISCIPLINES).default("singles"),
  surface: z.enum(SURFACES).optional().nullable(),
  starts_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD"),
  start_time: optionalTimeOfDay,
  ends_on: optionalDateString,
  registration_deadline: optionalDateString,
  max_participants: optionalIntInRange(2, 128),
  entry_fee_byn: optionalIntInRange(0, 100000),
  privacy: z.enum(PRIVACY_OPTIONS).default("club"),
  application_mode: z.enum(APPLICATION_MODES).default("manual"),
  // Optional link to a club the organiser owns/administers. Club tournaments
  // feed that club's internal rating. Empty = a standalone tournament.
  club_id: z
    .preprocess((v) => (v == null || v === "" ? null : v), z.string().uuid().nullable())
    .default(null),
  draw_method: z.enum(SEEDING_METHODS).default("rating"),
  prizes_description: optionalText,
  match_rules: MatchRulesSchema.default(DEFAULT_MATCH_RULES),
  // Empty array = no venues bound (e.g. "TBD"). Order is not significant.
  venue_ids: z.array(z.string().uuid()).max(20).default([]),
  // Hybrid (group + playoff) tournaments only — toggles a 3rd-place match
  // between the two losing semi-finalists. Ignored for other formats.
  third_place_match: z.boolean().default(false),
  // Privacy: don't show the organizer's name/avatar on the public page.
  hide_organizer: z.boolean().default(false),
  // Tournament regulations ("регламент") — free-form text and/or an attached
  // document. Both optional and independent from description. Kept in the
  // template payload deliberately: like prizes_description the text is
  // reusable, and the file URL is public + permanent (branding-image style).
  regulations_text: optionalTextMax(20000),
  regulations_file_url: optionalRegulationsFileUrl,
  // court_ladder only (null for other formats): courts, rounds, schedule,
  // scoring — see docs/tournament-formats/mexicano.md.
  format_settings: CourtLadderSettingsSchema.nullable().default(null),
  // false = the tournament's matches never move Elo.
  is_rated: z.boolean().default(true),
});

export type TournamentForm = z.infer<typeof TournamentFormSchema>;

/** True when the chosen visibility has no club to apply to. */
export function visibilityNeedsClub(v: { privacy: Privacy; club_id: string | null }): boolean {
  return v.privacy === "club_members" && !v.club_id;
}

/**
 * What the form and the save actions validate. Kept apart from
 * TournamentFormSchema because templates and clone drafts extend that object
 * and may hold the visibility without a club until the organizer picks one.
 */
export const TournamentSaveSchema = TournamentFormSchema.superRefine((v, ctx) => {
  if (visibilityNeedsClub(v)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["club_id"], message: "club_required" });
  }
});

// ─── Court ladder (Mexicano) ────────────────────────────────────────

/**
 * Columns whose stored value depends on the format. A ladder is always an
 * individual draw (discipline singles, doubles match rows) and its match
 * length lives in format_settings; match_rules only mirrors it (timed rules
 * can't go below 15 min) so generic code paths keep working.
 */
export function formatSpecificColumns(v: TournamentForm): {
  discipline: TournamentDiscipline;
  match_rules: MatchRules;
  format_settings: CourtLadderSettings | null;
  is_rated: boolean;
} {
  if (v.format !== "court_ladder") {
    return {
      discipline: v.discipline,
      match_rules: v.match_rules,
      format_settings: null,
      is_rated: v.is_rated,
    };
  }
  const settings = v.format_settings ?? DEFAULT_COURT_LADDER_SETTINGS;
  return {
    discipline: "singles",
    match_rules: { kind: "timed", minutes: Math.max(15, settings.match_minutes), no_ad: false },
    format_settings: settings,
    is_rated: v.is_rated,
  };
}

/** Ladder settings that can't change once round 1 exists (they shape the draw). */
export const LADDER_LOCKED_SETTINGS = [
  "courts",
  "scoring",
  "seeding_rating",
  "rest_points",
] as const;

/** Generate the next round (round 1 when none exists yet). */
export const GenerateLadderRoundSchema = z.object({
  tournament_id: z.string().uuid(),
});
export type GenerateLadderRoundInput = z.infer<typeof GenerateLadderRoundSchema>;

/** Manual round-1 seed order of a ladder (every active player, best first). */
export const SetLadderSeedOrderSchema = z.object({
  tournament_id: z.string().uuid(),
  order: z.array(z.string().uuid()).min(1).max(128),
});

/** Delete the latest round (its results too) so it can be re-generated. */
export const DeleteLastLadderRoundSchema = z.object({
  tournament_id: z.string().uuid(),
  round: z.coerce.number().int().min(1).max(30),
});
export type DeleteLastLadderRoundInput = z.infer<typeof DeleteLastLadderRoundSchema>;

/**
 * Put `replacement_id` where `player_id` stands in an unscored match of the
 * latest round. If the replacement plays another unscored match of that
 * round the two swap places; otherwise (resting, late entry, substitute)
 * they take the spot and `player_id` sits out.
 */
export const SwapLadderPlayerSchema = z
  .object({
    tournament_id: z.string().uuid(),
    match_id: z.string().uuid(),
    player_id: z.string().uuid(),
    replacement_id: z.string().uuid(),
  })
  .refine((v) => v.player_id !== v.replacement_id, { message: "same_player" });
export type SwapLadderPlayerInput = z.infer<typeof SwapLadderPlayerSchema>;

// ─── Hybrid (group + playoff) tournament management ──────────────────────────

/**
 * Step 1 of the hybrid flow: organiser closes registration and tells us
 * (a) how many groups to split approved players into and (b) which method
 * to use to seed the groups. Manual = round-robin into A, B, … by Elo as a
 * starting point; the organiser then drags individual players between
 * groups before any group match has a score.
 */
export const GenerateGroupsSchema = z.object({
  tournament_id: z.string().uuid(),
  groups_count: z.coerce.number().int().min(2).max(16),
  method: z.enum(SEEDING_METHODS).default("rating"),
  rng_seed: z.coerce.number().int().min(0).max(2_000_000_000).optional().nullable(),
});
export type GenerateGroupsInput = z.infer<typeof GenerateGroupsSchema>;

/**
 * Fully manual group assembly: the organiser places every approved
 * participant (pair = one entry) into a group BEFORE anything is created,
 * then confirms once. `assignments` maps tournament_participants.id →
 * 0-based group index; the SA verifies the mapping covers exactly the set
 * of approved active participants and every group ends up with ≥ 2 entries.
 */
export const GenerateGroupsManualSchema = z.object({
  tournament_id: z.string().uuid(),
  groups_count: z.coerce.number().int().min(2).max(16),
  assignments: z
    .array(
      z.object({
        participant_id: z.string().uuid(),
        group_index: z.coerce.number().int().min(0).max(15),
      }),
    )
    .min(4)
    .max(256),
});
export type GenerateGroupsManualInput = z.infer<typeof GenerateGroupsManualSchema>;

/**
 * Step 2: every group match has a result, organiser picks the playoff size
 * and how many players advance from every group. Total qualifiers
 * (groups_count × advance_per_group + extra_qualifiers) must be
 * ≤ playoff_size; unfilled slots become byes for the top seeds.
 *
 * `extra_qualifiers` = "best runner-up" slots: K best players among those
 * who finished (advance_per_group + 1)-th in their group, compared by the
 * same record metrics as the group standings (wins → set diff → game diff).
 * Enables schemes like "3 groups × top-1 + 1 best second → semifinals".
 */
export const CloseGroupsSchema = z.object({
  tournament_id: z.string().uuid(),
  advance_per_group: z.coerce.number().int().min(1).max(8),
  extra_qualifiers: z.coerce.number().int().min(0).max(16).default(0),
  playoff_size: z.coerce
    .number()
    .int()
    .refine((n) => PLAYOFF_SIZES.includes(n as PlayoffSize), {
      message: "expected one of 2/4/8/16/32",
    }),
});
export type CloseGroupsInput = z.infer<typeof CloseGroupsSchema>;

/**
 * Drag-and-drop reassignment between groups. Only legal while every group
 * match is still pending (no scores entered yet) — the SA enforces this.
 */
export const MoveToGroupSchema = z.object({
  participant_id: z.string().uuid(),
  group_id: z.string().uuid(),
});
export type MoveToGroupInput = z.infer<typeof MoveToGroupSchema>;

/**
 * Toggle the 3rd-place match of a hybrid tournament mid-flight (creation /
 * edit forms are locked once the tournament runs). Enabling with an already
 * seeded playoff creates the match immediately and fills it with the losing
 * semi-finalists when the semis are decided; disabling deletes the (still
 * unplayed) match. A played 3rd-place match blocks disabling — the organizer
 * must reset its score first.
 */
export const ToggleThirdPlaceSchema = z.object({
  tournament_id: z.string().uuid(),
  enabled: z.boolean(),
});
export type ToggleThirdPlaceInput = z.infer<typeof ToggleThirdPlaceSchema>;

/**
 * Manual playoff bracket editing: put a tournament participant (or clear a
 * slot with null) into one side of an UNPLAYED playoff / third-place /
 * single-elimination match. Lets the organizer fix the bracket by hand —
 * replace a player, fill a bye with a lucky loser, swap pairs (two calls).
 */
export const EditPlayoffSlotSchema = z.object({
  match_id: z.string().uuid(),
  side: z.enum(["p1", "p2"]),
  player_id: z.string().uuid().nullable(),
});
export type EditPlayoffSlotInput = z.infer<typeof EditPlayoffSlotSchema>;

// ─── Score entry ─────────────────────────────────────────────────────────────

/**
 * Each set: [p1_games, p2_games]. Optionally a tiebreak `tb` slot stored on
 * the set when applicable. Game counts are deliberately free-form (any
 * non-negative integer): amateur formats vary too much to police them —
 * tiebreaks to 7 or 10 recorded as games, short sets, timed sets. The only
 * server-side requirement is that a winner is determinable (see
 * `validateScoreLoose` in score-validation.ts).
 */
export const ScoreSetSchema = z.object({
  p1: z.coerce.number().int().min(0).max(99),
  p2: z.coerce.number().int().min(0).max(99),
  tb_p1: z.coerce.number().int().min(0).max(99).optional().nullable(),
  tb_p2: z.coerce.number().int().min(0).max(99).optional().nullable(),
});

export type ScoreSet = z.infer<typeof ScoreSetSchema>;

export const MatchOutcomeInputs = [
  "completed",
  "walkover_p1",
  "walkover_p2",
  "retired_p1",
  "retired_p2",
  "dsq_p1",
  "dsq_p2",
] as const;
export type MatchOutcomeInput = (typeof MatchOutcomeInputs)[number];

export const ScoreFormSchema = z.object({
  match_id: z.string().uuid(),
  outcome: z.enum(MatchOutcomeInputs).default("completed"),
  sets: z.array(ScoreSetSchema).min(0).max(5),
});

export type ScoreForm = z.infer<typeof ScoreFormSchema>;

/**
 * Reset a recorded result back to "pending": the score is wiped, applied Elo
 * deltas are rolled back and the winner is removed from the next playoff
 * round (only possible while that next match is unplayed).
 */
export const ResetScoreSchema = z.object({
  match_id: z.string().uuid(),
});
export type ResetScoreInput = z.infer<typeof ResetScoreSchema>;

// ─── Participant management ──────────────────────────────────────────────────

export const AddParticipantSchema = z.object({
  tournament_id: z.string().uuid(),
  player_id: z.string().uuid(),
  // Required (validated in the action) when the tournament is doubles;
  // must stay null for singles.
  partner_id: z.string().uuid().optional().nullable(),
  seed: z.coerce.number().int().min(1).max(256).optional().nullable(),
});

/**
 * Late add during the group stage of a running hybrid tournament: the
 * organizer picks the player (or pair) AND the target group in one step.
 * Round-robin matches against every current group member are appended by
 * the server action.
 */
export const AddParticipantToGroupSchema = z.object({
  tournament_id: z.string().uuid(),
  player_id: z.string().uuid(),
  // Required (validated in the action) when the tournament is doubles.
  partner_id: z.string().uuid().optional().nullable(),
  group_id: z.string().uuid(),
});
export type AddParticipantToGroupInput = z.infer<typeof AddParticipantToGroupSchema>;

/**
 * Withdraw a participant from a running tournament. During the group stage
 * their unplayed group matches are deleted; once the playoff (or a plain
 * bracket) is running, matches stay put and the row is only flagged
 * withdrawn — the organizer resolves affected matches via walkover.
 */
export const WithdrawParticipantSchema = z.object({
  tournament_id: z.string().uuid(),
  participant_id: z.string().uuid(),
});
export type WithdrawParticipantInput = z.infer<typeof WithdrawParticipantSchema>;

// ─── Tournament admins (co-organizers) ───────────────────────────────────────

/** Add/remove a co-organizer. Only the tournament owner may call these. */
export const TournamentAdminSchema = z.object({
  tournament_id: z.string().uuid(),
  player_id: z.string().uuid(),
});
export type TournamentAdminInput = z.infer<typeof TournamentAdminSchema>;
