/**
 * Cron worker — mirrors partner-league tournaments (Liga Tennisa) into
 * `external_tournaments`, then refreshes draws and scores
 * (`external_matches`): every in-progress tournament on each run, recently
 * finished ones at most once a day, older ones only until first synced.
 *
 * Triggered by Vercel Cron (vercel.json) every 3 hours.
 *
 * Auth: Vercel sends `Authorization: Bearer ${CRON_SECRET}`.
 *       For manual triggering, pass `?secret=<CRON_SECRET>`.
 */

import { NextResponse } from "next/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { syncLigaTennisaTournaments } from "@/lib/external-tournaments/liga-tennisa";
import { syncLigaTennisaResults } from "@/lib/external-tournaments/liga-tennisa-results";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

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
    const result = await syncLigaTennisaTournaments(service);
    const results = await syncLigaTennisaResults(service);
    return NextResponse.json({ ok: true, liga_tennisa: result, liga_tennisa_results: results });
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown_error";
    console.error("[cron/external-tournaments] liga_tennisa sync failed", { message });
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}
