import { describe, expect, it } from "vitest";
import {
  courtBoard,
  currentRunStep,
  drawStepKind,
  parseRunStep,
  readyForPlayoff,
  runPhaseKey,
  type RunMatch,
  type RunState,
} from "./run-steps";

const m = (id: string, p1: string | null, p2: string | null, x: Partial<RunMatch> = {}) => ({
  id,
  stage: null,
  round: 1,
  bracket_slot: 0,
  p1_id: p1,
  p2_id: p2,
  p1_partner_id: null,
  p2_partner_id: null,
  outcome: "pending",
  scheduled_at: null,
  ...x,
});

const state = (x: Partial<RunState> = {}): RunState => ({
  format: "single_elimination",
  status: "registration",
  registrationOpen: true,
  approved: 4,
  pending: 0,
  matches: [],
  ...x,
});

describe("currentRunStep", () => {
  it("draft starts at settings", () => {
    expect(currentRunStep(state({ status: "draft" }))).toBe("settings");
  });

  it("registration stays on applications until it is closed, sorted out and full enough", () => {
    expect(currentRunStep(state())).toBe("applications");
    expect(currentRunStep(state({ registrationOpen: false, pending: 1 }))).toBe("applications");
    expect(currentRunStep(state({ registrationOpen: false, approved: 1 }))).toBe("applications");
    expect(currentRunStep(state({ registrationOpen: false }))).toBe("draw");
  });

  it("groups and Mexicano need four entries", () => {
    for (const format of ["group_playoff", "court_ladder"] as const) {
      const s = { format, registrationOpen: false };
      expect(currentRunStep(state({ ...s, approved: 3 }))).toBe("applications");
      expect(currentRunStep(state({ ...s, approved: 4 }))).toBe("draw");
    }
  });

  it("running tournament is on the score, results once finished or cancelled", () => {
    const matches = [m("a", "1", "2")];
    expect(currentRunStep(state({ status: "in_progress", matches }))).toBe("score");
    expect(currentRunStep(state({ status: "in_progress" }))).toBe("draw");
    expect(currentRunStep(state({ status: "finished", matches }))).toBe("results");
    expect(currentRunStep(state({ status: "cancelled" }))).toBe("results");
  });

  it("goes back to the draw when the groups are played and the playoff is not drawn", () => {
    const done = m("g", "1", "2", { stage: "group", outcome: "completed" });
    const base = state({ format: "group_playoff", status: "in_progress" });
    expect(currentRunStep({ ...base, matches: [done] })).toBe("draw");
    expect(currentRunStep({ ...base, matches: [done, m("h", "3", "4", { stage: "group" })] })).toBe(
      "score",
    );
    const withPlayoff = [done, m("f", "1", "3", { stage: "playoff" })];
    expect(currentRunStep({ ...base, matches: withPlayoff })).toBe("score");
    expect(readyForPlayoff({ format: "round_robin", matches: [done] })).toBe(false);
  });

  it("Mexicano stays on the score between rounds", () => {
    const matches = [m("a", "1", "2", { outcome: "completed" })];
    expect(currentRunStep(state({ format: "court_ladder", status: "in_progress", matches }))).toBe(
      "score",
    );
  });
});

describe("runPhaseKey", () => {
  it("ignores approvals and scores, changes when the tournament moves on", () => {
    const key = runPhaseKey(state({ pending: 2 }));
    expect(runPhaseKey(state({ pending: 0, approved: 8 }))).toBe(key);
    expect(runPhaseKey(state({ registrationOpen: false }))).not.toBe(key);

    const running = state({ status: "in_progress", matches: [m("a", "1", "2"), m("b", "3", "4")] });
    const scored = [m("a", "1", "2", { outcome: "completed" }), m("b", "3", "4")];
    expect(runPhaseKey({ ...running, matches: scored })).toBe(runPhaseKey(running));
    expect(runPhaseKey({ ...running, status: "finished" })).not.toBe(runPhaseKey(running));
  });
});

describe("courtBoard", () => {
  it("live matches first, then the next ones by round and slot", () => {
    const b = courtBoard(
      [
        m("r2", "1", "3", { round: 2 }),
        m("b", "3", "4", { bracket_slot: 1 }),
        m("a", "1", "2"),
        m("c", "5", "6", { bracket_slot: 2 }),
      ],
      new Set(["c"]),
    );
    expect(b.now).toEqual(["c"]);
    expect(b.next).toEqual(["a", "b"]);
    expect(b.later).toEqual(["r2"]);
  });

  it("a match whose player is on court waits", () => {
    const b = courtBoard(
      [m("live", "1", "2"), m("busy", "2", "3"), m("free", "4", "5", { round: 2 })],
      new Set(["live"]),
    );
    expect(b.next).toEqual(["free"]);
    expect(b.later).toEqual(["busy"]);
  });

  it("a doubles partner counts as busy", () => {
    const b = courtBoard(
      [
        m("a", "1", "2", { p1_partner_id: "9" }),
        m("b", "3", "4", { p2_partner_id: "9", bracket_slot: 1 }),
      ],
      new Set(),
    );
    expect(b.next).toEqual(["a"]);
    expect(b.later).toEqual(["b"]);
  });

  it("scheduled time wins over the round, the limit moves the rest to later", () => {
    const b = courtBoard(
      [
        m("a", "1", "2"),
        m("timed", "3", "4", { round: 5, scheduled_at: "2026-12-28T10:00:00Z" }),
        m("c", "5", "6", { bracket_slot: 1 }),
      ],
      new Set(),
      2,
    );
    expect(b.next).toEqual(["timed", "a"]);
    expect(b.later).toEqual(["c"]);
  });

  it("counts undecided pairs, keeps byes out of the played list", () => {
    const b = courtBoard(
      [
        m("semi1", "1", "2", { outcome: "completed" }),
        m("bye", "3", null, { outcome: "walkover_p1", bracket_slot: 1 }),
        m("final", "1", null, { round: 2 }),
      ],
      new Set(),
    );
    expect(b).toEqual({ now: [], next: [], later: [], played: ["semi1"], waiting: 1 });
  });

  it("the match for third place comes before the final", () => {
    const b = courtBoard(
      [
        m("final", "1", "2", { round: 2, stage: "playoff" }),
        m("third", "3", "4", { round: 2, stage: "third_place" }),
      ],
      new Set(),
    );
    expect(b.next).toEqual(["third", "final"]);
  });
});

describe("helpers", () => {
  it("parses only known steps and names the draw step", () => {
    expect(parseRunStep("score")).toBe("score");
    expect(parseRunStep("nope")).toBeNull();
    expect(parseRunStep(["score"])).toBeNull();
    expect(drawStepKind("court_ladder")).toBe("rounds");
    expect(drawStepKind("round_robin")).toBe("schedule");
    expect(drawStepKind("group_playoff")).toBe("groups");
    expect(drawStepKind("single_elimination")).toBe("bracket");
  });
});
