import type { SupabaseClient } from "@supabase/supabase-js";
import { ltTierForElo } from "@/lib/rating/external/liga-tennisa";

const LT_SOURCE = "liga_tennisa";

export type PlayerLtInfo = {
  isGuest: boolean;
  /** Liga Tennisa data — the linked account (external_ratings) or the guest's LT player. */
  lt: {
    externalId: string;
    url: string;
    elo: number | null;
    eloDoubles: number | null;
    displayTier: string;
    isCalibrating: boolean;
  } | null;
};

type Client = Pick<SupabaseClient, "from">;

/**
 * Guest flag + Liga Tennisa rating/link for a set of player ids. Accounts
 * use their own LT link (external_ratings); guests use the LT player the
 * organizer picked (profiles.guest_external_player_id). Public data only.
 */
export async function loadPlayerLtInfo(
  supabase: Client,
  playerIds: readonly string[],
): Promise<Map<string, PlayerLtInfo>> {
  const ids = Array.from(new Set(playerIds));
  const out = new Map<string, PlayerLtInfo>();
  if (ids.length === 0) return out;

  const [{ data: basics }, { data: accounts }] = await Promise.all([
    supabase
      .from("public_player_basic")
      .select("id, is_guest, guest_external_player_id")
      .in("id", ids) as unknown as Promise<{
      data: Array<{
        id: string;
        is_guest: boolean | null;
        guest_external_player_id: string | null;
      }> | null;
    }>,
    supabase
      .from("external_ratings")
      .select(
        "player_id, external_id, external_url, external_elo, external_elo_doubles, display_tier, is_calibrating_singles",
      )
      .eq("source", LT_SOURCE)
      .in("player_id", ids) as unknown as Promise<{
      data: Array<{
        player_id: string;
        external_id: string;
        external_url: string;
        external_elo: number;
        external_elo_doubles: number | null;
        display_tier: string;
        is_calibrating_singles: boolean;
      }> | null;
    }>,
  ]);

  for (const b of basics ?? []) out.set(b.id, { isGuest: b.is_guest === true, lt: null });
  for (const r of accounts ?? []) {
    out.set(r.player_id, {
      isGuest: false,
      lt: {
        externalId: r.external_id,
        url: r.external_url,
        elo: r.external_elo,
        eloDoubles: r.external_elo_doubles,
        displayTier: r.display_tier,
        isCalibrating: r.is_calibrating_singles,
      },
    });
  }

  const guestExt = new Map<string, string>();
  for (const b of basics ?? []) {
    if (b.is_guest && b.guest_external_player_id) guestExt.set(b.id, b.guest_external_player_id);
  }
  if (guestExt.size > 0) {
    const { data: ext } = (await supabase
      .from("external_players")
      .select("id, external_id, profile_url, lt_elo, lt_doubles_elo")
      .in("id", Array.from(new Set(guestExt.values())))) as {
      data: Array<{
        id: string;
        external_id: string;
        profile_url: string;
        lt_elo: number | null;
        lt_doubles_elo: number | null;
      }> | null;
    };
    const byId = new Map((ext ?? []).map((e) => [e.id, e] as const));
    for (const [playerId, extId] of guestExt) {
      const e = byId.get(extId);
      if (!e) continue;
      out.set(playerId, {
        isGuest: true,
        lt: {
          externalId: e.external_id,
          url: e.profile_url,
          elo: e.lt_elo,
          eloDoubles: e.lt_doubles_elo,
          displayTier: ltTierForElo(e.lt_elo),
          isCalibrating: false,
        },
      });
    }
  }
  return out;
}
