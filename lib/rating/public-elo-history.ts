import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { EloPoint, RatingDiscipline } from "@/lib/rating/history";
import { dropLateSeedRows } from "@/lib/rating/timeline";

const LIMIT = 200;

/** PlayTennis Elo timeline of any player (rating_history is public), oldest → newest. */
export async function loadPublicEloHistory(
  playerId: string,
  discipline: RatingDiscipline = "singles",
): Promise<EloPoint[]> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("rating_history")
    .select(
      "id, created_at, old_elo, new_elo, delta, k_factor, multiplier, reason, match_id, external_match_id, source",
    )
    .eq("player_id", playerId)
    .eq("discipline", discipline)
    .order("created_at", { ascending: false })
    .limit(LIMIT);
  if (error) {
    console.warn("[rating] public history load failed", { message: error.message });
    return [];
  }
  return dropLateSeedRows(((data ?? []) as EloPoint[]).slice().reverse());
}
