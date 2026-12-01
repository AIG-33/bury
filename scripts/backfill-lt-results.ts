/**
 * One-off backfill of Liga Tennisa tournaments + results since
 * LT_RESULTS_SINCE. Idempotent — safe to re-run.
 *
 *   npx tsx --env-file=.env.local scripts/backfill-lt-results.ts
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
 */
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { syncLigaTennisaTournaments } from "@/lib/external-tournaments/liga-tennisa";
import { syncLigaTennisaResults } from "@/lib/external-tournaments/liga-tennisa-results";

async function main() {
  const service = createSupabaseServiceClient();
  const feed = await syncLigaTennisaTournaments(service);
  console.warn("[backfill-lt] feed", feed);
  const results = await syncLigaTennisaResults(service, {
    maxPages: 100,
    maxDetails: 10_000,
    recentDays: 0,
    refreshAfterHours: 0,
  });
  console.warn("[backfill-lt] results", results);
}

main().catch((err: unknown) => {
  console.error("[backfill-lt] failed", err instanceof Error ? err.message : err);
  process.exit(1);
});
