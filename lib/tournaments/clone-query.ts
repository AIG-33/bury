import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  cloneDraftFromTournament,
  type CloneSourceTournament,
  type TournamentCloneDraft,
} from "./clone";

const SourceIdSchema = z.string().uuid();

/**
 * Source of «Создать турнир на основе этого». Read with the viewer's own
 * session: `tournaments_read` RLS decides visibility, so a closed tournament
 * the viewer can't open is reported as `not_found`, never leaked.
 */
export async function loadTournamentCloneDraft(
  sourceId: unknown,
  nameSuffix: string,
): Promise<{ ok: true; data: TournamentCloneDraft } | { ok: false; error: string }> {
  const id = SourceIdSchema.safeParse(sourceId);
  if (!id.success) return { ok: false, error: "not_found" };

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "not_authenticated" };

  const { data: row, error } = (await supabase
    .from("tournaments")
    .select(
      "id, name, format, discipline, surface, max_participants, entry_fee_byn, application_mode, " +
        "draw_method, match_rules, third_place_match, regulations_text, format_settings, is_rated",
    )
    .eq("id", id.data)
    .maybeSingle()) as {
    data: Omit<CloneSourceTournament, "venue_ids"> | null;
    error: { message: string } | null;
  };
  if (error) {
    console.error("[tournament-clone] source load failed", { id: id.data, message: error.message });
    return { ok: false, error: "generic" };
  }
  if (!row) return { ok: false, error: "not_found" };

  const { data: venues } = (await supabase
    .from("tournament_venues")
    .select("venue_id")
    .eq("tournament_id", row.id)) as { data: Array<{ venue_id: string }> | null };

  return {
    ok: true,
    data: cloneDraftFromTournament(
      { ...row, venue_ids: (venues ?? []).map((v) => v.venue_id) },
      { nameSuffix },
    ),
  };
}
