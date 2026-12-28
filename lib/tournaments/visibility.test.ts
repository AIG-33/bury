import { describe, expect, it } from "vitest";
import {
  PRIVACY_OPTIONS,
  TournamentFormSchema,
  TournamentSaveSchema,
  visibilityNeedsClub,
} from "./schema";

const CLUB = "11111111-1111-4111-8111-111111111111";
const base = { name: "Кубок", starts_on: "2027-01-10" };

describe("tournament visibility", () => {
  it("defaults to participants only", () => {
    expect(TournamentFormSchema.parse(base).privacy).toBe("club");
  });

  it("requires a club only for «Только члены клуба»", () => {
    for (const privacy of PRIVACY_OPTIONS) {
      expect(visibilityNeedsClub({ privacy, club_id: null })).toBe(privacy === "club_members");
      expect(visibilityNeedsClub({ privacy, club_id: CLUB })).toBe(false);
    }
  });

  it("reports a missing club on the club field", () => {
    const bad = TournamentSaveSchema.safeParse({ ...base, privacy: "club_members" });
    expect(bad.success).toBe(false);
    if (!bad.success) {
      expect(bad.error.issues).toHaveLength(1);
      expect(bad.error.issues[0]).toMatchObject({ path: ["club_id"], message: "club_required" });
    }
    expect(
      TournamentSaveSchema.safeParse({ ...base, privacy: "club_members", club_id: CLUB }).success,
    ).toBe(true);
  });
});
