/**
 * Liga Tennisa Elo snapshot of every mirrored LT player (first full pass, or
 * a manual catch-up). The 3-hourly sync then keeps it fresh in batches.
 *
 *   npx tsx --env-file=.env.local scripts/snapshot-lt-elo.ts [--limit=N]
 *
 * First observation of a player attributes the league's "change after the last
 * match" to our stored last match only when /api/matches?id=… confirms it is
 * the league's last one too (players with a match in the last 21 days).
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
 */
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { syncLtPlayerElo } from "@/lib/external-tournaments/lt-elo-sync";

async function main() {
  const limitArg = process.argv.find((a) => a.startsWith("--limit="));
  const stats = await syncLtPlayerElo(createSupabaseServiceClient(), {
    limit: limitArg ? Number(limitArg.split("=")[1]) : 100_000,
    staleHours: 0,
    verifyFirst: true,
    concurrency: 2,
    pauseMs: 150,
  });
  console.warn("[snapshot-lt-elo]", JSON.stringify(stats, null, 2));
}

main().catch((err: unknown) => {
  console.error("[snapshot-lt-elo] failed", err instanceof Error ? err.message : err);
  process.exit(1);
});
