import { describe, expect, it } from "vitest";
import {
  DEFAULT_LIVE_FORMAT,
  LIVE_FORMAT_PRESETS,
  applyLiveAction,
  formatFromMatchRules,
  initialLiveState,
  isLiveMatchComplete,
  isSuperTiebreakSet,
  isTiebreakGame,
  liveDisplaySets,
  liveResultWinner,
  liveScoreText,
  liveWinner,
  mergeOverlay,
  overlayPhase,
  type LiveOverlay,
} from "@/lib/matches/live-score";
import {
  LIVE_HISTORY_LIMIT,
  LiveScoreStateSchema,
  type LiveFormat,
  type LiveScoreAction,
  type LiveScoreState,
} from "@/lib/validators/live-score";

function play(state: LiveScoreState, ...actions: LiveScoreAction[]): LiveScoreState {
  let s = state;
  for (const a of actions) {
    const r = applyLiveAction(s, a);
    if (!r.ok) throw new Error(r.error);
    s = r.state;
  }
  return s;
}

const g1: LiveScoreAction = { type: "game", side: 1 };
const g2: LiveScoreAction = { type: "game", side: 2 };
const times = (n: number, a: LiveScoreAction) => Array.from({ length: n }, () => a);
/** n:n in the current set (alternating games, nobody runs away with it). */
const level = (n: number) => Array.from({ length: n }, () => [g1, g2]).flat();

describe("applyLiveAction — games and sets", () => {
  it("counts games and closes a set at 6:4", () => {
    const s = play(initialLiveState(DEFAULT_LIVE_FORMAT), ...times(4, g2), ...times(6, g1));
    expect(s.sets).toEqual([{ p1: 6, p2: 4 }]);
    expect(s.current).toEqual({ p1: 0, p2: 0 });
  });

  it("needs a two-game lead: 6:5 goes on, 7:5 closes", () => {
    let s = play(initialLiveState(DEFAULT_LIVE_FORMAT), ...times(5, g1), ...times(5, g2), g1);
    expect(s.sets).toEqual([]);
    expect(s.current).toEqual({ p1: 6, p2: 5 });
    s = play(s, g1);
    expect(s.sets).toEqual([{ p1: 7, p2: 5 }]);
  });

  it("at 6:6 the next game decides the set (7:6) and tie-break points can be added", () => {
    let s = play(initialLiveState(DEFAULT_LIVE_FORMAT), ...level(6));
    expect(isTiebreakGame(s)).toBe(true);
    s = play(s, g2);
    expect(s.sets).toEqual([{ p1: 6, p2: 7 }]);
    s = play(s, { type: "tiebreak", set_index: 0, p1: 5, p2: 7 });
    expect(s.sets[0]).toEqual({ p1: 6, p2: 7, tb_p1: 5, tb_p2: 7 });
  });

  it("rejects tie-break points on a set not decided by a tie-break or with the wrong winner", () => {
    const s = play(initialLiveState(DEFAULT_LIVE_FORMAT), ...times(6, g1));
    expect(applyLiveAction(s, { type: "tiebreak", set_index: 0, p1: 7, p2: 5 })).toEqual({
      ok: false,
      error: "invalid_tiebreak",
    });
    const tb = play(initialLiveState(DEFAULT_LIVE_FORMAT), ...level(6), g1);
    expect(applyLiveAction(tb, { type: "tiebreak", set_index: 0, p1: 3, p2: 7 }).ok).toBe(false);
    expect(applyLiveAction(tb, { type: "tiebreak", set_index: 1, p1: 7, p2: 3 }).ok).toBe(false);
  });

  it("without tie-breaks (advantage set) 7:6 goes on", () => {
    const f: LiveFormat = { ...DEFAULT_LIVE_FORMAT, tiebreak: false };
    const s = play(initialLiveState(f), ...level(6), g1);
    expect(s.sets).toEqual([]);
    expect(play(s, g1).sets).toEqual([{ p1: 8, p2: 6 }]);
  });

  it("first-to-N needs no lead", () => {
    const f = formatFromMatchRules({ kind: "first_to_games", target_games: 4, no_ad: false });
    const s = play(initialLiveState(f), ...times(3, g2), ...times(4, g1));
    expect(s.sets).toEqual([{ p1: 4, p2: 3 }]);
    expect(liveWinner(s)).toBe(1);
  });

  it("finishes a best-of-3 at two sets and refuses further games", () => {
    const s = play(initialLiveState(DEFAULT_LIVE_FORMAT), ...times(6, g1), ...times(6, g1));
    expect(isLiveMatchComplete(s)).toBe(true);
    expect(liveWinner(s)).toBe(1);
    expect(applyLiveAction(s, g2)).toEqual({ ok: false, error: "match_complete" });
  });

  it("plays a super tie-break to 10 (lead of 2) as the deciding set", () => {
    let s = play(
      initialLiveState(LIVE_FORMAT_PRESETS.two_sets_stb),
      ...times(6, g1),
      ...times(6, g2),
    );
    expect(isSuperTiebreakSet(s)).toBe(true);
    s = play(s, ...times(9, g1), ...times(9, g2), g1);
    expect(s.current).toEqual({ p1: 10, p2: 9 });
    expect(isLiveMatchComplete(s)).toBe(false);
    s = play(s, g1);
    expect(s.sets[2]).toEqual({ p1: 11, p2: 9 });
    expect(liveWinner(s)).toBe(1);
    expect(isSuperTiebreakSet(s)).toBe(false);
  });

  it("pro-set to 8 with a tie-break at 8:8", () => {
    const s = play(initialLiveState(LIVE_FORMAT_PRESETS.pro_set), ...level(8), g2);
    expect(s.sets).toEqual([{ p1: 8, p2: 9 }]);
    expect(liveWinner(s)).toBe(2);
  });
});

describe("applyLiveAction — undo", () => {
  it("steps back one change at a time, across a set boundary", () => {
    const s = play(initialLiveState(DEFAULT_LIVE_FORMAT), ...times(6, g1));
    const back = play(s, { type: "undo" });
    expect(back.sets).toEqual([]);
    expect(back.current).toEqual({ p1: 5, p2: 0 });
    expect(play(back, { type: "undo" }).current).toEqual({ p1: 4, p2: 0 });
  });

  it("undoes tie-break points", () => {
    const tb = play(initialLiveState(DEFAULT_LIVE_FORMAT), ...level(6), g1, {
      type: "tiebreak",
      set_index: 0,
      p1: 7,
      p2: 4,
    });
    expect(play(tb, { type: "undo" }).sets[0]).toEqual({ p1: 7, p2: 6 });
  });

  it("reports nothing to undo on a fresh board", () => {
    expect(applyLiveAction(initialLiveState(DEFAULT_LIVE_FORMAT), { type: "undo" })).toEqual({
      ok: false,
      error: "nothing_to_undo",
    });
  });

  it("caps the undo stack and keeps the state schema-valid", () => {
    const f: LiveFormat = { ...DEFAULT_LIVE_FORMAT, best_of: 1, set_games: 99, win_by_two: false };
    const s = play(initialLiveState(f), ...times(LIVE_HISTORY_LIMIT + 10, g1).slice(0, 98));
    expect(s.history.length).toBeLessThanOrEqual(LIVE_HISTORY_LIMIT);
    expect(LiveScoreStateSchema.safeParse(s).success).toBe(true);
  });
});

describe("formats from match rules", () => {
  it("maps tournament rules", () => {
    expect(formatFromMatchRules(null)).toEqual(DEFAULT_LIVE_FORMAT);
    expect(
      formatFromMatchRules({
        kind: "best_of_3",
        set_target: 4,
        no_ad: true,
        super_tiebreak_decider: true,
        set_tiebreak_at: 4,
      }),
    ).toEqual({ best_of: 3, set_games: 4, tiebreak: true, super_tiebreak: true, win_by_two: true });
    expect(formatFromMatchRules({ kind: "pro_set", target_games: 8, no_ad: false }).set_games).toBe(8);
    expect(formatFromMatchRules({ kind: "timed", minutes: 45, no_ad: false }).set_games).toBe(99);
  });
});

describe("display + result helpers", () => {
  it("shows finished sets and the set in progress", () => {
    const s = play(initialLiveState(DEFAULT_LIVE_FORMAT), ...times(6, g1), g2, g2, g1);
    expect(liveDisplaySets(s)).toEqual([
      { p1: 6, p2: 0, tb_p1: null, tb_p2: null },
      { p1: 1, p2: 2 },
    ]);
    expect(liveScoreText(s)).toBe("6:0 1:2");
    expect(liveScoreText(initialLiveState(DEFAULT_LIVE_FORMAT))).toBe("0:0");
  });

  it("result winner counts the unfinished set by games; level means none", () => {
    const one = play(initialLiveState(DEFAULT_LIVE_FORMAT), ...times(6, g1), g2, g2);
    expect(liveResultWinner(one)).toBeNull();
    const two = play(one, g2);
    expect(liveResultWinner(play(initialLiveState(DEFAULT_LIVE_FORMAT), ...times(6, g1)))).toBe(1);
    expect(liveResultWinner(two)).toBeNull();
  });
});

describe("overlayPhase", () => {
  const now = new Date("2026-12-07T12:00:00Z");
  const base = { updatedAt: "2026-12-07T11:00:00Z", finishedAt: null };

  it("is live while fresh, hidden when stale or once the result is in", () => {
    expect(overlayPhase({ ...base, status: "live" }, { hasResult: false }, now)).toBe("live");
    expect(overlayPhase({ ...base, status: "live" }, { hasResult: true }, now)).toBeNull();
    expect(
      overlayPhase(
        { status: "live", updatedAt: "2026-12-07T05:30:00Z", finishedAt: null },
        { hasResult: false },
        now,
      ),
    ).toBeNull();
  });

  it("shows a finished score for 48 h, never an abandoned one", () => {
    expect(
      overlayPhase(
        { status: "finished", updatedAt: base.updatedAt, finishedAt: "2026-12-06T13:00:00Z" },
        { hasResult: false },
        now,
      ),
    ).toBe("finished");
    expect(
      overlayPhase(
        { status: "finished", updatedAt: base.updatedAt, finishedAt: "2026-12-05T11:00:00Z" },
        { hasResult: false },
        now,
      ),
    ).toBeNull();
    expect(overlayPhase({ ...base, status: "abandoned" }, { hasResult: false }, now)).toBeNull();
    expect(overlayPhase(null, { hasResult: false }, now)).toBeNull();
  });
});

describe("mergeOverlay", () => {
  const o = (version: number) =>
    ({ subjectId: "x", version, status: "live" }) as unknown as LiveOverlay;
  it("keeps the newer version", () => {
    expect(mergeOverlay(o(5), o(4)).version).toBe(5);
    expect(mergeOverlay(o(5), o(6)).version).toBe(6);
    expect(mergeOverlay(null, o(1)).version).toBe(1);
  });
});
