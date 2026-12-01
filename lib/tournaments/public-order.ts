import type { TournamentStatus } from "./schema";

export type PublicOrderRow = {
  status: TournamentStatus;
  starts_on: string;
  start_time: string | null;
  ends_on: string | null;
};

/** Lower rank = higher in the public list: upcoming → live → finished → cancelled. */
const STATUS_RANK: Record<TournamentStatus, number> = {
  draft: 0,
  registration: 0,
  in_progress: 1,
  finished: 2,
  cancelled: 3,
};

export function publicStatusRank(status: TournamentStatus): number {
  return STATUS_RANK[status];
}

const startKey = (r: PublicOrderRow) => `${r.starts_on}T${r.start_time ?? "00:00"}`;
const endKey = (r: PublicOrderRow) => r.ends_on ?? r.starts_on;

/**
 * Public catalogue order. Upcoming and live tournaments go soonest-first;
 * finished / cancelled ones go most-recent-first so fresh results stay on top.
 * Returns a new array, the input is not mutated.
 */
export function sortPublicTournaments<T extends PublicOrderRow>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    const byRank = publicStatusRank(a.status) - publicStatusRank(b.status);
    if (byRank !== 0) return byRank;
    if (publicStatusRank(a.status) >= STATUS_RANK.finished) {
      return endKey(b).localeCompare(endKey(a)) || startKey(b).localeCompare(startKey(a));
    }
    return startKey(a).localeCompare(startKey(b));
  });
}
