/**
 * Cron worker — mirrors partner-league tournament announcements
 * (Liga Tennisa) into `external_tournaments`.
 *
 * Triggered by Vercel Cron (vercel.json) every 3 hours.
 *
 * Auth: Vercel sends `Authorization: Bearer ${CRON_SECRET}`.
 *       For manual triggering, pass `?secret=<CRON_SECRET>`.
 */

import { NextResponse } from "next/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { syncLigaTennisaTournaments } from "@/lib/external-tournaments/liga-tennisa";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

  try {
    const result = await syncLigaTennisaTournaments(createSupabaseServiceClient());
    return NextResponse.json({ ok: true, liga_tennisa: result });
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown_error";
    console.error("[cron/external-tournaments] liga_tennisa sync failed", { message });
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}
