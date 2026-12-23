import { describe, expect, it } from "vitest";
import {
  buildLadderView,
  ladderPodium,
  ladderSeedOrder,
  type LadderSourceParticipant,
  type LadderSourceRow,
} from "./court-ladder-view";
import { buildLadderRound, ladderMatchesFromRows, ladderRngSeed } from "./court-ladder";
import { DEFAULT_COURT_LADDER_SETTINGS } from "@/lib/validators/court-ladder";
import { formatSpecificColumns, TournamentFormSchema } from "./schema";

const ids = Array.from({ length: 8 }, (_, i) => `p${String(i + 1).padStart(2, "0")}`);
const parts = (n = 8, extra: Partial<LadderSourceParticipant> = {}): LadderSourceParticipant[] =>
  ids.slice(0, n).map((id, i) => ({
    player_id: id,
    seed: i + 1,
    withdrawn: false,
    status: "approved",
    registered_at: `2026-12-20T10:00:0${i}Z`,
    ...extra,
  }));
const settings = { ...DEFAULT_COURT_LADDER_SETTINGS, courts: 2, rounds: 3 };

/** Persist a draw as DB-like rows; `score` = [sa, sb] per court or null. */
function rowsOf(
  round: number,
  draw: { court: number; a: [string, string]; b: [string, string] }[],
  score: (court: number) => [number, number] | null,
): LadderSourceRow[] {
  return draw.map((m) => {
    const s = score(m.court);
    return {
      id: `m${round}-${m.court}`,
      round,
      bracket_slot: m.court,
      p1_id: m.a[0],
      p1_partner_id: m.a[1],
      p2_id: m.b[0],
      p2_partner_id: m.b[1],
      sets: s ? [{ p1: s[0], p2: s[1] }] : [],
      outcome: s ? "completed" : "pending",
      winner_side: s ? (s[0] > s[1] ? "p1" : "p2") : null,
    };
  });
}

describe("ladderSeedOrder", () => {
  it("orders by seed, then registration; ignores non-approved", () => {
    const p: LadderSourceParticipant[] = [
      {
        player_id: "c",
        seed: null,
        withdrawn: false,
        status: "approved",
        registered_at: "2026-01-02",
      },
      {
        player_id: "b",
        seed: 2,
        withdrawn: false,
        status: "approved",
        registered_at: "2026-01-03",
      },
      {
        player_id: "a",
        seed: 1,
        withdrawn: false,
        status: "approved",
        registered_at: "2026-01-04",
      },
      {
        player_id: "d",
        seed: null,
        withdrawn: false,
        status: "approved",
        registered_at: "2026-01-01",
      },
      {
        player_id: "x",
        seed: null,
        withdrawn: false,
        status: "pending",
        registered_at: "2026-01-01",
      },
    ];
    expect(ladderSeedOrder(p)).toEqual(["a", "b", "d", "c"]);
  });
});

describe("buildLadderView", () => {
  it("empty ladder: round 1 is next, standings list every player", () => {
    const v = buildLadderView({ settings, startTime: "15:00", participants: parts(), rows: [] });
    expect(v.rounds).toHaveLength(0);
    expect(v.nextRound).toBe(1);
    expect(v.lastRoundComplete).toBe(true);
    expect(v.finished).toBe(false);
    expect(v.standings.map((s) => s.player_id)).toEqual(ids);
    expect(v.activePlayers).toBe(8);
  });

  it("tracks schedule, completeness and the next round through a full event", () => {
    let rows: LadderSourceRow[] = [];
    for (let round = 1; round <= 3; round++) {
      const v = buildLadderView({ settings, startTime: "15:00", participants: parts(), rows });
      expect(v.nextRound).toBe(round);
      const order = round === 1 ? ids : v.standings.map((s) => s.player_id);
      const built = buildLadderRound({
        round,
        order,
        previous: ladderMatchesFromRows(rows),
        courts: 2,
        rngSeed: ladderRngSeed("t", round),
      });
      if (!built.ok) throw new Error(built.error);
      const pendingRows = rowsOf(round, built.draw.matches, () => null);
      const mid = buildLadderView({
        settings,
        startTime: "15:00",
        participants: parts(),
        rows: [...rows, ...pendingRows],
      });
      expect(mid.lastRoundComplete).toBe(false);
      expect(mid.rounds.at(-1)?.start).toBe(["15:10", "15:27", "15:44"][round - 1]);
      rows = [...rows, ...rowsOf(round, built.draw.matches, (c) => (c === 1 ? [11, 9] : [7, 12]))];
    }
    const done = buildLadderView({ settings, startTime: "15:00", participants: parts(), rows });
    expect(done.finished).toBe(true);
    expect(done.nextRound).toBeNull();
    expect(done.rounds.every((r) => r.complete && r.rest.length === 0)).toBe(true);
    const total = done.standings.reduce((s, r) => s + r.points, 0);
    // 3 rounds × 2 courts × (11+9 or 7+12) points, each scored by two players.
    expect(total).toBe(3 * (20 + 19) * 2);
    expect(ladderPodium(done.standings)?.winner_id).toBe(done.standings[0].player_id);
  });

  it("lists resting players and keeps withdrawn players out of later rests", () => {
    const p = parts(8);
    p.push({
      player_id: "p09",
      seed: 9,
      withdrawn: true,
      status: "approved",
      registered_at: "2026-12-20T10:00:09Z",
    });
    const built = buildLadderRound({
      round: 1,
      order: ids,
      previous: [],
      courts: 2,
      rngSeed: 1,
    });
    if (!built.ok) throw new Error(built.error);
    const v = buildLadderView({
      settings,
      startTime: null,
      participants: p,
      rows: rowsOf(1, built.draw.matches, () => [5, 3]),
    });
    expect(v.rounds[0].rest).toEqual([]);
    expect(v.rounds[0].start).toBeNull();
    expect(v.activePlayers).toBe(8);
  });

  it("no podium before anyone played", () => {
    const v = buildLadderView({ settings, startTime: null, participants: parts(), rows: [] });
    expect(ladderPodium(v.standings)).toBeNull();
  });
});

describe("formatSpecificColumns", () => {
  const base = TournamentFormSchema.parse({
    name: "Mandarin Slam",
    format: "court_ladder",
    discipline: "doubles",
    starts_on: "2026-12-27",
    format_settings: { courts: 4, rounds: 8, match_minutes: 10 },
    is_rated: false,
  });

  it("forces singles entry, mirrors match length into timed rules", () => {
    const c = formatSpecificColumns(base);
    expect(c.discipline).toBe("singles");
    expect(c.match_rules).toEqual({ kind: "timed", minutes: 15, no_ad: false });
    expect(c.format_settings?.rounds).toBe(8);
    expect(c.format_settings?.scoring).toBe("points");
    expect(c.is_rated).toBe(false);
  });

  it("falls back to default settings and drops them for other formats", () => {
    expect(formatSpecificColumns({ ...base, format_settings: null }).format_settings).toEqual(
      DEFAULT_COURT_LADDER_SETTINGS,
    );
    const rr = formatSpecificColumns({ ...base, format: "round_robin" });
    expect(rr.format_settings).toBeNull();
    expect(rr.discipline).toBe("doubles");
    expect(rr.match_rules).toEqual(base.match_rules);
  });
});

describe("buildLadderView — repeat flag", () => {
  it("flags a match whose pair already partnered in an earlier round", () => {
    const r1 = rowsOf(
      1,
      [
        { court: 1, a: ["p01", "p04"], b: ["p02", "p03"] },
        { court: 2, a: ["p05", "p08"], b: ["p06", "p07"] },
      ],
      () => [21, 15],
    );
    const r2 = rowsOf(
      2,
      [
        { court: 1, a: ["p01", "p04"], b: ["p05", "p08"] },
        { court: 2, a: ["p02", "p06"], b: ["p03", "p07"] },
      ],
      () => null,
    );
    const view = buildLadderView({
      settings,
      startTime: null,
      participants: parts(),
      rows: [...r1, ...r2],
    });
    expect(view.rounds[0].matches.map((m) => m.repeat)).toEqual([false, false]);
    expect(view.rounds[1].matches.map((m) => m.repeat)).toEqual([true, false]);
  });
});
