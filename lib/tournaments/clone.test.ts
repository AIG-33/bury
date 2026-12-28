import { describe, expect, it } from "vitest";
import { cloneDraftFromTournament, type CloneSourceTournament } from "./clone";
import { TournamentFormSchema, DEFAULT_MATCH_RULES } from "./schema";
import { DEFAULT_COURT_LADDER_SETTINGS } from "@/lib/validators/court-ladder";

const VENUE_A = "11111111-1111-4111-8111-111111111111";
const VENUE_B = "22222222-2222-4222-8222-222222222222";

const ladderSettings = {
  courts: 6,
  rounds: 9,
  match_minutes: 20,
  transition_minutes: 3,
  warmup_minutes: 15,
  awards_minutes: 10,
  end_time: "21:00",
  scoring: "games",
  seeding_rating: "lt_doubles",
  rest_points: "none",
};

/** A source row as the loader hands it over, plus everything that must NOT leak. */
function mandarinSlam(over: Partial<CloneSourceTournament> = {}) {
  return {
    id: "b71c5599-8a22-4b5a-86a5-10723f3bc646",
    name: "Mandarin Slam 2027",
    format: "court_ladder",
    discipline: "doubles",
    surface: "hard",
    max_participants: 24,
    entry_fee_byn: 60,
    application_mode: "auto",
    draw_method: "manual",
    match_rules: { kind: "timed", minutes: 20, no_ad: false },
    third_place_match: true,
    regulations_text: "Матчи до 20 минут, смена партнёра каждый раунд.",
    format_settings: ladderSettings,
    is_rated: false,
    venue_ids: [VENUE_A, VENUE_B, VENUE_A],
    // Extra columns a careless caller might spread in — must be ignored.
    description: "Новогодний турнир при поддержке Mandarin Bank",
    prizes_description: "Призы от спонсора",
    regulations_file_url: "https://example.com/rules.pdf",
    starts_on: "2027-01-03",
    start_time: "10:00:00",
    ends_on: "2027-01-03",
    registration_deadline: "2027-01-01T23:59:59Z",
    privacy: "public",
    club_id: "33333333-3333-4333-8333-333333333333",
    hide_organizer: true,
    status: "registration",
    owner_id: "44444444-4444-4444-8444-444444444444",
    branding: { logo_url: "https://example.com/logo.png", sponsors: [{ name: "Bank" }] },
    ...over,
  } as CloneSourceTournament;
}

describe("cloneDraftFromTournament", () => {
  it("copies the format and every format setting", () => {
    const { form, source } = cloneDraftFromTournament(mandarinSlam(), { nameSuffix: " (копия)" });
    expect(source).toEqual({
      id: "b71c5599-8a22-4b5a-86a5-10723f3bc646",
      name: "Mandarin Slam 2027",
    });
    expect(form.name).toBe("Mandarin Slam 2027 (копия)");
    expect(form.format).toBe("court_ladder");
    expect(form.format_settings).toEqual(ladderSettings);
    expect(form.match_rules).toEqual({ kind: "timed", minutes: 20, no_ad: false });
    expect(form.is_rated).toBe(false);
    expect(form.surface).toBe("hard");
    expect(form.max_participants).toBe(24);
    expect(form.entry_fee_byn).toBe(60);
    expect(form.application_mode).toBe("auto");
    expect(form.draw_method).toBe("manual");
    expect(form.regulations_text).toBe("Матчи до 20 минут, смена партнёра каждый раунд.");
  });

  it("suggests the source venues, deduplicated", () => {
    const { form } = cloneDraftFromTournament(mandarinSlam(), { nameSuffix: "" });
    expect(form.venue_ids).toEqual([VENUE_A, VENUE_B]);
  });

  it("does not copy branding, event copy, dates, club or visibility", () => {
    const { form } = cloneDraftFromTournament(mandarinSlam(), { nameSuffix: "" });
    expect(form).not.toHaveProperty("branding");
    expect(form).not.toHaveProperty("status");
    expect(form).not.toHaveProperty("owner_id");
    expect(form.description).toBeNull();
    expect(form.prizes_description).toBeNull();
    expect(form.regulations_file_url).toBeNull();
    expect(form.starts_on).toBe("");
    expect(form.start_time).toBeNull();
    expect(form.ends_on).toBeNull();
    expect(form.registration_deadline).toBeNull();
    expect(form.club_id).toBeNull();
    expect(form.privacy).toBe("club");
    expect(form.hide_organizer).toBe(false);
  });

  it("produces a form that saves once the user picks a date", () => {
    const { form } = cloneDraftFromTournament(mandarinSlam(), { nameSuffix: "" });
    expect(TournamentFormSchema.safeParse(form).success).toBe(false);
    expect(TournamentFormSchema.safeParse({ ...form, starts_on: "2027-02-07" }).success).toBe(true);
  });

  it("forces a ladder to an individual draw and drops a ladder's 3rd-place flag", () => {
    const { form } = cloneDraftFromTournament(mandarinSlam(), { nameSuffix: "" });
    expect(form.discipline).toBe("singles");
    expect(form.third_place_match).toBe(false);
  });

  it("keeps bracket settings of a doubles group + playoff tournament", () => {
    const { form } = cloneDraftFromTournament(
      mandarinSlam({
        format: "group_playoff",
        discipline: "doubles",
        format_settings: null,
        is_rated: true,
        match_rules: {
          kind: "best_of_3",
          set_target: 5,
          no_ad: true,
          super_tiebreak_decider: true,
          set_tiebreak_at: 5,
        },
      }),
      { nameSuffix: "" },
    );
    expect(form.discipline).toBe("doubles");
    expect(form.third_place_match).toBe(true);
    expect(form.format_settings).toBeNull();
    expect(form.is_rated).toBe(true);
    expect(form.match_rules).toEqual({
      kind: "best_of_3",
      set_target: 5,
      no_ad: true,
      super_tiebreak_decider: true,
      set_tiebreak_at: 5,
    });
  });

  it("falls back to defaults on malformed JSONB", () => {
    const elim = cloneDraftFromTournament(
      mandarinSlam({ format: "single_elimination", match_rules: { kind: "nope" } }),
      { nameSuffix: "" },
    );
    expect(elim.form.match_rules).toEqual(DEFAULT_MATCH_RULES);
    expect(elim.form.format_settings).toBeNull();

    const ladder = cloneDraftFromTournament(mandarinSlam({ format_settings: { courts: 99 } }), {
      nameSuffix: "",
    });
    expect(ladder.form.format_settings).toEqual(DEFAULT_COURT_LADDER_SETTINGS);
  });

  it("keeps a long name within the 120-char limit, suffix included", () => {
    const { form } = cloneDraftFromTournament(mandarinSlam({ name: "Я".repeat(120) }), {
      nameSuffix: " (копия)",
    });
    expect(form.name).toHaveLength(120);
    expect(form.name.endsWith(" (копия)")).toBe(true);
  });
});
