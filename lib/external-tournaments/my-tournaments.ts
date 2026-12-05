import { z } from "zod";
import type { LtCardMatch } from "@/lib/external-tournaments/player-card";

// «Мои турниры» across both sources: Liga Tennisa tournaments a linked player
// has matches in (as if the league were one of our clubs) and the shared
// order of the «Мои» lists.

export const LtTournamentStatus = z.enum(["registration", "in_progress", "finished"]);
export type LtTournamentStatus = z.infer<typeof LtTournamentStatus>;

export const LtTournamentBrief = z.object({
  external_id: z.string(),
  name: z.string(),
  starts_on: z.string(),
  ends_on: z.string().nullable(),
  city: z.string().nullable(),
  status: LtTournamentStatus.catch("registration"),
});
export type LtTournamentBrief = z.infer<typeof LtTournamentBrief>;

export type MyLtTournament = {
  externalId: string;
  name: string;
  startsOn: string;
  endsOn: string | null;
  city: string | null;
  status: LtTournamentStatus;
  /** Played-out matches (W/O excluded), same rule as ltRecord(). */
  wins: number;
  losses: number;
  /** Drawn matches not played yet. */
  upcoming: number;
};

/** One row per league tournament the player appears in, with their record there. */
export function ltTournamentsFromMatches(
  matches: readonly LtCardMatch[],
  tournaments: readonly LtTournamentBrief[],
): MyLtTournament[] {
  const byId = new Map(tournaments.map((t) => [t.external_id, t] as const));
  const out = new Map<string, MyLtTournament>();
  for (const m of matches) {
    const id = m.tournament?.externalId;
    const t = id ? byId.get(id) : undefined;
    if (!id || !t) continue;
    let row = out.get(id);
    if (!row) {
      row = {
        externalId: id,
        name: t.name,
        startsOn: t.starts_on,
        endsOn: t.ends_on,
        city: t.city,
        status: t.status,
        wins: 0,
        losses: 0,
        upcoming: 0,
      };
      out.set(id, row);
    }
    if (m.winnerSide == null) {
      if (m.sets.length === 0) row.upcoming += 1;
    } else if (!m.walkover) {
      if (m.winnerSide === m.side) row.wins += 1;
      else row.losses += 1;
    }
  }
  return [...out.values()];
}

/** Card line: the player's record there, or «match scheduled», or nothing. */
export function myLtRecordLabel(
  t: Pick<MyLtTournament, "wins" | "losses" | "upcoming">,
  tr: (key: "my_record" | "my_next_match", values?: { wins: number; losses: number }) => string,
): string | null {
  if (t.wins + t.losses > 0) return tr("my_record", { wins: t.wins, losses: t.losses });
  return t.upcoming > 0 ? tr("my_next_match") : null;
}

export type MyTournamentSortKey = {
  status: string;
  startsOn: string;
  withdrawn?: boolean;
};

const STATUS_RANK: Record<string, number> = {
  registration: 0,
  in_progress: 1,
  finished: 3,
  cancelled: 4,
};

/**
 * «Мои»: active tournaments first (registration, then live), finished and
 * cancelled below, withdrawn last; newest start first within a group.
 */
export function sortMyTournaments<T>(
  rows: readonly T[],
  key: (row: T) => MyTournamentSortKey,
): T[] {
  const rank = (k: MyTournamentSortKey) => (k.withdrawn ? 10 : 0) + (STATUS_RANK[k.status] ?? 9);
  return [...rows].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    return rank(ka) - rank(kb) || kb.startsOn.localeCompare(ka.startsOn);
  });
}
