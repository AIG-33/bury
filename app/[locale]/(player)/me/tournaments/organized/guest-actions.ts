"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  AddGuestSchema,
  LtPlayerSearchSchema,
  MergeGuestSchema,
  guestRpcErrorCode,
  ilikeContains,
} from "@/lib/tournaments/guests";

// The generated Database types do not list these RPCs yet.
type LooseSupabase = SupabaseClient;

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export type LtPlayerHit = {
  id: string;
  external_id: string;
  display_name: string;
  lt_elo: number | null;
  lt_doubles_elo: number | null;
  avatar_url: string | null;
  profile_url: string;
  /** The LT player already belongs to a PlayTennis account — add the account instead. */
  account_id: string | null;
  /** A guest for this LT player already exists (it will be re-used). */
  guest_id: string | null;
};

/** Liga Tennisa players by name for the «Добавить гостя» picker. Public data only. */
export async function searchLtPlayers(input: unknown): Promise<Result<LtPlayerHit[]>> {
  const parsed = LtPlayerSearchSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "not_authenticated" };

  const { data: rows, error } = (await supabase
    .from("external_players")
    .select("id, external_id, display_name, lt_elo, lt_doubles_elo, lt_avatar_url, profile_url")
    .eq("source", "liga_tennisa")
    .ilike("display_name", ilikeContains(parsed.data.query))
    .order("lt_doubles_elo", { ascending: false, nullsFirst: false })
    .limit(10)) as {
    data: Array<{
      id: string;
      external_id: string;
      display_name: string;
      lt_elo: number | null;
      lt_doubles_elo: number | null;
      lt_avatar_url: string | null;
      profile_url: string;
    }> | null;
    error: { message: string } | null;
  };
  if (error) return { ok: false, error: "unknown" };
  const hits = rows ?? [];
  if (hits.length === 0) return { ok: true, data: [] };

  const [{ data: accounts }, { data: guests }] = await Promise.all([
    supabase
      .from("external_ratings")
      .select("player_id, external_id")
      .eq("source", "liga_tennisa")
      .in(
        "external_id",
        hits.map((h) => h.external_id),
      ) as unknown as Promise<{ data: Array<{ player_id: string; external_id: string }> | null }>,
    supabase
      .from("public_player_basic")
      .select("id, guest_external_player_id")
      .eq("is_guest", true)
      .in(
        "guest_external_player_id",
        hits.map((h) => h.id),
      ) as unknown as Promise<{
      data: Array<{ id: string; guest_external_player_id: string }> | null;
    }>,
  ]);
  const accountByExt = new Map((accounts ?? []).map((a) => [a.external_id, a.player_id] as const));
  const guestByExt = new Map(
    (guests ?? []).map((g) => [g.guest_external_player_id, g.id] as const),
  );

  return {
    ok: true,
    data: hits.map((h) => ({
      id: h.id,
      external_id: h.external_id,
      display_name: h.display_name,
      lt_elo: h.lt_elo,
      lt_doubles_elo: h.lt_doubles_elo,
      avatar_url: h.lt_avatar_url,
      profile_url: h.profile_url,
      account_id: accountByExt.get(h.external_id) ?? null,
      guest_id: guestByExt.get(h.id) ?? null,
    })),
  };
}

/** Organizer adds a guest (approved, no notifications) — RPC add_tournament_guest. */
export async function addGuestParticipant(
  input: unknown,
): Promise<Result<{ participantId: string }>> {
  const parsed = AddGuestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const supabase = await createSupabaseServerClient();
  const { data, error } = (await (supabase as unknown as LooseSupabase).rpc(
    "add_tournament_guest",
    {
      p_tournament_id: v.tournament_id,
      p_first_name: v.first_name,
      p_last_name: v.last_name,
      p_external_player_id: v.external_player_id,
    },
  )) as { data: string | null; error: { message: string } | null };
  if (error || !data) {
    const code = guestRpcErrorCode(error?.message);
    if (code === "unknown") console.warn("[guests] add_tournament_guest failed:", error?.message);
    return { ok: false, error: code };
  }
  revalidatePath(`/me/tournaments/organized/${v.tournament_id}`);
  revalidatePath(`/tournaments/${v.tournament_id}`);
  return { ok: true, data: { participantId: data } };
}

/**
 * Replace a guest with a real account everywhere (participant rows and
 * match sides) — RPC merge_guest_profile. Irreversible.
 */
export async function mergeGuestIntoAccount(input: unknown): Promise<Result<{ moved: number }>> {
  const parsed = MergeGuestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const supabase = await createSupabaseServerClient();
  const { data, error } = (await (supabase as unknown as LooseSupabase).rpc("merge_guest_profile", {
    p_guest_id: v.guest_id,
    p_target_id: v.target_id,
  })) as { data: number | null; error: { message: string } | null };
  if (error) {
    const code = guestRpcErrorCode(error.message);
    if (code === "unknown") console.warn("[guests] merge_guest_profile failed:", error.message);
    return { ok: false, error: code };
  }
  revalidatePath(`/me/tournaments/organized/${v.tournament_id}`);
  revalidatePath(`/tournaments/${v.tournament_id}`);
  return { ok: true, data: { moved: data ?? 0 } };
}
