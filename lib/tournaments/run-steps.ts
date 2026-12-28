import type { TournamentFormat, TournamentStatus } from "./schema";

// =============================================================================
// Running a tournament (docs/TZ.md §5.5a): which step is current, derived from
// the tournament's real state and never stored, and which matches to show in
// «Сейчас на кортах». Pure: no Supabase, no i18n.
// =============================================================================

export const RUN_STEPS = ["settings", "applications", "draw", "score", "results"] as const;
export type RunStep = (typeof RUN_STEPS)[number];

export function parseRunStep(value: unknown): RunStep | null {
  return RUN_STEPS.find((s) => s === value) ?? null;
}

/** What the third step is called: it depends on how the format pairs players. */
export type DrawStepKind = "bracket" | "schedule" | "groups" | "rounds";

export function drawStepKind(format: TournamentFormat): DrawStepKind {
  if (format === "court_ladder") return "rounds";
  if (format === "group_playoff") return "groups";
  if (format === "round_robin") return "schedule";
  return "bracket";
}

/** Fewest entries the format's draw accepts. */
export function minEntries(format: TournamentFormat): number {
  return format === "court_ladder" || format === "group_playoff" ? 4 : 2;
}

export type RunMatch = {
  id: string;
  stage: string | null;
  round: number | null;
  bracket_slot: number | null;
  p1_id: string | null;
  p2_id: string | null;
  p1_partner_id: string | null;
  p2_partner_id: string | null;
  outcome: string;
  scheduled_at: string | null;
};

export type RunState = {
  format: TournamentFormat;
  status: TournamentStatus;
  registrationOpen: boolean;
  /** Approved entries still in the tournament (a pair is one entry). */
  approved: number;
  pending: number;
  matches: readonly RunMatch[];
};

const isPlayoff = (m: Pick<RunMatch, "stage">) =>
  m.stage === "playoff" || m.stage === "third_place";

/** Every group match is played and the playoff has not been drawn yet. */
export function readyForPlayoff(s: Pick<RunState, "format" | "matches">): boolean {
  if (s.format !== "group_playoff" || s.matches.some(isPlayoff)) return false;
  const group = s.matches.filter((m) => m.stage === "group");
  return group.length > 0 && group.every((m) => m.outcome !== "pending");
}

export function currentRunStep(s: RunState): RunStep {
  switch (s.status) {
    case "draft":
      return "settings";
    case "registration":
      if (s.registrationOpen || s.pending > 0 || s.approved < minEntries(s.format)) {
        return "applications";
      }
      return "draw";
    case "in_progress":
      return s.matches.length === 0 || readyForPlayoff(s) ? "draw" : "score";
    default:
      return "results";
  }
}

/**
 * Changes when the tournament itself moves on (registration opened or closed,
 * drawn, playoff drawn, finished). The board then follows the current step;
 * between such changes it stays where the organizer is working.
 */
export function runPhaseKey(s: RunState): string {
  return [
    s.status,
    s.registrationOpen ? "open" : "closed",
    s.matches.length > 0 ? "drawn" : "empty",
    s.matches.some(isPlayoff) ? "playoff" : readyForPlayoff(s) ? "groups-done" : "-",
  ].join(":");
}

const playersOf = (m: RunMatch): string[] =>
  [m.p1_id, m.p2_id, m.p1_partner_id, m.p2_partner_id].filter((x): x is string => x != null);

const stageOrder = (m: RunMatch): number =>
  m.stage === "third_place" ? 1 : m.stage === "playoff" ? 2 : 0;

function byOrder(a: RunMatch, b: RunMatch): number {
  if (a.scheduled_at !== b.scheduled_at) {
    if (a.scheduled_at == null) return 1;
    if (b.scheduled_at == null) return -1;
    return Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at);
  }
  return (
    (a.round ?? 0) - (b.round ?? 0) ||
    stageOrder(a) - stageOrder(b) ||
    (a.bracket_slot ?? 0) - (b.bracket_slot ?? 0) ||
    a.id.localeCompare(b.id)
  );
}

export type CourtBoard = {
  /** A live score is running, or finished and waiting for the organizer. */
  now: string[];
  next: string[];
  later: string[];
  /** Newest round first, for corrections. */
  played: string[];
  /** Unplayed matches whose players are not known yet. */
  waiting: number;
};

/**
 * Splits a tournament's matches for «Сейчас на кортах». Next come matches in
 * order of time, then round. A match whose player is on court or already in an
 * earlier «next» match steps back: it cannot start yet.
 */
export function courtBoard(
  matches: readonly RunMatch[],
  liveIds: ReadonlySet<string>,
  limit = 6,
): CourtBoard {
  const pending = matches.filter((m) => m.outcome === "pending");
  const playable = pending.filter((m) => m.p1_id && m.p2_id).sort(byOrder);
  const now = playable.filter((m) => liveIds.has(m.id));
  const rest = playable.filter((m) => !liveIds.has(m.id));

  const busy = new Set(now.flatMap(playersOf));
  const next: RunMatch[] = [];
  for (const m of rest) {
    if (next.length >= limit) break;
    const players = playersOf(m);
    if (players.some((p) => busy.has(p))) continue;
    next.push(m);
    for (const p of players) busy.add(p);
  }
  const shown = new Set(next);
  return {
    now: now.map((m) => m.id),
    next: next.map((m) => m.id),
    later: rest.filter((m) => !shown.has(m)).map((m) => m.id),
    played: matches
      .filter((m) => m.outcome !== "pending" && m.p1_id && m.p2_id)
      .sort((a, b) => stageOrder(b) - stageOrder(a) || byOrder(b, a))
      .map((m) => m.id),
    waiting: pending.length - playable.length,
  };
}
