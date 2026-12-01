import { describe, expect, it } from "vitest";
import { fillPendingSlots, type BoardColumn, type BoardMatch } from "../board";

const entrant = (name: string) => ({ name, href: null, external: false, badgeHref: null });

function match(id: string, a: string, b: string, winner: 1 | 2 | null): BoardMatch {
  return {
    id,
    sides: [
      { entrants: [entrant(a)], placeholder: null, winner: winner === 1 },
      { entrants: [entrant(b)], placeholder: null, winner: winner === 2 },
    ],
    sets: [],
    decided: winner != null,
    walkover: false,
    retired: false,
    note: null,
    pending: false,
  };
}

const col = (key: string, slots: Array<BoardMatch | null>, kind: BoardColumn["kind"] = "main") => ({
  key,
  title: key,
  short: key,
  kind,
  slots,
});

describe("fillPendingSlots", () => {
  it("creates pending cards fed by the previous round's winners", () => {
    const [, semis, final] = fillPendingSlots([
      col("qf", [
        match("q1", "A", "B", 1),
        match("q2", "C", "D", 2),
        match("q3", "E", "F", null),
        null,
      ]),
      col("sf", [null, null]),
      col("f", [null]),
    ]);
    expect(semis!.slots[0]).toMatchObject({ pending: true, decided: false });
    expect(semis!.slots[0]!.sides.map((s) => s.entrants.map((e) => e.name))).toEqual([
      ["A"],
      ["D"],
    ]);
    expect(semis!.slots[1]!.sides.map((s) => s.placeholder)).toEqual(["tbd", "tbd"]);
    expect(final!.slots[0]!.pending).toBe(true);
  });

  it("keeps byes in the first round and the qualification column untouched", () => {
    const out = fillPendingSlots([
      col("q", [null, match("x", "Q1", "Q2", 1), null, null], "qualification"),
      col("r1", [null, match("m", "A", "Q1", 1)]),
      col("f", [null]),
    ]);
    expect(out[0]!.slots[0]).toBeNull();
    expect(out[1]!.slots[0]).toBeNull();
    expect(out[2]!.slots[0]!.sides[1]!.entrants[0]!.name).toBe("A");
  });
});
