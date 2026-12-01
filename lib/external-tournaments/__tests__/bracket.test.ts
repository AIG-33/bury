import { describe, expect, it } from "vitest";
import {
  buildLtBracket,
  ltBracketChampionIds,
  ltRoundDepth,
  type LtBracket,
  type LtBracketInput,
} from "../bracket";
import fixtures from "./fixtures/liga-tennisa-brackets.json";

// Real tournaments from the production mirror (player ids = LT user ids):
//   1833 FONBET LEGGER            — 32 draw + 9 qualification matches
//   1745 RG FUTURES               — 1/32 with 16 byes + 4 qualifiers
//   1637 AO FUTURES               — 1/32 with one bye, no qualification
//   1848 One Point Slam 2         — 64 qualification matches, 3rd-place match
//   1751 Futures                  — 1/16 with byes + stage-less extra matches
//   1780                          — abandoned after two rounds (no final)
type FixtureMatch = {
  id: string;
  round: string;
  position: number | null;
  s1: string[] | null;
  s2: string[] | null;
  w: 1 | 2 | null;
};
type Fixture = {
  name: string;
  winner_name: string | null;
  players: Record<string, string>;
  matches: FixtureMatch[];
};
const data = fixtures as Record<string, Fixture>;

function inputs(id: string): LtBracketInput[] {
  return data[id]!.matches.map((m) => ({
    id: m.id,
    round: m.round,
    position: m.position,
    side1_player1_id: m.s1?.[0] ?? null,
    side1_player2_id: m.s1?.[1] ?? null,
    side2_player1_id: m.s2?.[0] ?? null,
    side2_player2_id: m.s2?.[1] ?? null,
    winner_side: m.w,
  }));
}

function build(id: string): LtBracket<LtBracketInput> {
  const b = buildLtBracket(inputs(id));
  if (!b) throw new Error(`no bracket for ${id}`);
  return b;
}

const sideOf = (m: LtBracketInput, side: 1 | 2) =>
  (side === 1
    ? [m.side1_player1_id, m.side1_player2_id]
    : [m.side2_player1_id, m.side2_player2_id]
  ).filter((v): v is string => v != null);

/** Every decided match feeds the side of the next-round match its slot points to. */
function expectConsistentTree(b: LtBracket<LtBracketInput>) {
  b.rounds.forEach((col, c) => {
    expect(col.slots).toHaveLength(2 ** (b.rounds.length - 1 - c));
    const next = b.rounds[c + 1];
    if (!next) return;
    col.slots.forEach((m, i) => {
      const parent = next.slots[Math.floor(i / 2)];
      if (!m?.winner_side || !parent) return;
      const parentSide = sideOf(parent, ((i % 2) + 1) as 1 | 2);
      expect(sideOf(m, m.winner_side).some((p) => parentSide.includes(p))).toBe(true);
    });
  });
  if (b.qualification) {
    const first = b.rounds[0]!.slots;
    expect(b.qualification).toHaveLength(first.length * 2);
    b.qualification.forEach((q, i) => {
      if (!q) return;
      const target = first[Math.floor(i / 2)]!;
      expect(sideOf(target, ((i % 2) + 1) as 1 | 2)).toEqual(sideOf(q, q.winner_side!));
    });
  }
}

const placedCount = (b: LtBracket<LtBracketInput>) =>
  b.rounds.reduce((n, r) => n + r.slots.filter(Boolean).length, 0);

const championName = (id: string, b: LtBracket<LtBracketInput>) =>
  ltBracketChampionIds(b)
    ?.map((p) => data[id]!.players[p])
    .join(" / ") ?? null;

describe("ltRoundDepth", () => {
  it("counts rounds back from the final", () => {
    expect(ltRoundDepth("final")).toBe(0);
    expect(ltRoundDepth("semifinal")).toBe(1);
    expect(ltRoundDepth("quarterfinal")).toBe(2);
    expect(ltRoundDepth("round_of_16")).toBe(3);
    expect(ltRoundDepth("round_of_64")).toBe(5);
    expect(ltRoundDepth("qualification")).toBeNull();
    expect(ltRoundDepth("group")).toBeNull();
    expect(ltRoundDepth("round_of_12")).toBeNull();
  });
});

describe("buildLtBracket on real tournaments", () => {
  it.each(["1833", "1745", "1637", "1848", "1751"])(
    "%s: places every knockout match and crowns winner_name",
    (id) => {
      const b = build(id);
      const knockout = data[id]!.matches.filter((m) => ltRoundDepth(m.round) != null);
      expect(placedCount(b)).toBe(knockout.length);
      expectConsistentTree(b);
      expect(b.rounds.at(-1)!.round).toBe("final");
      expect(championName(id, b)).toBe(data[id]!.winner_name);
    },
  );

  it("1833: qualifiers sit in front of the first-round side they entered", () => {
    const b = build("1833");
    expect(b.rounds.map((r) => r.round)).toEqual([
      "round_of_32",
      "round_of_16",
      "quarterfinal",
      "semifinal",
      "final",
    ]);
    expect(b.qualification!.filter(Boolean)).toHaveLength(9);
    expect(b.looseQualification).toHaveLength(0);
    // Мария Шуст won qualification and played side 2 of the second 1/16 match.
    const shust = Object.entries(data["1833"]!.players).find(([, n]) => n === "Мария Шуст")![0];
    expect(sideOf(b.qualification![3]!, 1)).toEqual([shust]);
    expect(b.qualification![0]).toBeNull();
  });

  it("1745: byes leave empty first-round slots under full later rounds", () => {
    const b = build("1745");
    expect(b.rounds[0]!.round).toBe("round_of_64");
    expect(b.rounds[0]!.slots).toHaveLength(32);
    expect(b.rounds[0]!.slots.filter(Boolean)).toHaveLength(16);
    expect(b.rounds[1]!.slots.every(Boolean)).toBe(true);
    expect(b.qualification!.filter(Boolean).length + b.looseQualification.length).toBe(4);
  });

  it("1848: 64 qualification matches fill the qualification column; 3rd place is separate", () => {
    const b = build("1848");
    expect(b.qualification!.filter(Boolean)).toHaveLength(64);
    expect(b.thirdPlace).not.toBeNull();
    expect(b.rounds.flatMap((r) => r.slots).includes(b.thirdPlace)).toBe(false);
  });

  it("1780: abandoned draw keeps empty later rounds and has no champion", () => {
    const b = build("1780");
    expect(b.rounds.map((r) => r.round)).toEqual([
      "round_of_64",
      "round_of_32",
      "round_of_16",
      "quarterfinal",
      "semifinal",
      "final",
    ]);
    expect(placedCount(b)).toBe(27);
    expect(b.rounds.at(-1)!.slots[0]).toBeNull();
    expect(ltBracketChampionIds(b)).toBeNull();
    expectConsistentTree(b);
  });

  it("returns null for team meetings without a knockout round", () => {
    expect(buildLtBracket([{ ...inputs("1833")[0]!, round: "group", position: null }])).toBeNull();
  });
});

describe("buildLtBracket fallbacks", () => {
  const m = (
    id: string,
    round: string,
    position: number | null,
    s1: string,
    s2: string,
    w: 1 | 2 | null,
  ): LtBracketInput => ({
    id,
    round,
    position,
    side1_player1_id: s1,
    side1_player2_id: null,
    side2_player1_id: s2,
    side2_player2_id: null,
    winner_side: w,
  });

  it("links semifinals to final sides even when positions are missing or swapped", () => {
    const b = buildLtBracket([
      m("f", "final", 0, "C", "A", 2),
      m("s1", "semifinal", 0, "A", "B", 1),
      m("s2", "semifinal", null, "C", "D", 1),
    ])!;
    expect(b.rounds[0]!.slots.map((s) => s?.id)).toEqual(["s2", "s1"]);
    expect(ltBracketChampionIds(b)).toEqual(["A"]);
  });

  it("uses upstream positions when the next round is not drawn yet", () => {
    const b = buildLtBracket([
      m("q0", "quarterfinal", 0, "A", "B", null),
      m("q3", "quarterfinal", 3, "G", "H", null),
    ])!;
    expect(b.rounds.map((r) => r.slots.map((s) => s?.id ?? null))).toEqual([
      ["q0", null, null, "q3"],
      [null, null],
      [null],
    ]);
  });
});
