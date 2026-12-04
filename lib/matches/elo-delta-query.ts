import { createSupabaseAnonClient } from "@/lib/supabase/anon";
import { eloDeltaMap, type EloDeltaMap, type EloDeltaRow } from "@/lib/matches/elo-delta";

const BATCH = 150;

/** Our Elo change per (match, player) for PlayTennis matches; public data (rating_history RLS). */
export async function loadEloDeltas(matchIds: readonly string[]): Promise<EloDeltaMap> {
  const ids = [...new Set(matchIds)];
  if (ids.length === 0) return eloDeltaMap([]);
  const supabase = createSupabaseAnonClient();
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += BATCH) batches.push(ids.slice(i, i + BATCH));
  const results = await Promise.all(
    batches.map(
      (batch) =>
        supabase
          .from("rating_history")
          .select("match_id, player_id, delta")
          .eq("reason", "match")
          .in("match_id", batch) as unknown as Promise<{
          data: EloDeltaRow[] | null;
          error: { message: string } | null;
        }>,
    ),
  );
  const rows: EloDeltaRow[] = [];
  for (const r of results) {
    if (r.error) {
      console.warn("[elo-delta] rating_history load failed", { message: r.error.message });
      continue;
    }
    rows.push(...(r.data ?? []));
  }
  return eloDeltaMap(rows);
}
