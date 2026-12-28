import { describe, expect, it } from "vitest";
import { pickScoreTarget, scorePhase, type ScoreCandidate } from "../score-target";
import { candidateFromRow, type OpenMatchRow } from "../score-target-query";

// 15:00 in Minsk.
const NOW = new Date("2026-12-28T12:00:00.000Z");
const at = (h: number) => new Date(NOW.getTime() + h * 3600_000).toISOString();

function cand(id: string, over: Partial<ScoreCandidate> = {}): ScoreCandidate {
  return {
    id,
    source: "playtennis",
    at: at(0),
    scoring: false,
    playingToday: false,
    opponents: ["Иван"],
    partner: null,
    tournamentName: null,
    ...over,
  };
}

const opened = (list: ScoreCandidate[]) => {
  const target = pickScoreTarget(list, NOW);
  return target.kind === "open" ? target.match.id : target.kind;
};

describe("scorePhase", () => {
  it("splits matches around now", () => {
    expect(scorePhase(cand("a", { at: at(-1) }), NOW)).toBe("now");
    expect(scorePhase(cand("a", { at: at(1.5) }), NOW)).toBe("soon");
    expect(scorePhase(cand("a", { at: at(5) }), NOW)).toBe("later");
  });

  it("drops stale starts and other days", () => {
    expect(scorePhase(cand("a", { at: at(-7) }), NOW)).toBeNull();
    expect(scorePhase(cand("a", { at: at(12) }), NOW)).toBeNull();
    expect(scorePhase(cand("a", { at: "nope" }), NOW)).toBeNull();
  });

  it("counts a match starting right after midnight as soon", () => {
    const lateEvening = new Date("2026-12-28T20:30:00.000Z"); // 23:30 Minsk
    expect(scorePhase(cand("a", { at: "2026-12-28T21:30:00.000Z" }), lateEvening)).toBe("soon");
  });

  it("keeps a score in progress whatever its schedule says", () => {
    expect(scorePhase(cand("a", { at: at(-30), scoring: true }), NOW)).toBe("scoring");
  });
});

describe("pickScoreTarget", () => {
  it("offers the generic options without a match today", () => {
    expect(opened([])).toBe("none");
    expect(opened([cand("tomorrow", { at: at(24) })])).toBe("none");
  });

  it("opens the only match being played or due soon", () => {
    expect(opened([cand("now", { at: at(-0.5) })])).toBe("now");
    expect(opened([cand("soon", { at: at(1) }), cand("evening", { at: at(6) })])).toBe("soon");
    expect(opened([cand("lt", { at: at(-1), source: "liga_tennisa" })])).toBe("lt");
  });

  it("opens an untimed match only when its tournament is played today", () => {
    expect(opened([cand("round", { at: null, playingToday: true })])).toBe("round");
    expect(opened([cand("league", { at: null })])).toBe("choose");
  });

  it("asks instead of guessing when only a later match is left today", () => {
    expect(opened([cand("evening", { at: at(6) })])).toBe("choose");
  });

  it("asks between several started or upcoming matches", () => {
    expect(opened([cand("a", { at: at(-1) }), cand("b", { at: at(1) })])).toBe("choose");
  });

  it("returns to the score being kept when the next match has not started", () => {
    const list = [cand("next", { at: at(1) }), cand("mine", { at: at(-2), scoring: true })];
    expect(opened(list)).toBe("mine");
    expect(opened([...list, cand("other", { at: at(-1) })])).toBe("choose");
  });

  it("lists the most relevant matches first and caps the list", () => {
    const target = pickScoreTarget(
      [
        cand("undated", { at: null }),
        cand("later", { at: at(5) }),
        cand("soon", { at: at(1) }),
        cand("now", { at: at(-1) }),
        cand("live", { at: at(-2), scoring: true }),
      ],
      NOW,
    );
    expect(target.kind === "choose" && target.matches.map((m) => m.id)).toEqual([
      "live",
      "now",
      "soon",
      "later",
    ]);
  });
});

describe("candidateFromRow", () => {
  const row = (over: Partial<OpenMatchRow> = {}): OpenMatchRow => ({
    id: "m1",
    p1_id: "me",
    p1_partner_id: null,
    p2_id: "opp",
    p2_partner_id: null,
    sets: null,
    scheduled_at: null,
    played_at: null,
    created_at: at(-24),
    tournaments: { name: "Cup", status: "in_progress", starts_on: "2026-12-28", ends_on: null },
    ...over,
  });
  const names: Record<string, string> = { me: "Я", opp: "Иван", pal: "Анна", opp2: "Олег" };
  const make = (r: OpenMatchRow, scoring = false) =>
    candidateFromRow(r, "me", NOW, { scoring, nameOf: (id) => names[id] ?? null });

  it("marks an untimed match of today's one-day tournament as playing", () => {
    expect(make(row())).toMatchObject({ playingToday: true, at: null, opponents: ["Иван"] });
  });

  it("does not assume an untimed match of a longer tournament is on now", () => {
    const t = { name: "Cup", status: "in_progress", starts_on: "2026-12-20", ends_on: null };
    expect(make(row({ tournaments: t }))?.playingToday).toBe(false);
    const long = { ...t, starts_on: "2026-12-28", ends_on: "2026-12-30" };
    expect(make(row({ tournaments: long }))?.playingToday).toBe(false);
  });

  it("reads doubles from the second side", () => {
    const r = row({ p1_id: "opp", p1_partner_id: "opp2", p2_id: "pal", p2_partner_id: "me" });
    expect(make(r)).toMatchObject({ opponents: ["Иван", "Олег"], partner: "Анна" });
  });

  it("skips matches that can't be played", () => {
    expect(make(row({ p2_id: null }))).toBeNull();
    expect(make(row({ sets: [{}] }))).toBeNull();
    const t = { name: "Cup", status: "finished", starts_on: "2026-12-28", ends_on: null };
    expect(make(row({ tournaments: t }))).toBeNull();
    expect(make(row({ p1_id: "x" }))).toBeNull();
  });

  it("drops an old friendly without a date unless it is being scored", () => {
    const old = row({ tournaments: null, created_at: at(-24 * 30) });
    expect(make(old)).toBeNull();
    expect(make(old, true)).not.toBeNull();
    expect(make(row({ tournaments: null }))).toMatchObject({ playingToday: false });
  });
});
