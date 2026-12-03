import type { TournamentStatus } from "./schema";

// =============================================================================
// Public tournament timeline («от сейчас»), shared by our tournaments and the
// Liga Tennisa catalogue on /tournaments and /m/tournaments: oldest → newest
// by start, with the «Сейчас» marker between the past and the rest.
//
//   past      — finished / cancelled, or already over by date
//   current   — in progress, or started on/before today and not over yet:
//               they sit right after the marker, not at their (old) start date
//   upcoming  — starts after today
// =============================================================================

export type PublicOrderRow = {
  status: TournamentStatus;
  starts_on: string;
  start_time: string | null;
  ends_on: string | null;
};

export type TournamentPhase = "past" | "current" | "upcoming";

const PHASE_RANK: Record<TournamentPhase, number> = { past: 0, current: 1, upcoming: 2 };

/** Today's calendar date (`YYYY-MM-DD`) in Minsk. */
export function todayInMinsk(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Minsk" }).format(now);
}

export function tournamentPhase(r: PublicOrderRow, today: string): TournamentPhase {
  if (r.status === "finished" || r.status === "cancelled") return "past";
  if (r.status === "in_progress") return "current";
  const end = r.ends_on ?? r.starts_on;
  if (end < today) return "past";
  return r.starts_on <= today ? "current" : "upcoming";
}

const startKey = (r: PublicOrderRow) => `${r.starts_on}T${r.start_time ?? "00:00"}`;
const endKey = (r: PublicOrderRow) => r.ends_on ?? r.starts_on;

/**
 * Chronological public order: past → current → upcoming, each by start
 * ascending (start_time, then end date break ties). Returns a new array.
 */
export function sortPublicTournaments<T extends PublicOrderRow>(
  rows: readonly T[],
  today: string = todayInMinsk(),
): T[] {
  return [...rows].sort(
    (a, b) =>
      PHASE_RANK[tournamentPhase(a, today)] - PHASE_RANK[tournamentPhase(b, today)] ||
      startKey(a).localeCompare(startKey(b)) ||
      endKey(a).localeCompare(endKey(b)),
  );
}

/** Index of the «Сейчас» marker in a sortPublicTournaments() list: the first non-past row. */
export function tournamentNowIndex(rows: readonly PublicOrderRow[], today: string): number {
  const idx = rows.findIndex((r) => tournamentPhase(r, today) !== "past");
  return idx < 0 ? rows.length : idx;
}

export type TimelineGroup<T> = {
  /** `current` for the «идут сейчас» block, else the `YYYY-MM` of the start. */
  key: string;
  kind: "month" | "current";
  items: T[];
};

/**
 * Consecutive groups for headings: months of the start date for past and
 * upcoming rows, one «current» group for the running ones.
 */
export function groupTournamentTimeline<T extends PublicOrderRow>(
  rows: readonly T[],
  today: string,
): Array<TimelineGroup<T>> {
  const groups: Array<TimelineGroup<T>> = [];
  for (const r of rows) {
    const current = tournamentPhase(r, today) === "current";
    const key = current ? "current" : r.starts_on.slice(0, 7);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(r);
    else groups.push({ key, kind: current ? "current" : "month", items: [r] });
  }
  return groups;
}
