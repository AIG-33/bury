import { z } from "zod";

// `tournaments.format_settings` of a court_ladder (Mexicano)
// tournament. Spec: docs/tournament-formats/mexicano.md.

export const LADDER_SCORING = ["points", "games"] as const;
export type LadderScoring = (typeof LADDER_SCORING)[number];

/**
 * Rating used to order players for round 1 when draw_method = 'rating'.
 * "pt" = PlayTennis doubles Elo, singles Elo without doubles matches; see
 * ladderSeedRating in lib/tournaments/court-ladder-seeding.ts.
 */
export const LADDER_SEEDING_RATINGS = ["pt", "lt_doubles", "doubles", "singles"] as const;
export type LadderSeedingRating = (typeof LADDER_SEEDING_RATINGS)[number];

export const LADDER_REST_POINTS = ["round_average", "none"] as const;
export type LadderRestPoints = (typeof LADDER_REST_POINTS)[number];

const timeOfDay = z.preprocess(
  (v) => (typeof v === "string" && v.trim().length === 0 ? null : v),
  z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "expected HH:MM")
    .nullable(),
);

export const CourtLadderSettingsSchema = z.object({
  courts: z.coerce.number().int().min(1).max(16).default(4),
  rounds: z.coerce.number().int().min(1).max(30).default(8),
  match_minutes: z.coerce.number().int().min(5).max(90).default(15),
  transition_minutes: z.coerce.number().int().min(0).max(30).default(2),
  warmup_minutes: z.coerce.number().int().min(0).max(90).default(10),
  awards_minutes: z.coerce.number().int().min(0).max(90).default(5),
  end_time: timeOfDay.default(null),
  scoring: z.enum(LADDER_SCORING).default("points"),
  seeding_rating: z.enum(LADDER_SEEDING_RATINGS).default("pt"),
  rest_points: z.enum(LADDER_REST_POINTS).default("round_average"),
});

export type CourtLadderSettings = z.infer<typeof CourtLadderSettingsSchema>;

export const DEFAULT_COURT_LADDER_SETTINGS: CourtLadderSettings = {
  courts: 4,
  rounds: 8,
  match_minutes: 15,
  transition_minutes: 2,
  warmup_minutes: 10,
  awards_minutes: 5,
  end_time: "17:30",
  scoring: "points",
  seeding_rating: "pt",
  rest_points: "round_average",
};

/** Lenient read of a stored row: anything malformed falls back to defaults. */
export function courtLadderSettingsFromRow(raw: unknown): CourtLadderSettings {
  const parsed = CourtLadderSettingsSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : DEFAULT_COURT_LADDER_SETTINGS;
}

// ─── Schedule ────────────────────────────────────────────────────────────────

export function minutesOfDay(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

export function hhmmOf(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** How many rounds fit between start and end_time (null when either is unknown). */
export function roundsThatFit(s: CourtLadderSettings, startTime: string | null): number | null {
  if (!startTime || !s.end_time) return null;
  const available =
    minutesOfDay(s.end_time) - minutesOfDay(startTime) - s.warmup_minutes - s.awards_minutes;
  const n = Math.floor(
    (available + s.transition_minutes) / (s.match_minutes + s.transition_minutes),
  );
  return Math.max(0, n);
}

export type LadderSlot = { round: number; start: string; end: string };

/** Start/end of every round (warm-up first, then match + transition blocks). */
export function ladderSchedule(s: CourtLadderSettings, startTime: string | null): LadderSlot[] {
  if (!startTime) return [];
  let t = minutesOfDay(startTime) + s.warmup_minutes;
  const out: LadderSlot[] = [];
  for (let r = 1; r <= s.rounds; r++) {
    out.push({ round: r, start: hhmmOf(t), end: hhmmOf(t + s.match_minutes) });
    t += s.match_minutes + s.transition_minutes;
  }
  return out;
}
