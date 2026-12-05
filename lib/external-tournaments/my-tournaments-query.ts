import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadLtCardForProfile } from "@/lib/external-tournaments/player-card";
import {
  LtTournamentBrief,
  ltTournamentsFromMatches,
  type MyLtTournament,
} from "@/lib/external-tournaments/my-tournaments";

/** League tournaments of a PlayTennis player with a linked Liga Tennisa account ([] if not linked). */
export async function loadPlayerLtTournaments(playerId: string): Promise<MyLtTournament[]> {
  const card = await loadLtCardForProfile(playerId);
  if (!card) return [];
  const ids = [
    ...new Set(card.matches.map((m) => m.tournament?.externalId).filter((v): v is string => !!v)),
  ];
  if (ids.length === 0) return [];
  const supabase = await createSupabaseServerClient();
  const { data, error } = (await supabase
    .from("external_tournaments")
    .select("external_id, name, starts_on, ends_on, city, status")
    .eq("source", "liga_tennisa")
    .in("external_id", ids.slice(0, 200))) as {
    data: unknown[] | null;
    error: { message: string } | null;
  };
  if (error) {
    console.error("[lt-my-tournaments] load failed", { message: error.message });
    return [];
  }
  const rows = (data ?? []).flatMap((r) => {
    const parsed = LtTournamentBrief.safeParse(r);
    return parsed.success ? [parsed.data] : [];
  });
  return ltTournamentsFromMatches(card.matches, rows);
}
