import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * false when the match belongs to a tournament flagged `is_rated = false`
 * (e.g. a court_ladder fun event). Friendly matches and unknown tournaments
 * count as rated — the same rule as `recalc_ratings_full`.
 */
export async function isTournamentRated(
  // Callers pass differently-typed clients; only `.from()` is used.
  supabase: Pick<SupabaseClient, "from">,
  tournamentId: string | null,
): Promise<boolean> {
  if (!tournamentId) return true;
  const { data } = (await supabase
    .from("tournaments")
    .select("is_rated")
    .eq("id", tournamentId)
    .maybeSingle()) as { data: { is_rated: boolean | null } | null };
  return data?.is_rated !== false;
}
