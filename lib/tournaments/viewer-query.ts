import { createSupabaseServerClient } from "@/lib/supabase/server";

export type MyApplicationStatus = "pending" | "approved";

/**
 * The signed-in player's live (not withdrawn, not rejected) applications to
 * the given tournaments — captain or doubles partner alike.
 */
export async function loadMyApplicationStatuses(
  userId: string,
  tournamentIds: readonly string[],
): Promise<Map<string, MyApplicationStatus>> {
  const out = new Map<string, MyApplicationStatus>();
  if (tournamentIds.length === 0) return out;
  const supabase = await createSupabaseServerClient();
  const { data, error } = (await supabase
    .from("tournament_participants")
    .select("tournament_id, status, withdrawn")
    .in("tournament_id", [...tournamentIds])
    .or(`player_id.eq.${userId},partner_id.eq.${userId}`)) as {
    data: Array<{
      tournament_id: string;
      status: "pending" | "approved" | "rejected";
      withdrawn: boolean;
    }> | null;
    error: { message: string } | null;
  };
  if (error) {
    console.error("[landing] my applications failed", { message: error.message });
    return out;
  }
  for (const r of data ?? []) {
    if (!r.withdrawn && r.status !== "rejected") out.set(r.tournament_id, r.status);
  }
  return out;
}
