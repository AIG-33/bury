import { describe, expect, it } from "vitest";
import {
  AddGuestSchema,
  LtPlayerSearchSchema,
  guestRpcErrorCode,
  ilikeContains,
  matchHasGuest,
  matchPlayerIds,
  splitGuestName,
} from "./guests";

const TID = "b71c5599-8a22-4b5a-86a5-10723f3bc646";
const EXT = "88f85b77-e6c3-4af2-9f76-5c777f4c53af";

describe("AddGuestSchema", () => {
  it("accepts a name with an LT player", () => {
    const r = AddGuestSchema.parse({
      tournament_id: TID,
      first_name: " Антон ",
      last_name: "Кондус",
      external_player_id: EXT,
    });
    expect(r).toEqual({
      tournament_id: TID,
      first_name: "Антон",
      last_name: "Кондус",
      external_player_id: EXT,
    });
  });

  it("defaults the LT player to null", () => {
    const r = AddGuestSchema.parse({ tournament_id: TID, first_name: "Иван", last_name: "" });
    expect(r.external_player_id).toBeNull();
  });

  it("rejects an empty name", () => {
    expect(
      AddGuestSchema.safeParse({ tournament_id: TID, first_name: "  ", last_name: "" }).success,
    ).toBe(false);
  });

  it("rejects over-long names and bad ids", () => {
    expect(
      AddGuestSchema.safeParse({ tournament_id: TID, first_name: "x".repeat(61), last_name: "" })
        .success,
    ).toBe(false);
    expect(
      AddGuestSchema.safeParse({ tournament_id: "nope", first_name: "A", last_name: "B" }).success,
    ).toBe(false);
  });
});

describe("LtPlayerSearchSchema", () => {
  it("needs at least two characters", () => {
    expect(LtPlayerSearchSchema.safeParse({ tournament_id: TID, query: " к " }).success).toBe(
      false,
    );
    expect(LtPlayerSearchSchema.safeParse({ tournament_id: TID, query: "Ко" }).success).toBe(true);
  });
});

describe("splitGuestName", () => {
  it("splits first token from the rest", () => {
    expect(splitGuestName("Антон Кондус")).toEqual({ first_name: "Антон", last_name: "Кондус" });
    expect(splitGuestName("  Анна  Мария  Петрова ")).toEqual({
      first_name: "Анна",
      last_name: "Мария Петрова",
    });
  });

  it("handles single and empty names", () => {
    expect(splitGuestName("Мадонна")).toEqual({ first_name: "Мадонна", last_name: "" });
    expect(splitGuestName("   ")).toEqual({ first_name: "", last_name: "" });
  });
});

describe("ilikeContains", () => {
  it("wraps and escapes wildcards", () => {
    expect(ilikeContains(" Кон ")).toBe("%Кон%");
    expect(ilikeContains("50%_a\\b")).toBe("%50\\%\\_a\\\\b%");
  });
});

describe("guestRpcErrorCode", () => {
  it("passes through known codes and hides the rest", () => {
    expect(guestRpcErrorCode("guest_lt_has_account")).toBe("guest_lt_has_account");
    expect(guestRpcErrorCode(" tournament_full ")).toBe("tournament_full");
    expect(guestRpcErrorCode('duplicate key value violates unique constraint "x"')).toBe("unknown");
    expect(guestRpcErrorCode(null)).toBe("unknown");
  });
});

describe("matchHasGuest", () => {
  const guests = new Set(["g1"]);
  it("detects a guest on any side, including partners", () => {
    expect(matchHasGuest({ p1_id: "g1", p2_id: "a" }, guests)).toBe(true);
    expect(matchHasGuest({ p1_id: "a", p2_id: "b", p2_partner_id: "g1" }, guests)).toBe(true);
    expect(matchHasGuest({ p1_id: "a", p2_id: "b", p1_partner_id: "c" }, guests)).toBe(false);
  });

  it("is false without guests", () => {
    expect(matchHasGuest({ p1_id: "g1", p2_id: null }, new Set())).toBe(false);
  });

  it("lists the non-null player ids", () => {
    expect(matchPlayerIds({ p1_id: "a", p2_id: null, p1_partner_id: "b" })).toEqual(["a", "b"]);
  });
});
