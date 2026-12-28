import type { FieldErrors } from "react-hook-form";
import { DEFAULT_COURT_LADDER_SETTINGS } from "@/lib/validators/court-ladder";
import type {
  ApplicationMode,
  MatchRuleKind,
  SeedingMethod,
  Surface,
  TournamentDiscipline,
  TournamentForm,
} from "./schema";

// =============================================================================
// The create/edit form shows name, date, format and visibility; the rest sits
// under «Дополнительно». The section's summary has to say what the organizer
// gets without opening it, so nothing copied or preset stays unnoticed.
// =============================================================================

/** Fields that are always on screen. Every other field is in the section. */
export const MAIN_FORM_FIELDS = ["name", "starts_on", "format", "privacy"] as const;

/** One line of the summary; the caller turns it into text. */
export type SummaryPart =
  | { kind: "discipline"; value: TournamentDiscipline }
  | { kind: "ladder"; courts: number; rounds: number; minutes: number }
  | { kind: "rules"; value: MatchRuleKind; superTiebreak: boolean; noAd: boolean }
  | { kind: "draw"; value: SeedingMethod }
  | { kind: "applications"; value: ApplicationMode }
  | { kind: "seats"; value: number | null }
  | { kind: "fee"; value: number | null }
  | { kind: "rated"; value: boolean }
  | { kind: "surface"; value: Surface }
  | { kind: "start_time"; value: string }
  | { kind: "ends_on"; value: string }
  | { kind: "deadline"; value: string }
  | { kind: "club"; id: string }
  | { kind: "venues"; ids: string[] }
  | {
      kind:
        | "third_place"
        | "hidden_organizer"
        | "description"
        | "prizes"
        | "regulations_text"
        | "regulations_file";
    };

// Inputs hold raw strings until the form is parsed.
function numberOrNull(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

const filled = (value: string | null | undefined): value is string => Boolean(value?.trim());

export function advancedSummary(form: TournamentForm): SummaryPart[] {
  const parts: SummaryPart[] = [];
  const ladder = form.format === "court_ladder";

  if (ladder) {
    const s = { ...DEFAULT_COURT_LADDER_SETTINGS, ...(form.format_settings ?? {}) };
    parts.push({
      kind: "ladder",
      courts: Number(s.courts),
      rounds: Number(s.rounds),
      minutes: Number(s.match_minutes),
    });
  } else {
    const rules = form.match_rules;
    parts.push({ kind: "discipline", value: form.discipline });
    parts.push({
      kind: "rules",
      value: rules.kind,
      superTiebreak: rules.kind === "best_of_3" && Boolean(rules.super_tiebreak_decider),
      noAd: Boolean(rules.no_ad),
    });
  }
  parts.push({ kind: "draw", value: form.draw_method });
  parts.push({ kind: "applications", value: form.application_mode });
  parts.push({ kind: "seats", value: numberOrNull(form.max_participants) });
  parts.push({ kind: "fee", value: numberOrNull(form.entry_fee_byn) || null });
  // Worth saying only when it differs from what the format does by default.
  if (form.is_rated === ladder) parts.push({ kind: "rated", value: form.is_rated });

  if (form.surface) parts.push({ kind: "surface", value: form.surface });
  if (filled(form.start_time)) parts.push({ kind: "start_time", value: form.start_time });
  if (filled(form.ends_on)) parts.push({ kind: "ends_on", value: form.ends_on });
  if (filled(form.registration_deadline)) {
    parts.push({ kind: "deadline", value: form.registration_deadline });
  }
  if (form.club_id) parts.push({ kind: "club", id: form.club_id });
  if (form.venue_ids.length > 0) parts.push({ kind: "venues", ids: form.venue_ids });
  if (form.format === "group_playoff" && form.third_place_match) {
    parts.push({ kind: "third_place" });
  }
  if (form.hide_organizer) parts.push({ kind: "hidden_organizer" });
  if (filled(form.description)) parts.push({ kind: "description" });
  if (filled(form.prizes_description)) parts.push({ kind: "prizes" });
  if (filled(form.regulations_text)) parts.push({ kind: "regulations_text" });
  if (filled(form.regulations_file_url)) parts.push({ kind: "regulations_file" });
  return parts;
}

/** Names of invalid fields inside the collapsed section. */
export function hiddenErrorFields(
  errors: FieldErrors<TournamentForm>,
): Array<keyof TournamentForm> {
  const main: readonly string[] = MAIN_FORM_FIELDS;
  return (Object.keys(errors) as Array<keyof TournamentForm>).filter(
    (name) => (name as string) !== "root" && !main.includes(name),
  );
}
