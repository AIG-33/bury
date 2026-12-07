import { describe, expect, it } from "vitest";
import { isClubRatingIndexable, isPlayerProfileIndexable } from "../indexability";

describe("isPlayerProfileIndexable", () => {
  it("rejects an empty profile", () => {
    expect(
      isPlayerProfileIndexable({
        rated_matches_count: 0,
        rated_matches_count_doubles: 0,
        hasExternalRating: false,
      }),
    ).toBe(false);
  });

  it("treats null counters as zero", () => {
    expect(
      isPlayerProfileIndexable({
        rated_matches_count: null,
        rated_matches_count_doubles: null,
        hasExternalRating: false,
      }),
    ).toBe(false);
  });

  it("accepts singles or doubles matches", () => {
    expect(
      isPlayerProfileIndexable({
        rated_matches_count: 1,
        rated_matches_count_doubles: 0,
        hasExternalRating: false,
      }),
    ).toBe(true);
    expect(
      isPlayerProfileIndexable({
        rated_matches_count: 0,
        rated_matches_count_doubles: 2,
        hasExternalRating: false,
      }),
    ).toBe(true);
  });

  it("accepts a linked external rating without matches", () => {
    expect(
      isPlayerProfileIndexable({
        rated_matches_count: 0,
        rated_matches_count_doubles: 0,
        hasExternalRating: true,
      }),
    ).toBe(true);
  });
});

describe("isClubRatingIndexable", () => {
  it("rejects an enabled ladder with no rated players", () => {
    expect(isClubRatingIndexable({ enabled: true, ratedEntries: 0 })).toBe(false);
  });

  it("rejects a disabled ladder even with ratings", () => {
    expect(isClubRatingIndexable({ enabled: false, ratedEntries: 12 })).toBe(false);
  });

  it("accepts an enabled ladder with rated players", () => {
    expect(isClubRatingIndexable({ enabled: true, ratedEntries: 1 })).toBe(true);
  });
});
