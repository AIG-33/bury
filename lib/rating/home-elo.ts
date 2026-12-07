import type { createSupabaseServerClient } from "@/lib/supabase/server";
import { lastEloMove, ltLastMove, type EloMove } from "@/lib/rating/last-move";

type ServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;

export type HomeEloTile = { elo: number | null; move: EloMove | null };

/** PlayTennis singles Elo + the change after the last rated match. */
export async function loadPtHomeElo(
  supabase: ServerClient,
  userId: string,
  currentElo: number,
): Promise<HomeEloTile> {
  const { data } = (await supabase
    .from("rating_history")
    .select("delta, created_at")
    .eq("player_id", userId)
    .eq("discipline", "singles")
    .eq("reason", "match")
    .order("created_at", { ascending: false })
    .limit(1)) as { data: Array<{ delta: number; created_at: string }> | null };
  return {
    elo: currentElo,
    move: lastEloMove(
      (data ?? []).map((r) => ({ delta: r.delta, at: r.created_at, fromMatch: true })),
    ),
  };
}

/**
 * League singles Elo of the linked Liga Tennisa account (null when not
 * linked) + LT's own «after the last match» change.
 */
export async function loadLtHomeElo(
  supabase: ServerClient,
  userId: string,
): Promise<(HomeEloTile & { externalId: string }) | null> {
  const { data: link } = (await supabase
    .from("external_ratings")
    .select("external_id, external_elo")
    .eq("source", "liga_tennisa")
    .eq("player_id", userId)
    .maybeSingle()) as { data: { external_id: string; external_elo: number | null } | null };
  if (!link) return null;
  const { data: player } = (await supabase
    .from("external_players")
    .select("id, lt_elo, lt_elo_diff, lt_elo_checked_at")
    .eq("source", "liga_tennisa")
    .eq("external_id", link.external_id)
    .maybeSingle()) as {
    data: {
      id: string;
      lt_elo: number | null;
      lt_elo_diff: number | null;
      lt_elo_checked_at: string | null;
    } | null;
  };
  if (!player) return { externalId: link.external_id, elo: link.external_elo, move: null };
  const { data: hist } = (await supabase
    .from("external_player_elo_history")
    .select("delta, observed_at, source")
    .eq("external_player_id", player.id)
    .eq("discipline", "singles")
    .eq("source", "match")
    .order("observed_at", { ascending: false })
    .limit(1)) as {
    data: Array<{ delta: number | null; observed_at: string; source: "match" | "snapshot" }> | null;
  };
  return {
    externalId: link.external_id,
    elo: player.lt_elo ?? link.external_elo,
    move: ltLastMove(player.lt_elo_diff, player.lt_elo_checked_at, hist ?? []),
  };
}
