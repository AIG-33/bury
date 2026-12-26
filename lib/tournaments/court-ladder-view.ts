// Read model of a court_ladder tournament: rounds → courts, rests, schedule
// and standings. Pure — shared by the organizer page and the public pages.

import {
  computeLadderStandings,
  isRoundComplete,
  ladderMatchesFromRows,
  restsByRound,
  type LadderMatch,
  type LadderPair,
  type LadderStandingRow,
} from "./court-ladder";
import { ladderSchedule, type CourtLadderSettings } from "@/lib/validators/court-ladder";

export type LadderSourceRow = {
  id: string;
  round: number | null;
  bracket_slot: number | null;
  p1_id: string | null;
  p1_partner_id: string | null;
  p2_id: string | null;
  p2_partner_id: string | null;
  sets: Array<{ p1: number; p2: number }> | null;
  outcome: string;
  winner_side: "p1" | "p2" | null;
  /** Insert time — tells which rounds existed before a late entry joined. */
  created_at?: string | null;
};

export type LadderSourceParticipant = {
  player_id: string;
  seed: number | null;
  withdrawn: boolean;
  status: string;
  registered_at: string;
};

export type LadderViewMatch = {
  id: string;
  round: number;
  court: number;
  a: LadderPair;
  b: LadderPair;
  sa: number | null;
  sb: number | null;
  outcome: string;
  winner_side: "p1" | "p2" | null;
  /** A pair partnered in an earlier round (the draw only allows it when unavoidable). */
  repeat: boolean;
};

export type LadderViewRound = {
  round: number;
  /** HH:MM from the schedule settings; null when the start time is unknown. */
  start: string | null;
  end: string | null;
  matches: LadderViewMatch[];
  rest: string[];
  complete: boolean;
};

export type LadderView = {
  rounds: LadderViewRound[];
  standings: LadderStandingRow[];
  roundsTotal: number;
  /** Round the organizer can generate next; null when every round exists. */
  nextRound: number | null;
  /** The latest round is fully scored (or no round exists yet). */
  lastRoundComplete: boolean;
  finished: boolean;
  activePlayers: number;
  /** Approved, not withdrawn — who the next round is drawn from. */
  activeIds: string[];
};

/** Approved participants by seed (then registration) — round-1 order for manual draws. */
export function ladderSeedOrder(participants: LadderSourceParticipant[]): string[] {
  return participants
    .filter((p) => p.status === "approved")
    .map((p, i) => ({ p, i }))
    .sort((x, y) => {
      const a = x.p.seed;
      const b = y.p.seed;
      if (a != null && b != null && a !== b) return a - b;
      if (a != null && b == null) return -1;
      if (a == null && b != null) return 1;
      return x.p.registered_at.localeCompare(y.p.registered_at) || x.i - y.i;
    })
    .map((x) => x.p.player_id);
}

/**
 * First round each participant could be drawn into: a player registered after
 * round r was created (late entry) joins at the next round that was created
 * after them. Unknown times count as joined from round 1.
 */
export function ladderJoinedRounds(
  participants: LadderSourceParticipant[],
  rows: LadderSourceRow[],
): Map<string, number> {
  const createdAt = new Map<number, string>();
  for (const r of rows) {
    if (r.round == null || !r.created_at) continue;
    const prev = createdAt.get(r.round);
    if (!prev || r.created_at < prev) createdAt.set(r.round, r.created_at);
  }
  const rounds = [...createdAt.entries()].sort((a, b) => a[0] - b[0]);
  const out = new Map<string, number>();
  for (const p of participants) {
    const joinedAt = Date.parse(p.registered_at);
    if (!Number.isFinite(joinedAt)) continue;
    const first = rounds.find(([, at]) => Date.parse(at) >= joinedAt);
    const round = first ? first[0] : (rounds.at(-1)?.[0] ?? 0) + 1;
    if (round > 1) out.set(p.player_id, round);
  }
  return out;
}

/** Individual podium of a finished ladder: the standings' top three. */
export function ladderPodium(
  standings: LadderStandingRow[],
): { winner_id: string; runner_up_id: string | null; third_id: string | null } | null {
  const [first, second, third] = standings;
  if (!first || first.played === 0) return null;
  return {
    winner_id: first.player_id,
    runner_up_id: second?.player_id ?? null,
    third_id: third?.player_id ?? null,
  };
}

export function buildLadderView(opts: {
  settings: CourtLadderSettings;
  startTime: string | null;
  participants: LadderSourceParticipant[];
  rows: LadderSourceRow[];
}): LadderView {
  const { settings, startTime, participants, rows } = opts;
  const approved = participants.filter((p) => p.status === "approved");
  const playerIds = ladderSeedOrder(approved);
  const seedRank = new Map(playerIds.map((id, i) => [id, i + 1] as const));
  const withdrawn = new Set(approved.filter((p) => p.withdrawn).map((p) => p.player_id));

  const matches: LadderMatch[] = ladderMatchesFromRows(rows);
  const joinedRound = ladderJoinedRounds(approved, rows);
  const pairKey = (x: string, y: string) => (x < y ? `${x}|${y}` : `${y}|${x}`);
  const firstPartnered = new Map<string, number>();
  for (const m of matches) {
    for (const p of [m.a, m.b]) {
      const k = pairKey(p[0], p[1]);
      firstPartnered.set(k, Math.min(firstPartnered.get(k) ?? Infinity, m.round));
    }
  }
  const repeated = (p: LadderPair, round: number) =>
    (firstPartnered.get(pairKey(p[0], p[1])) ?? round) < round;
  const matchById = new Map<string, LadderViewMatch>();
  for (const r of rows) {
    if (r.round == null || r.bracket_slot == null) continue;
    if (!r.p1_id || !r.p1_partner_id || !r.p2_id || !r.p2_partner_id) continue;
    const played = r.outcome !== "pending" && r.sets != null && r.sets.length > 0;
    matchById.set(r.id, {
      id: r.id,
      round: r.round,
      court: r.bracket_slot,
      a: [r.p1_id, r.p1_partner_id],
      b: [r.p2_id, r.p2_partner_id],
      sa: played ? r.sets!.reduce((s, x) => s + x.p1, 0) : null,
      sb: played ? r.sets!.reduce((s, x) => s + x.p2, 0) : null,
      outcome: r.outcome,
      winner_side: r.winner_side,
      repeat:
        repeated([r.p1_id, r.p1_partner_id], r.round) ||
        repeated([r.p2_id, r.p2_partner_id], r.round),
    });
  }

  const schedule = startTime ? ladderSchedule(settings, startTime) : [];
  const slotOf = new Map(schedule.map((s) => [s.round, s] as const));
  const rests = new Map(
    restsByRound(matches, playerIds, withdrawn, joinedRound).map((r) => [r.round, r.rest] as const),
  );
  const roundNumbers = Array.from(new Set(matches.map((m) => m.round))).sort((a, b) => a - b);
  const rounds: LadderViewRound[] = roundNumbers.map((round) => {
    const rm = [...matchById.values()]
      .filter((m) => m.round === round)
      .sort((x, y) => x.court - y.court);
    return {
      round,
      start: slotOf.get(round)?.start ?? null,
      end: slotOf.get(round)?.end ?? null,
      matches: rm,
      rest: rests.get(round) ?? [],
      complete: isRoundComplete(matches.filter((m) => m.round === round)),
    };
  });

  const standings = computeLadderStandings({
    playerIds,
    seedRank,
    matches,
    restPoints: settings.rest_points,
    withdrawn,
    joinedRound,
  });

  const last = rounds.at(-1);
  const lastRoundComplete = !last || last.complete;
  const generated = last?.round ?? 0;
  return {
    rounds,
    standings,
    roundsTotal: settings.rounds,
    nextRound: generated < settings.rounds ? generated + 1 : null,
    lastRoundComplete,
    finished: generated >= settings.rounds && lastRoundComplete,
    activePlayers: approved.filter((p) => !p.withdrawn).length,
    activeIds: playerIds.filter((id) => !withdrawn.has(id)),
  };
}
