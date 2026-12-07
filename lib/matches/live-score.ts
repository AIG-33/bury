// =============================================================================
// Live score engine: sets and games only (no 15-30-40). Pure — the scoring
// screen applies an action optimistically with the same function the server
// action runs before its compare-and-swap write (live_score_commit), so both
// always agree. Formats come from the tournament's match_rules or the
// player's pick for a friendly / Liga Tennisa match.
//
// Set rules: a side takes the set at `set_games` with a two-game lead; with
// `tiebreak` the game at set_games:set_games decides it (7:6) and its
// tie-break points may be added afterwards. A super tie-break replaces the
// deciding set: the «games» there are points, first to 10 with a lead of 2,
// stored as a set 10:8 (the project records tie-break sets as games).
// =============================================================================

import type { MatchRules } from "@/lib/tournaments/schema";
import type { DisplaySet } from "@/lib/tournaments/score-format";
import {
  LIVE_HISTORY_LIMIT,
  type LiveFormat,
  type LiveOverlay,
  type LiveScoreAction,
  type LiveScoreRow,
  type LiveScoreState,
  type LiveSet,
  type LiveSide,
} from "@/lib/validators/live-score";

export const SUPER_TIEBREAK_POINTS = 10;
/** A live score untouched this long is treated as abandoned (display only). */
export const LIVE_STALE_MS = 6 * 3600_000;
/** A finished live score stays on the cards this long while the result is pending. */
export const LIVE_FINISHED_TTL_MS = 48 * 3600_000;

export const DEFAULT_LIVE_FORMAT: LiveFormat = {
  best_of: 3,
  set_games: 6,
  tiebreak: true,
  super_tiebreak: false,
  win_by_two: true,
};

/** Presets offered when the match has no rules of its own (friendlies, Liga Tennisa). */
export const LIVE_FORMAT_PRESETS = {
  three_sets: DEFAULT_LIVE_FORMAT,
  two_sets_stb: { ...DEFAULT_LIVE_FORMAT, super_tiebreak: true },
  one_set: { ...DEFAULT_LIVE_FORMAT, best_of: 1 },
  pro_set: { ...DEFAULT_LIVE_FORMAT, best_of: 1, set_games: 8 },
} as const satisfies Record<string, LiveFormat>;
export type LiveFormatPreset = keyof typeof LIVE_FORMAT_PRESETS;

export function formatFromMatchRules(rules: MatchRules | null | undefined): LiveFormat {
  if (!rules) return DEFAULT_LIVE_FORMAT;
  switch (rules.kind) {
    case "best_of_3":
      return {
        best_of: 3,
        set_games: rules.set_target,
        tiebreak: true,
        super_tiebreak: rules.super_tiebreak_decider,
        win_by_two: true,
      };
    case "best_of_5":
      return { ...DEFAULT_LIVE_FORMAT, best_of: 5, set_games: rules.set_target };
    case "single_set":
      return { ...DEFAULT_LIVE_FORMAT, best_of: 1, set_games: rules.set_target };
    case "pro_set":
      return { ...DEFAULT_LIVE_FORMAT, best_of: 1, set_games: rules.target_games };
    case "first_to_games":
      return {
        best_of: 1,
        set_games: rules.target_games,
        tiebreak: false,
        super_tiebreak: false,
        win_by_two: false,
      };
    case "timed":
      return {
        best_of: 1,
        set_games: 99,
        tiebreak: false,
        super_tiebreak: false,
        win_by_two: false,
      };
  }
}

export function initialLiveState(format: LiveFormat): LiveScoreState {
  return { format, sets: [], current: { p1: 0, p2: 0 }, history: [] };
}

function setWinnerOf(s: LiveSet): LiveSide | null {
  if (s.p1 > s.p2) return 1;
  if (s.p2 > s.p1) return 2;
  return null;
}

export function liveSetsWon(sets: readonly LiveSet[]): { p1: number; p2: number } {
  let p1 = 0;
  let p2 = 0;
  for (const s of sets) {
    const w = setWinnerOf(s);
    if (w === 1) p1 += 1;
    else if (w === 2) p2 += 1;
  }
  return { p1, p2 };
}

const setsToWin = (f: LiveFormat) => Math.floor(f.best_of / 2) + 1;

export function liveWinner(state: Pick<LiveScoreState, "sets" | "format">): LiveSide | null {
  const won = liveSetsWon(state.sets);
  const need = setsToWin(state.format);
  if (won.p1 >= need) return 1;
  if (won.p2 >= need) return 2;
  return null;
}

export function isLiveMatchComplete(state: Pick<LiveScoreState, "sets" | "format">): boolean {
  return liveWinner(state) != null;
}

/** The set being played is the deciding match tie-break (points to 10). */
export function isSuperTiebreakSet(state: Pick<LiveScoreState, "sets" | "format">): boolean {
  const f = state.format;
  if (!f.super_tiebreak || f.best_of === 1 || isLiveMatchComplete(state)) return false;
  const won = liveSetsWon(state.sets);
  const need = setsToWin(f) - 1;
  return won.p1 === need && won.p2 === need;
}

/** Games are level at set_games:set_games — the next game decides the set (7:6). */
export function isTiebreakGame(
  state: Pick<LiveScoreState, "sets" | "format" | "current">,
): boolean {
  const f = state.format;
  return (
    f.tiebreak &&
    !isSuperTiebreakSet(state) &&
    state.current.p1 === f.set_games &&
    state.current.p2 === f.set_games
  );
}

function setIsOver(a: number, b: number, f: LiveFormat, superTb: boolean): boolean {
  if (superTb) return a >= SUPER_TIEBREAK_POINTS && a - b >= 2;
  if (!f.win_by_two) return a >= f.set_games;
  if (a >= f.set_games && a - b >= 2) return true;
  return f.tiebreak && a === f.set_games + 1 && b === f.set_games;
}

export type LiveActionResult =
  | { ok: true; state: LiveScoreState }
  | { ok: false; error: "match_complete" | "nothing_to_undo" | "invalid_tiebreak" };

function pushHistory(state: LiveScoreState): LiveScoreState["history"] {
  const next = [...state.history, { sets: state.sets, current: state.current }];
  return next.length > LIVE_HISTORY_LIMIT ? next.slice(next.length - LIVE_HISTORY_LIMIT) : next;
}

export function applyLiveAction(state: LiveScoreState, action: LiveScoreAction): LiveActionResult {
  switch (action.type) {
    case "undo": {
      const prev = state.history[state.history.length - 1];
      if (!prev) return { ok: false, error: "nothing_to_undo" };
      return {
        ok: true,
        state: {
          ...state,
          sets: prev.sets,
          current: prev.current,
          history: state.history.slice(0, -1),
        },
      };
    }
    case "game": {
      if (isLiveMatchComplete(state)) return { ok: false, error: "match_complete" };
      const superTb = isSuperTiebreakSet(state);
      const current =
        action.side === 1
          ? { p1: state.current.p1 + 1, p2: state.current.p2 }
          : { p1: state.current.p1, p2: state.current.p2 + 1 };
      if (current.p1 > 99 || current.p2 > 99) return { ok: false, error: "match_complete" };
      const mine = action.side === 1 ? current.p1 : current.p2;
      const theirs = action.side === 1 ? current.p2 : current.p1;
      const history = pushHistory(state);
      if (setIsOver(mine, theirs, state.format, superTb)) {
        return {
          ok: true,
          state: {
            ...state,
            sets: [...state.sets, { ...current }],
            current: { p1: 0, p2: 0 },
            history,
          },
        };
      }
      return { ok: true, state: { ...state, current, history } };
    }
    case "tiebreak": {
      const s = state.sets[action.set_index];
      const f = state.format;
      const decidedByTiebreak =
        !!s && Math.max(s.p1, s.p2) === f.set_games + 1 && Math.min(s.p1, s.p2) === f.set_games;
      const w = s ? setWinnerOf(s) : null;
      const tbWinner = action.p1 > action.p2 ? 1 : action.p2 > action.p1 ? 2 : null;
      if (!s || !decidedByTiebreak || w == null || tbWinner !== w) {
        return { ok: false, error: "invalid_tiebreak" };
      }
      const sets = state.sets.map((x, i) =>
        i === action.set_index ? { ...x, tb_p1: action.p1, tb_p2: action.p2 } : x,
      );
      return { ok: true, state: { ...state, sets, history: pushHistory(state) } };
    }
  }
}

/** Finished sets plus the set in progress (when any game was played in it). */
export function liveDisplaySets(state: Pick<LiveScoreState, "sets" | "current">): DisplaySet[] {
  const out: DisplaySet[] = state.sets.map((s) => ({
    p1: s.p1,
    p2: s.p2,
    tb_p1: s.tb_p1 ?? null,
    tb_p2: s.tb_p2 ?? null,
  }));
  if (state.current.p1 + state.current.p2 > 0)
    out.push({ p1: state.current.p1, p2: state.current.p2 });
  return out;
}

/** Sets for the official result: finished ones + the unfinished set (retirement / time). */
export function liveResultSets(state: Pick<LiveScoreState, "sets" | "current">): LiveSet[] {
  return liveDisplaySets(state).map((s) => ({
    p1: s.p1,
    p2: s.p2,
    tb_p1: s.tb_p1 ?? null,
    tb_p2: s.tb_p2 ?? null,
  }));
}

/**
 * Winner of the result handed over on «Завершить матч»: more sets won,
 * counting the unfinished set by games (same rule as validateScoreLoose).
 * Null when level — such a score cannot be finished.
 */
export function liveResultWinner(state: Pick<LiveScoreState, "sets" | "current">): LiveSide | null {
  const won = liveSetsWon(liveResultSets(state));
  if (won.p1 === won.p2) return null;
  return won.p1 > won.p2 ? 1 : 2;
}

/** Compact text, the given side first (side 1 by default): «6:4 3:2». */
export function liveScoreText(
  state: Pick<LiveScoreState, "sets" | "current">,
  side: LiveSide = 1,
): string {
  const parts = liveDisplaySets(state).map((s) =>
    side === 1 ? `${s.p1}:${s.p2}` : `${s.p2}:${s.p1}`,
  );
  return parts.length > 0 ? parts.join(" ") : "0:0";
}

// -----------------------------------------------------------------------------
// Display overlay (cards, brackets, home)
// -----------------------------------------------------------------------------

export type { LiveOverlay };

export function overlayFromRow(r: LiveScoreRow): LiveOverlay {
  return {
    subjectId: r.subject_id,
    status: r.status,
    version: r.version,
    state: r.state,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    updatedAt: r.updated_at,
  };
}

export type OverlayPhase = "live" | "finished";

/**
 * How a live score shows on a card: «live» while being kept (until 6 h of
 * silence), «finished» while the result waits for confirmation / the
 * organizer / the Liga Tennisa sync (48 h). Nothing once the official result
 * is there, after cancelling, or when stale.
 */
export function overlayPhase(
  o: Pick<LiveOverlay, "status" | "updatedAt" | "finishedAt"> | null | undefined,
  { hasResult }: { hasResult: boolean },
  now: Date,
): OverlayPhase | null {
  if (!o || hasResult) return null;
  const t = now.getTime();
  if (o.status === "live") {
    return t - Date.parse(o.updatedAt) <= LIVE_STALE_MS ? "live" : null;
  }
  if (o.status === "finished") {
    return t - Date.parse(o.finishedAt ?? o.updatedAt) <= LIVE_FINISHED_TTL_MS ? "finished" : null;
  }
  return null;
}

/** Newer version wins (Realtime events may arrive out of order). */
export function mergeOverlay(prev: LiveOverlay | null | undefined, next: LiveOverlay): LiveOverlay {
  return prev && prev.version > next.version ? prev : next;
}
