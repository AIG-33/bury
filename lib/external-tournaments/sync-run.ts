// =============================================================================
// One partner-league sync run: tournament feed → results/matches → league
// Elo snapshots of players with new results → Elo replay → «my match»
// notifications for linked players, each step isolated so an outage of one LT endpoint does not skip
// the other. Every run is journaled in `external_sync_runs` (counters +
// errors) so it is visible from psql/admin whether the 3-hourly cron is alive.
// The replay (recalc_ratings_full) skips itself when no rated input changed.
// =============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { LT_SOURCE, syncLigaTennisaTournaments } from "@/lib/external-tournaments/liga-tennisa";
import { syncLigaTennisaResults } from "@/lib/external-tournaments/liga-tennisa-results";
import { syncLtPlayerElo } from "@/lib/external-tournaments/lt-elo-sync";
import { ExternalSyncStats } from "@/lib/validators/external-tournaments";
import { runFullRatingRecalc } from "@/lib/rating/full-recalc";
import { notifyLtMatchEvents } from "@/lib/notifications/my-matches-sync";

const RUN_RETENTION_DAYS = 90;
const MAX_ERRORS = 20;
const MAX_ERROR_LENGTH = 500;

export type ExternalSyncRunResult = {
  ok: boolean;
  stats: ExternalSyncStats;
  duration_ms: number;
};

function errorText(step: string, err: unknown): string {
  const message = err instanceof Error ? err.message : "unknown_error";
  return `${step}: ${message}`.slice(0, MAX_ERROR_LENGTH);
}

/**
 * A run is healthy when both steps completed; per-tournament failures are
 * reported in `errors` but do not fail the run unless nothing synced.
 */
export function buildSyncStats(
  tournaments: ExternalSyncStats["tournaments"],
  results: (NonNullable<ExternalSyncStats["results"]> & { errors?: string[] }) | null,
  stepErrors: string[],
  ratings: ExternalSyncStats["ratings"] = null,
  elo: ExternalSyncStats["elo"] = null,
  notifications: ExternalSyncStats["notifications"] = null,
): { ok: boolean; stats: ExternalSyncStats } {
  const { errors: resultErrors = [], ...resultCounters } = results ?? { errors: [] };
  const errors = [...stepErrors, ...resultErrors]
    .map((e) => e.slice(0, MAX_ERROR_LENGTH))
    .slice(0, MAX_ERRORS);
  const stats = ExternalSyncStats.parse({
    tournaments,
    results: results ? resultCounters : null,
    ratings,
    elo,
    notifications,
    errors,
  });
  const allFailed =
    stats.results != null && stats.results.candidates > 0 && stats.results.synced === 0;
  return { ok: tournaments != null && results != null && !allFailed, stats };
}

export async function runLigaTennisaSync(service: SupabaseClient): Promise<ExternalSyncRunResult> {
  const startedAt = Date.now();
  const { data: run, error: runErr } = (await service
    .from("external_sync_runs")
    .insert({ source: LT_SOURCE, started_at: new Date(startedAt).toISOString() } as never)
    .select("id")
    .single()) as { data: { id: string } | null; error: { message: string } | null };
  if (runErr) {
    console.error("[external-tournaments] sync run journal insert failed", {
      message: runErr.message,
    });
  }

  const stepErrors: string[] = [];
  let tournaments: ExternalSyncStats["tournaments"] = null;
  try {
    tournaments = await syncLigaTennisaTournaments(service);
  } catch (err) {
    stepErrors.push(errorText("tournaments", err));
  }
  let results: Awaited<ReturnType<typeof syncLigaTennisaResults>> | null = null;
  try {
    results = await syncLigaTennisaResults(service);
  } catch (err) {
    stepErrors.push(errorText("results", err));
  }

  let elo: ExternalSyncStats["elo"] = null;
  try {
    const { errors, ...counters } = await syncLtPlayerElo(service);
    elo = counters;
    stepErrors.push(...errors);
  } catch (err) {
    stepErrors.push(errorText("elo", err));
  }

  let ratings: ExternalSyncStats["ratings"] = null;
  try {
    const recalc = await runFullRatingRecalc(service, "lt_sync");
    if (recalc.ok) {
      ratings = {
        skipped: recalc.result.skipped,
        players_changed: recalc.result.players_changed,
        lt_rated: recalc.result.lt_rated,
        run_id: recalc.result.run_id,
      };
    } else {
      stepErrors.push(errorText("ratings", new Error(recalc.error)));
    }
  } catch (err) {
    stepErrors.push(errorText("ratings", err));
  }

  let notifications: ExternalSyncStats["notifications"] = null;
  try {
    notifications = await notifyLtMatchEvents(service);
  } catch (err) {
    stepErrors.push(errorText("notifications", err));
  }

  const { ok, stats } = buildSyncStats(
    tournaments,
    results,
    stepErrors,
    ratings,
    elo,
    notifications,
  );
  const durationMs = Date.now() - startedAt;
  if (!ok) console.error("[external-tournaments] sync run failed", { errors: stats.errors });

  if (run) {
    const { error } = (await service
      .from("external_sync_runs")
      .update({
        finished_at: new Date().toISOString(),
        ok,
        duration_ms: durationMs,
        stats,
        error: ok ? null : stats.errors.join("; ").slice(0, 2000) || "unknown_error",
      } as never)
      .eq("id", run.id)) as { error: { message: string } | null };
    if (error) {
      console.error("[external-tournaments] sync run journal update failed", {
        message: error.message,
      });
    }
  }

  const cutoff = new Date(startedAt - RUN_RETENTION_DAYS * 86_400_000).toISOString();
  await service.from("external_sync_runs").delete().lt("started_at", cutoff);

  return { ok, stats, duration_ms: durationMs };
}
