import { z } from "zod";
import {
  MatchRulesSchema,
  DEFAULT_MATCH_RULES,
  TournamentFormSchema,
  type TournamentDiscipline,
  type TournamentFormat,
  type TournamentForm,
} from "./schema";
import { courtLadderSettingsFromRow } from "@/lib/validators/court-ladder";

// =============================================================================
// «Создать турнир на основе этого» — turn someone's tournament into a
// prefilled create-form draft. Only the FORMAT and its settings travel:
//   copied     — format, discipline, surface, match rules, ladder settings,
//                seeding method, 3rd-place match, affects-Elo, max
//                participants, entry fee, application mode, regulations
//                text, venues (a suggestion the user edits);
//   not copied — branding & sponsors (live in `branding`, never read here),
//                description & prizes (event copy, often sponsor-specific),
//                regulations FILE (the other organizer's document), dates
//                and start time, club, privacy & hide-organizer (fresh
//                defaults, as in a plain create), participants, matches,
//                co-admins, status.
// `starts_on` is an empty string: the user must pick a date before saving.
// =============================================================================

/** The source columns the mapping reads. JSONB columns arrive unparsed. */
export type CloneSourceTournament = {
  id: string;
  name: string;
  format: TournamentFormat;
  discipline: TournamentDiscipline;
  surface: TournamentForm["surface"];
  max_participants: number | null;
  entry_fee_byn: number | null;
  application_mode: TournamentForm["application_mode"];
  draw_method: TournamentForm["draw_method"] | null;
  match_rules: unknown;
  third_place_match: boolean;
  regulations_text: string | null;
  format_settings: unknown;
  is_rated: boolean | null;
  venue_ids: string[];
};

export const TournamentCloneFormSchema = TournamentFormSchema.extend({
  description: z.null(),
  starts_on: z.literal(""),
  start_time: z.null(),
  ends_on: z.null(),
  registration_deadline: z.null(),
  privacy: z.literal("club"),
  club_id: z.null(),
  prizes_description: z.null(),
  hide_organizer: z.literal(false),
  regulations_file_url: z.null(),
});

export type TournamentCloneForm = z.infer<typeof TournamentCloneFormSchema>;

export type TournamentCloneDraft = {
  form: TournamentCloneForm;
  source: { id: string; name: string };
};

const NAME_MAX = 120;

export function cloneDraftFromTournament(
  source: CloneSourceTournament,
  opts: { nameSuffix: string },
): TournamentCloneDraft {
  const isLadder = source.format === "court_ladder";
  const rules = MatchRulesSchema.safeParse(source.match_rules);
  const suffix = opts.nameSuffix;
  const name =
    source.name.length + suffix.length > NAME_MAX
      ? `${source.name.slice(0, NAME_MAX - suffix.length).trimEnd()}${suffix}`
      : `${source.name}${suffix}`;

  const form = TournamentCloneFormSchema.parse({
    name,
    description: null,
    format: source.format,
    discipline: isLadder ? "singles" : source.discipline,
    surface: source.surface ?? null,
    starts_on: "",
    start_time: null,
    ends_on: null,
    registration_deadline: null,
    max_participants: source.max_participants,
    entry_fee_byn: source.entry_fee_byn,
    privacy: "club",
    application_mode: source.application_mode,
    club_id: null,
    draw_method: source.draw_method ?? "rating",
    prizes_description: null,
    match_rules: rules.success ? rules.data : DEFAULT_MATCH_RULES,
    venue_ids: Array.from(new Set(source.venue_ids)).slice(0, 20),
    third_place_match: source.format === "group_playoff" && source.third_place_match,
    hide_organizer: false,
    regulations_text: source.regulations_text,
    regulations_file_url: null,
    format_settings: isLadder ? courtLadderSettingsFromRow(source.format_settings) : null,
    is_rated: source.is_rated !== false,
  });

  return { form, source: { id: source.id, name: source.name } };
}
