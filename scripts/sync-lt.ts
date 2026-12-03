/**
 * Manual run of the 3-hourly Liga Tennisa sync (same code path as
 * /api/cron/external-tournaments, journaled in external_sync_runs).
 *
 *   npx tsx --env-file=.env.local scripts/sync-lt.ts
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
 */
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { runLigaTennisaSync } from "@/lib/external-tournaments/sync-run";

async function main() {
  const run = await runLigaTennisaSync(createSupabaseServiceClient());
  console.warn("[sync-lt]", JSON.stringify(run, null, 2));
  if (!run.ok) process.exit(1);
}

main().catch((err: unknown) => {
  console.error("[sync-lt] failed", err instanceof Error ? err.message : err);
  process.exit(1);
});
