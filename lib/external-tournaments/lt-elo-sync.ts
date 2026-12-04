// =============================================================================
// Liga Tennisa Elo snapshots — IO. Runs as a step of the 3-hourly LT sync
// (sync-run.ts) and from scripts/snapshot-lt-elo.ts for the first full pass.
//
// Per run: every player with a fresh, not yet explained result, then the
// stalest/never-read players, up to `limit`. One small JSON per player
// (`/_next/data/{buildId}/players/{id}.json`, ~2 KB); only the rating numbers
// are parsed (lt-elo.ts), the rest of the payload — PII included — is dropped
// unread. Failures are counted, never thrown: the sync must not fail on them.
// =============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  LT_BASE_URL,
  LtUpstreamError,
  UPSTREAM_TIMEOUT_MS,
  fetchWithTimeout,
} from "@/lib/rating/external/liga-tennisa";
import { fetchLtBuildId } from "@/lib/external-tournaments/liga-tennisa-results";
import {
  LT_DISCIPLINES,
  LT_MAX_RESULT_LAG_DAYS,
  decideLtElo,
  freshResults,
  parseLtPlayerElo,
  pickLtEloRefresh,
  verifiedLastMatch,
  type LtDiscipline,
  type LtPlayerElo,
  type LtResultCandidate,
} from "@/lib/external-tournaments/lt-elo";

type DbError = { message: string } | null;

const PAGE = 1000;
/** A fresh result keeps its player in the queue this long (league may rate it late). */
const PENDING_HOURS = 72;
const LEAGUE_MATCHES_TIMEOUT_MS = 30_000;

export type LtEloSyncStats = {
  queued: number;
  checked: number;
  failed: number;
  baselines: number;
  changed: number;
  attributed: number;
  pending: number;
};

export type LtEloSyncOptions = {
  limit?: number;
  staleHours?: number;
  concurrency?: number;
  /** First observation: verify the last match against /api/matches?id= (slow, spot use). */
  verifyFirst?: boolean;
  /** Only verify players whose last match is this recent. */
  verifyWithinDays?: number;
  pauseMs?: number;
  now?: number;
};

type PlayerRow = {
  id: string;
  external_id: string;
  lt_elo: number | null;
  lt_doubles_elo: number | null;
  lt_elo_at: string | null;
  lt_doubles_elo_at: string | null;
  lt_elo_checked_at: string | null;
};

type MatchRow = {
  id: string;
  external_id: string;
  played_at: string | null;
  result_seen_at: string | null;
  winner_side: number | null;
  score: { walkover?: boolean } | null;
  side1_player1_id: string | null;
  side1_player2_id: string | null;
  side2_player1_id: string | null;
  side2_player2_id: string | null;
};

const MATCH_COLUMNS =
  "id, external_id, played_at, result_seen_at, winner_side, score, side1_player1_id, side1_player2_id, side2_player1_id, side2_player2_id";

const disciplineOf = (m: MatchRow): LtDiscipline =>
  m.side1_player2_id || m.side2_player2_id ? "doubles" : "singles";
const slotsOf = (m: MatchRow) =>
  [m.side1_player1_id, m.side1_player2_id, m.side2_player1_id, m.side2_player2_id].filter(
    (v): v is string => v != null,
  );

async function fetchPlayerElo(externalId: string, buildId: string): Promise<LtPlayerElo | null> {
  const url = `${LT_BASE_URL}/_next/data/${buildId}/players/${encodeURIComponent(externalId)}.json`;
  let resp: Response;
  try {
    resp = await fetchWithTimeout(url, UPSTREAM_TIMEOUT_MS);
  } catch (err) {
    throw new LtUpstreamError("liga_tennisa_unreachable", 0, err);
  }
  if (!resp.ok) throw new LtUpstreamError("liga_tennisa_bad_status", resp.status);
  return parseLtPlayerElo(await resp.json());
}

const LeagueMatch = z.object({
  id: z.union([z.number(), z.string()]).transform(String),
  player3_id: z.number().nullish(),
  player4_id: z.number().nullish(),
  time: z.string().nullish(),
  score: z.string().nullish(),
});

/** The player's matches as the league lists them: ids, time, discipline only. */
async function fetchLeagueMatches(
  externalId: string,
): Promise<Array<{ externalId: string; discipline: LtDiscipline; time: string | null }>> {
  const resp = await fetchWithTimeout(
    `${LT_BASE_URL}/api/matches?id=${encodeURIComponent(externalId)}`,
    LEAGUE_MATCHES_TIMEOUT_MS,
  );
  if (!resp.ok) throw new LtUpstreamError("liga_tennisa_bad_status", resp.status);
  const parsed = z.array(z.unknown()).safeParse(await resp.json());
  if (!parsed.success) return [];
  const out: Array<{ externalId: string; discipline: LtDiscipline; time: string | null }> = [];
  for (const raw of parsed.data) {
    const m = LeagueMatch.safeParse(raw);
    if (!m.success || !m.data.score?.trim()) continue;
    out.push({
      externalId: m.data.id,
      discipline: m.data.player3_id != null || m.data.player4_id != null ? "doubles" : "singles",
      time: m.data.time ?? null,
    });
  }
  return out;
}

async function loadAll<T>(
  query: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: DbError }>,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return out;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function syncLtPlayerElo(
  service: SupabaseClient,
  options: LtEloSyncOptions = {},
): Promise<LtEloSyncStats & { errors: string[] }> {
  const now = options.now ?? Date.now();
  const stats: LtEloSyncStats & { errors: string[] } = {
    queued: 0,
    checked: 0,
    failed: 0,
    baselines: 0,
    changed: 0,
    attributed: 0,
    pending: 0,
    errors: [],
  };

  const players = await loadAll<PlayerRow>(
    (from, to) =>
      service
        .from("external_players")
        .select(
          "id, external_id, lt_elo, lt_doubles_elo, lt_elo_at, lt_doubles_elo_at, lt_elo_checked_at",
        )
        .order("id")
        .range(from, to) as unknown as PromiseLike<{ data: PlayerRow[] | null; error: DbError }>,
  );
  const recentFrom = new Date(now - LT_MAX_RESULT_LAG_DAYS * 86_400_000).toISOString();
  const recent = await loadAll<MatchRow>(
    (from, to) =>
      service
        .from("external_matches")
        .select(MATCH_COLUMNS)
        .gte("result_seen_at", recentFrom)
        .order("id")
        .range(from, to) as unknown as PromiseLike<{ data: MatchRow[] | null; error: DbError }>,
  );

  const candidates = new Map<string, LtResultCandidate[]>();
  for (const m of recent) {
    for (const pid of slotsOf(m)) {
      const list = candidates.get(pid) ?? [];
      list.push({
        matchId: m.id,
        discipline: disciplineOf(m),
        seenAt: m.result_seen_at,
        playedAt: m.played_at,
        walkover: Boolean(m.score?.walkover),
      });
      candidates.set(pid, list);
    }
  }

  const pendingFrom = now - PENDING_HOURS * 3_600_000;
  const isPending = (p: PlayerRow) =>
    LT_DISCIPLINES.some((d) =>
      freshResults(
        candidates.get(p.id) ?? [],
        d,
        d === "singles" ? p.lt_elo_at : p.lt_doubles_elo_at,
      ).some((c) => Date.parse(c.seenAt ?? "") >= pendingFrom),
    );
  const queue = pickLtEloRefresh(
    players.map((p) => ({ id: p.id, checkedAt: p.lt_elo_checked_at, pending: isPending(p) })),
    { limit: options.limit ?? 150, now, staleHours: options.staleHours ?? 20 },
  );
  stats.queued = queue.length;
  stats.pending = players.filter(isPending).length;
  if (queue.length === 0) return stats;

  const byId = new Map(players.map((p) => [p.id, p] as const));
  let buildId = await fetchLtBuildId();
  const read = async (externalId: string) => {
    try {
      return await fetchPlayerElo(externalId, buildId);
    } catch (err) {
      if (!(err instanceof LtUpstreamError) || err.status !== 404) throw err;
      buildId = await fetchLtBuildId();
      return fetchPlayerElo(externalId, buildId);
    }
  };

  const lastMatchFor = async (p: PlayerRow, discipline: LtDiscipline): Promise<string | null> => {
    const { data, error } = (await service
      .from("external_matches")
      .select(MATCH_COLUMNS)
      .or(
        ["side1_player1_id", "side1_player2_id", "side2_player1_id", "side2_player2_id"]
          .map((c) => `${c}.eq.${p.id}`)
          .join(","),
      )
      .not("winner_side", "is", null)
      .order("played_at", { ascending: false, nullsFirst: false })
      .limit(40)) as { data: MatchRow[] | null; error: DbError };
    if (error || !data?.length) return null;
    const ours = data.map((m) => ({
      id: m.id,
      externalId: m.external_id,
      discipline: disciplineOf(m),
      playedAt: m.played_at,
      walkover: Boolean(m.score?.walkover),
    }));
    const last = ours.find((m) => m.discipline === discipline && m.playedAt);
    const within = (options.verifyWithinDays ?? 21) * 86_400_000;
    if (!last?.playedAt || now - Date.parse(last.playedAt) > within) return null;
    const league = await fetchLeagueMatches(p.external_id);
    return verifiedLastMatch({ ours, league, discipline, now });
  };

  const process1 = async (p: PlayerRow) => {
    const reading = await read(p.external_id);
    const at = new Date().toISOString();
    if (!reading) {
      stats.failed += 1;
      await service
        .from("external_players")
        .update({ lt_elo_checked_at: at } as never)
        .eq("id", p.id);
      return;
    }
    const update: Record<string, unknown> = {
      lt_elo_checked_at: at,
      lt_rank: reading.singles.rank,
      lt_doubles_rank: reading.doubles.rank,
    };
    const history: Array<Record<string, unknown>> = [];
    for (const d of LT_DISCIPLINES) {
      const singles = d === "singles";
      const r = reading[d];
      const needsVerify =
        options.verifyFirst && (singles ? p.lt_elo : p.lt_doubles_elo) == null && r.diff;
      const decision = decideLtElo({
        prev: {
          elo: singles ? p.lt_elo : p.lt_doubles_elo,
          since: singles ? p.lt_elo_at : p.lt_doubles_elo_at,
        },
        reading: r,
        discipline: d,
        candidates: candidates.get(p.id) ?? [],
        lastMatchId: needsVerify ? await lastMatchFor(p, d).catch(() => null) : null,
      });
      if (decision.kind === "none" || decision.kind === "unchanged") continue;
      update[singles ? "lt_elo" : "lt_doubles_elo"] = decision.elo;
      update[singles ? "lt_elo_at" : "lt_doubles_elo_at"] = at;
      const matchId =
        decision.kind === "match" || decision.kind === "baseline" ? decision.matchId : null;
      history.push({
        external_player_id: p.id,
        discipline: d,
        elo_after: decision.elo,
        delta: decision.delta,
        external_match_id: matchId,
        observed_at: at,
        source: matchId ? "match" : "snapshot",
      });
      if (decision.kind === "baseline") stats.baselines += 1;
      else stats.changed += 1;
      if (matchId) stats.attributed += 1;
    }
    if (history.length > 0) {
      const { error } = (await service
        .from("external_player_elo_history")
        .insert(history as never)) as { error: DbError };
      if (error) throw new Error(`elo history insert failed: ${error.message}`);
    }
    const { error } = (await service
      .from("external_players")
      .update(update as never)
      .eq("id", p.id)) as { error: DbError };
    if (error) throw new Error(`external_players update failed: ${error.message}`);
    stats.checked += 1;
  };

  const work = [...queue];
  const worker = async () => {
    for (let id = work.shift(); id != null; id = work.shift()) {
      const p = byId.get(id);
      if (!p) continue;
      try {
        await process1(p);
      } catch (err) {
        stats.failed += 1;
        const message = err instanceof Error ? err.message : "unknown_error";
        if (stats.errors.length < 5) stats.errors.push(`elo ${p.external_id}: ${message}`);
      }
      if (options.pauseMs) await sleep(options.pauseMs);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(options.concurrency ?? 3, 3, queue.length) }, worker),
  );
  return stats;
}
