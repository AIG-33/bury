import { createSupabaseAnonClient } from "@/lib/supabase/anon";
import { eloDeltaMap, type EloDeltaMap, type EloDeltaRow } from "@/lib/matches/elo-delta";

const BATCH = 150;

/**
 * Our Elo change per (match, player): PlayTennis matches by `match_id`, Liga
 * Tennisa matches by `external_match_id` (linked players only by design of
 * recalc_ratings_full). Public data (rating_history RLS).
 */
export async function loadEloDeltas(
  matchIds: readonly string[],
  externalMatchIds: readonly string[] = [],
): Promise<EloDeltaMap> {
  const supabase = createSupabaseAnonClient();
  const batches: Array<{ column: "match_id" | "external_match_id"; ids: string[] }> = [];
  for (const [column, list] of [
    ["match_id", matchIds],
    ["external_match_id", externalMatchIds],
  ] as const) {
    const ids = [...new Set(list)];
    for (let i = 0; i < ids.length; i += BATCH)
      batches.push({ column, ids: ids.slice(i, i + BATCH) });
  }
  if (batches.length === 0) return eloDeltaMap([]);
  const results = await Promise.all(
    batches.map(
      ({ column, ids }) =>
        supabase
          .from("rating_history")
          .select("match_id, external_match_id, player_id, delta")
          .eq("reason", "match")
          .in(column, ids) as unknown as Promise<{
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
