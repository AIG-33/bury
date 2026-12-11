// =============================================================================
// Liga Tennisa Elo snapshots — IO. Runs as a step of the 3-hourly LT sync
// (sync-run.ts) and from scripts/snapshot-lt-elo.ts for the first full pass.
//
// Per run: every player whose latest result still lacks the league's change
// (both sides of each new score, for up to 72 h), then the stalest/never-read
// players, up to `limit`. One small JSON per player
// (`/_next/data/{buildId}/players/{id}.json`, ~2 KB); only the rating numbers
// (lt-elo.ts) and the avatar URL (lt-avatar.ts) are parsed, the rest of the
// payload — PII included — is dropped unread. Failures are counted, never
// thrown: the sync must not fail on them.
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
  attributeLeagueDiff,
  decideLtElo,
  eloObservedBefore,
  latestResult,
  parseLtPlayerElo,
  pickLtEloRefresh,
  verifiedLastMatch,
  type LtDiscipline,
  type LtLatestResult,
  type LtPlayerElo,
  type LtResultCandidate,
} from "@/lib/external-tournaments/lt-elo";
import { parseLtPlayerAvatar } from "@/lib/external-tournaments/lt-avatar";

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
  /** Players read this run who have a photo on the league. */
  avatars: number;
};

export type LtEloSyncOptions = {
  limit?: number;
  staleHours?: number;
  concurrency?: number;
  /** First observation: verify the last match against /api/matches?id= (slow, spot use). */
  verifyFirst?: boolean;
  /** Only verify players whose last match is this recent. */
  verifyWithinDays?: number;
  /**
   * Backfill: when no observation predates the latest match, confirm it is the
   * league's latest via /api/matches?id= (slow, spot use) and attribute the diff.
   */
  verifyLatest?: boolean;
  /** Read only players whose latest result still lacks the league change. */
  pendingOnly?: boolean;
  /** How long an unexplained latest result keeps its player queued. */
  pendingHours?: number;
  pauseMs?: number;
  now?: number;
};

type HistoryRow = {
  id: string;
  external_player_id: string;
  discipline: LtDiscipline;
  elo_after: number;
  delta: number | null;
  observed_at: string;
  source: "snapshot" | "match";
  external_match_id: string | null;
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
const wonBy = (m: MatchRow, playerId: string): boolean | null => {
  if (m.winner_side !== 1 && m.winner_side !== 2) return null;
  const side = m.side1_player1_id === playerId || m.side1_player2_id === playerId ? 1 : 2;
  return m.winner_side === side;
};

type LtPlayerReading = { elo: LtPlayerElo | null; avatar: string | null | undefined };

async function fetchPlayerElo(externalId: string, buildId: string): Promise<LtPlayerReading> {
  const url = `${LT_BASE_URL}/_next/data/${buildId}/players/${encodeURIComponent(externalId)}.json`;
  let resp: Response;
  try {
    resp = await fetchWithTimeout(url, UPSTREAM_TIMEOUT_MS);
  } catch (err) {
    throw new LtUpstreamError("liga_tennisa_unreachable", 0, err);
  }
  if (!resp.ok) throw new LtUpstreamError("liga_tennisa_bad_status", resp.status);
  const json: unknown = await resp.json();
  return { elo: parseLtPlayerElo(json), avatar: parseLtPlayerAvatar(json) };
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
    avatars: 0,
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
  const verifyFrom = new Date(now - (options.verifyWithinDays ?? 21) * 86_400_000).toISOString();
  const recent = await loadAll<MatchRow>((from, to) => {
    const q = service.from("external_matches").select(MATCH_COLUMNS);
    return (options.verifyLatest
      ? q.or(`result_seen_at.gte.${recentFrom},played_at.gte.${verifyFrom}`)
      : q.gte("result_seen_at", recentFrom)
    )
      .order("id")
      .range(from, to) as unknown as PromiseLike<{ data: MatchRow[] | null; error: DbError }>;
  });

  const candidates = new Map<string, Array<LtResultCandidate & { won: boolean | null }>>();
  for (const m of recent) {
    for (const pid of slotsOf(m)) {
      const list = candidates.get(pid) ?? [];
      list.push({
        matchId: m.id,
        discipline: disciplineOf(m),
        seenAt: m.result_seen_at,
        playedAt: m.played_at,
        walkover: Boolean(m.score?.walkover),
        won: wonBy(m, pid),
      });
      candidates.set(pid, list);
    }
  }
  const latestOf = (playerId: string, d: LtDiscipline): LtLatestResult | null =>
    latestResult(
      (candidates.get(playerId) ?? []).filter(
        (c) => c.discipline === d && !c.walkover && c.won != null,
      ),
    );

  const attributed = new Set<string>();
  const recentIds = recent.map((m) => m.id);
  for (let i = 0; i < recentIds.length; i += 200) {
    const { data, error } = (await service
      .from("external_player_elo_history")
      .select("external_player_id, external_match_id")
      .in("external_match_id", recentIds.slice(i, i + 200))) as {
      data: Array<{ external_player_id: string; external_match_id: string }> | null;
      error: DbError;
    };
    if (error) throw new Error(error.message);
    for (const r of data ?? []) attributed.add(`${r.external_player_id}:${r.external_match_id}`);
  }

  // Queued until the league's change of the latest result is known (or it ages out).
  const pendingFrom = now - (options.pendingHours ?? PENDING_HOURS) * 3_600_000;
  const isPending = (p: PlayerRow) =>
    LT_DISCIPLINES.some((d) => {
      const latest = latestOf(p.id, d);
      if (!latest || attributed.has(`${p.id}:${latest.matchId}`)) return false;
      if (options.verifyLatest) return true;
      return Date.parse(latest.seenAt ?? "") >= pendingFrom;
    });
  const limit = options.limit ?? 150;
  const queue = options.pendingOnly
    ? players
        .filter(isPending)
        .map((p) => p.id)
        .slice(0, limit)
    : pickLtEloRefresh(
        players.map((p) => ({ id: p.id, checkedAt: p.lt_elo_checked_at, pending: isPending(p) })),
        { limit, now, staleHours: options.staleHours ?? 20 },
      );
  stats.queued = queue.length;
  stats.pending = players.filter(isPending).length;
  if (queue.length === 0) return stats;

  const historyOf = new Map<string, HistoryRow[]>();
  for (let i = 0; i < queue.length; i += 200) {
    const ids = queue.slice(i, i + 200);
    const rows = await loadAll<HistoryRow>(
      (from, to) =>
        service
          .from("external_player_elo_history")
          .select(
            "id, external_player_id, discipline, elo_after, delta, observed_at, source, external_match_id",
          )
          .in("external_player_id", ids)
          .order("id")
          .range(from, to) as unknown as PromiseLike<{
          data: HistoryRow[] | null;
          error: DbError;
        }>,
    );
    for (const h of rows) {
      const list = historyOf.get(h.external_player_id) ?? [];
      list.push(h);
      historyOf.set(h.external_player_id, list);
    }
  }
  for (const list of historyOf.values()) {
    list.sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at));
  }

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

  const attributeLatest = async (
    p: PlayerRow,
    d: LtDiscipline,
    r: LtPlayerElo[LtDiscipline],
    latest: LtLatestResult,
  ): Promise<{ matchId: string; delta: number } | null> => {
    const alreadyAttributed = attributed.has(`${p.id}:${latest.matchId}`);
    const hist = (historyOf.get(p.id) ?? []).filter((h) => h.discipline === d);
    const previous = hist.filter((h) => h.source === "match").at(-1);
    const eloBefore = eloObservedBefore(hist, latest.seenAt ?? latest.playedAt);
    const byEvidence = attributeLeagueDiff({
      reading: r,
      latest,
      alreadyAttributed,
      eloBefore,
      previousDelta: previous?.delta ?? null,
    });
    if (
      byEvidence ||
      !options.verifyLatest ||
      alreadyAttributed ||
      eloObservedBefore(hist, latest.playedAt) != null
    ) {
      return byEvidence;
    }
    // Nothing observed before the match was played: the league's own list must confirm it is the latest.
    if (!r.diff || latest.won == null || latest.won !== r.diff > 0) return null;
    const verified = await lastMatchFor(p, d).catch(() => null);
    return verified === latest.matchId ? { matchId: latest.matchId, delta: r.diff } : null;
  };

  const process1 = async (p: PlayerRow) => {
    const page = await read(p.external_id);
    const reading = page.elo;
    const at = new Date().toISOString();
    const avatar = page.avatar === undefined ? {} : { lt_avatar_url: page.avatar };
    if (page.avatar) stats.avatars += 1;
    if (!reading) {
      stats.failed += 1;
      await service
        .from("external_players")
        .update({ lt_elo_checked_at: at, ...avatar } as never)
        .eq("id", p.id);
      return;
    }
    const update: Record<string, unknown> = {
      ...avatar,
      lt_elo_checked_at: at,
      lt_rank: reading.singles.rank,
      lt_doubles_rank: reading.doubles.rank,
      lt_elo_diff: reading.singles.diff,
      lt_doubles_elo_diff: reading.doubles.diff,
    };
    const history: Array<Record<string, unknown>> = [];
    const converted: Array<{
      id: string;
      delta: number;
      external_match_id: string;
      source: string;
    }> = [];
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
      if (decision.kind === "none") continue;
      let row: Record<string, unknown> | null = null;
      if (decision.kind !== "unchanged") {
        update[singles ? "lt_elo" : "lt_doubles_elo"] = decision.elo;
        update[singles ? "lt_elo_at" : "lt_doubles_elo_at"] = at;
        const matchId =
          decision.kind === "match" || decision.kind === "baseline" ? decision.matchId : null;
        row = {
          external_player_id: p.id,
          discipline: d,
          elo_after: decision.elo,
          delta: decision.delta,
          external_match_id: matchId,
          observed_at: at,
          source: matchId ? "match" : "snapshot",
        };
        history.push(row);
        if (decision.kind === "baseline") stats.baselines += 1;
        else stats.changed += 1;
        if (matchId) {
          stats.attributed += 1;
          attributed.add(`${p.id}:${matchId}`);
          continue;
        }
      }

      const latest = latestOf(p.id, d);
      if (!latest || r.elo == null) continue;
      const att = await attributeLatest(p, d, r, latest);
      if (!att) continue;
      stats.attributed += 1;
      attributed.add(`${p.id}:${att.matchId}`);
      const matchFields = { delta: att.delta, external_match_id: att.matchId, source: "match" };
      if (row) {
        Object.assign(row, matchFields);
        continue;
      }
      // The first change we saw after the result is the league rating it.
      const resultAt = Date.parse(latest.seenAt ?? latest.playedAt ?? "");
      const snapshot = (historyOf.get(p.id) ?? []).find(
        (h) =>
          h.discipline === d && h.source === "snapshot" && Date.parse(h.observed_at) > resultAt,
      );
      if (snapshot) converted.push({ id: snapshot.id, ...matchFields });
      else
        history.push({
          external_player_id: p.id,
          discipline: d,
          elo_after: r.elo,
          observed_at: at,
          ...matchFields,
        });
    }
    if (history.length > 0) {
      const { error } = (await service
        .from("external_player_elo_history")
        .insert(history as never)) as { error: DbError };
      if (error) throw new Error(`elo history insert failed: ${error.message}`);
    }
    for (const { id, ...fields } of converted) {
      const { error } = (await service
        .from("external_player_elo_history")
        .update(fields as never)
        .eq("id", id)) as { error: DbError };
      if (error) throw new Error(`elo history update failed: ${error.message}`);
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
