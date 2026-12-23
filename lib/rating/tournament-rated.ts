import type { SupabaseClient } from "@supabase/supabase-js";
import { matchPlayerIds } from "@/lib/tournaments/guests";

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

/**
 * true when a guest participant (profiles.is_guest, no PlayTennis rating)
 * plays on any side — such matches are never rated, same as
 * `recalc_ratings_full`.
 */
export async function matchHasGuestPlayer(
  supabase: Pick<SupabaseClient, "from">,
  match: {
    p1_id: string | null;
    p2_id: string | null;
    p1_partner_id?: string | null;
    p2_partner_id?: string | null;
  },
): Promise<boolean> {
  const ids = matchPlayerIds(match);
  if (ids.length === 0) return false;
  const { data } = (await supabase
    .from("public_player_basic")
    .select("id")
    .eq("is_guest", true)
    .in("id", ids)
    .limit(1)) as { data: Array<{ id: string }> | null };
  return (data?.length ?? 0) > 0;
}
