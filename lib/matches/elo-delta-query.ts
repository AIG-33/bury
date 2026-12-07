import { createSupabaseAnonClient } from "@/lib/supabase/anon";
import {
  eloDeltaMap,
  ltEloDeltaMap,
  type EloDeltaMap,
  type EloDeltaRow,
  type LtEloDeltaRow,
} from "@/lib/matches/elo-delta";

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
          .select("match_id, external_match_id, player_id, delta, old_elo")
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

/** The league's own Elo change per (LT match, LT player id), see external_match_lt_elo. */
export async function loadLtEloDeltas(externalMatchIds: readonly string[]): Promise<EloDeltaMap> {
  const ids = [...new Set(externalMatchIds)];
  if (ids.length === 0) return ltEloDeltaMap([]);
  const supabase = createSupabaseAnonClient();
  const results = await Promise.all(
    Array.from(
      { length: Math.ceil(ids.length / BATCH) },
      (_, i) =>
        supabase
          .from("external_match_lt_elo")
          .select("external_match_id, player_lt_id, delta, elo_after")
          .in("external_match_id", ids.slice(i * BATCH, (i + 1) * BATCH)) as unknown as Promise<{
          data: LtEloDeltaRow[] | null;
          error: { message: string } | null;
        }>,
    ),
  );
  const rows: LtEloDeltaRow[] = [];
  for (const r of results) {
    if (r.error) {
      console.warn("[elo-delta] external_match_lt_elo load failed", { message: r.error.message });
      continue;
    }
    rows.push(...(r.data ?? []));
  }
  return ltEloDeltaMap(rows);
}
