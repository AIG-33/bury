/**
 * Liga Tennisa Elo snapshot of every mirrored LT player (first full pass, or
 * a manual catch-up). The 3-hourly sync then keeps it fresh in batches.
 *
 *   npx tsx --env-file=.env.local scripts/snapshot-lt-elo.ts [--limit=N]
 *
 * First observation of a player attributes the league's "change after the last
 * match" to our stored last match only when /api/matches?id=… confirms it is
 * the league's last one too (players with a match in the last 21 days).
 *
 * Backfill of the league change for latest results still without one:
 *
 *   npx tsx --env-file=.env.local scripts/snapshot-lt-elo.ts --backfill [--within-days=35]
 *
 * reads only those players; results with no earlier observation are checked
 * against /api/matches?id=… one player at a time.
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
 */
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { syncLtPlayerElo } from "@/lib/external-tournaments/lt-elo-sync";

const arg = (name: string) =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] ?? null;

async function main() {
  const limit = arg("limit");
  const backfill = process.argv.includes("--backfill");
  const stats = await syncLtPlayerElo(createSupabaseServiceClient(), {
    limit: limit ? Number(limit) : 100_000,
    staleHours: 0,
    verifyFirst: !backfill,
    ...(backfill
      ? {
          pendingOnly: true,
          verifyLatest: true,
          verifyWithinDays: Number(arg("within-days") ?? 35),
        }
      : {}),
    concurrency: 2,
    pauseMs: 150,
  });
  console.warn("[snapshot-lt-elo]", JSON.stringify(stats, null, 2));
}

main().catch((err: unknown) => {
  console.error("[snapshot-lt-elo] failed", err instanceof Error ? err.message : err);
  process.exit(1);
});
