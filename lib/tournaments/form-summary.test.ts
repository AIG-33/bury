import { describe, expect, it } from "vitest";
import { cloneDraftFromTournament } from "./clone";
import { advancedSummary, hiddenErrorFields } from "./form-summary";
import { TournamentFormSchema, type TournamentForm } from "./schema";

const form = (over: Partial<TournamentForm> = {}): TournamentForm => ({
  ...TournamentFormSchema.parse({ name: "Кубок", starts_on: "2027-01-10" }),
  ...over,
});
const kinds = (f: TournamentForm) => advancedSummary(f).map((p) => p.kind);

describe("advancedSummary", () => {
  it("names the defaults of a new tournament", () => {
    expect(advancedSummary(form())).toEqual([
      { kind: "discipline", value: "singles" },
      { kind: "rules", value: "best_of_3", superTiebreak: false, noAd: false },
      { kind: "draw", value: "rating" },
      { kind: "applications", value: "manual" },
      { kind: "seats", value: null },
      { kind: "fee", value: null },
    ]);
  });

  it("reads raw input strings and treats a zero fee as free", () => {
    const raw = form({
      max_participants: "16" as unknown as number,
      entry_fee_byn: "0" as unknown as number,
    });
    expect(advancedSummary(raw)).toContainEqual({ kind: "seats", value: 16 });
    expect(advancedSummary(raw)).toContainEqual({ kind: "fee", value: null });
  });

  it("describes a Mexicano by courts and rounds instead of match rules", () => {
    const parts = advancedSummary(form({ format: "court_ladder", is_rated: false }));
    expect(parts[0]).toEqual({ kind: "ladder", courts: 4, rounds: 8, minutes: 15 });
    expect(parts.some((p) => p.kind === "rules" || p.kind === "discipline")).toBe(false);
    expect(parts.some((p) => p.kind === "rated")).toBe(false);
    expect(kinds(form({ format: "court_ladder", is_rated: true }))).toContain("rated");
  });

  it("mentions the 3rd-place match only where the format has one", () => {
    expect(kinds(form({ third_place_match: true }))).not.toContain("third_place");
    expect(kinds(form({ format: "group_playoff", third_place_match: true }))).toContain(
      "third_place",
    );
  });

  it("shows everything copied from another tournament", () => {
    const { form: draft } = cloneDraftFromTournament(
      {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Источник",
        format: "group_playoff",
        discipline: "doubles",
        surface: "clay",
        max_participants: 24,
        entry_fee_byn: 50,
        application_mode: "auto",
        draw_method: "random",
        match_rules: { kind: "pro_set", target_games: 8, no_ad: true },
        third_place_match: true,
        regulations_text: "Правила",
        format_settings: null,
        is_rated: false,
        venue_ids: ["22222222-2222-4222-8222-222222222222"],
      },
      { nameSuffix: " (копия)" },
    );
    const parts = advancedSummary(draft);
    expect(parts).toEqual([
      { kind: "discipline", value: "doubles" },
      { kind: "rules", value: "pro_set", superTiebreak: false, noAd: true },
      { kind: "draw", value: "random" },
      { kind: "applications", value: "auto" },
      { kind: "seats", value: 24 },
      { kind: "fee", value: 50 },
      { kind: "rated", value: false },
      { kind: "surface", value: "clay" },
      { kind: "venues", ids: ["22222222-2222-4222-8222-222222222222"] },
      { kind: "third_place" },
      { kind: "regulations_text" },
    ]);
  });
});

describe("hiddenErrorFields", () => {
  it("ignores fields that are always visible", () => {
    const err = { type: "custom", message: "x" };
    expect(hiddenErrorFields({ name: err, starts_on: err })).toEqual([]);
    expect(hiddenErrorFields({ name: err, max_participants: err })).toEqual(["max_participants"]);
  });
});
