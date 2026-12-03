/**
 * Cron worker — mirrors partner-league tournaments (Liga Tennisa) into
 * `external_tournaments`, then refreshes draws, schedule and scores
 * (`external_matches`): every in-progress tournament and every tournament
 * finished within the last 7 days on each run, older ones only until first
 * synced. Then replays Elo over PlayTennis + LT matches (recalc_ratings_full,
 * skipped when nothing rated changed). Each run is journaled in
 * `external_sync_runs` (`stats.ratings`) and `rating_recalc_runs`.
 *
 * Triggered by Vercel Cron (vercel.json, `15 *\/3 * * *`) every 3 hours.
 * Pages read the feed dynamically (no ISR), so new rows show up at once.
 *
 * Auth: Vercel sends `Authorization: Bearer ${CRON_SECRET}`.
 *       For manual triggering, pass `?secret=<CRON_SECRET>`.
 */

import { NextResponse } from "next/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { runLigaTennisaSync } from "@/lib/external-tournaments/sync-run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function isAuthorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return process.env.NODE_ENV !== "production";
  }
  const auth = req.headers.get("authorization");
  if (auth === `Bearer ${secret}`) return true;
  const url = new URL(req.url);
  return url.searchParams.get("secret") === secret;
}

export async function GET(req: Request) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const service = createSupabaseServiceClient();
  try {
    const run = await runLigaTennisaSync(service);
    return NextResponse.json(
      { ok: run.ok, liga_tennisa: run.stats, duration_ms: run.duration_ms },
      { status: run.ok ? 200 : 502 },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown_error";
    console.error("[cron/external-tournaments] liga_tennisa sync failed", { message });
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}
