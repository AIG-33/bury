import { describe, expect, it } from "vitest";
import { externalRoundRank, groupExternalMatchesByRound, roundOfSize } from "../rounds";

describe("external rounds", () => {
  it("parses round_of sizes", () => {
    expect(roundOfSize("round_of_32")).toBe(32);
    expect(roundOfSize("final")).toBeNull();
  });

  it("orders final → 3rd place → semis → quarters → early rounds → qualification → meetings", () => {
    const order = [
      "group",
      "round_of_64",
      "qualification",
      "quarterfinal",
      "final",
      "round_of_16",
      "semifinal",
      "third_place",
      "round_of_32",
    ].sort((a, b) => externalRoundRank(a) - externalRoundRank(b));
    expect(order).toEqual([
      "final",
      "third_place",
      "semifinal",
      "quarterfinal",
      "round_of_16",
      "round_of_32",
      "round_of_64",
      "qualification",
      "group",
    ]);
  });

  it("groups matches and sorts by bracket position, then time", () => {
    const groups = groupExternalMatchesByRound([
      { id: "a", round: "semifinal", position: 1, played_at: null },
      { id: "b", round: "final", position: 0, played_at: null },
      { id: "c", round: "semifinal", position: 0, played_at: null },
      { id: "d", round: "group", position: null, played_at: "2026-04-11T13:30:00Z" },
      { id: "e", round: "group", position: null, played_at: "2026-04-11T11:30:00Z" },
    ]);
    expect(groups.map((g) => [g.round, g.matches.map((m) => m.id)])).toEqual([
      ["final", ["b"]],
      ["semifinal", ["c", "a"]],
      ["group", ["e", "d"]],
    ]);
  });
});
