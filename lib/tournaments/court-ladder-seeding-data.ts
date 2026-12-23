import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { loadPlayerLtInfo } from "@/lib/players/lt-links";
import { ladderRngSeed } from "./court-ladder";
import { ladderSeedOrder, type LadderSourceParticipant } from "./court-ladder-view";
import {
  rankLadderSeeds,
  type LadderSeedCandidate,
  type LadderSeedEntry,
} from "./court-ladder-seeding";
import type { SeedingMethod } from "./schema";
import type { LadderSeedingRating } from "@/lib/validators/court-ladder";

type Client = Pick<SupabaseClient, "from">;

/**
 * Ratings of the given players for round-1 seeding. Callers must have
 * checked that the viewer manages the tournament: guests' replayed LT
 * ratings are admin-only under RLS and are read with the service client.
 */
export async function loadLadderSeedCandidates(
  supabase: Client,
  playerIds: string[],
): Promise<Map<string, LadderSeedCandidate>> {
  const out = new Map<string, LadderSeedCandidate>();
  if (playerIds.length === 0) return out;
  const [{ data: basics }, lt] = await Promise.all([
    supabase
      .from("public_player_basic")
      .select(
        "id, is_guest, guest_external_player_id, current_elo, rated_matches_count, current_elo_doubles, rated_matches_count_doubles",
      )
      .in("id", playerIds) as unknown as Promise<{
      data: Array<{
        id: string;
        is_guest: boolean | null;
        guest_external_player_id: string | null;
        current_elo: number | null;
        rated_matches_count: number | null;
        current_elo_doubles: number | null;
        rated_matches_count_doubles: number | null;
      }> | null;
    }>,
    loadPlayerLtInfo(supabase, playerIds),
  ]);

  const guestExt = (basics ?? [])
    .filter((b) => b.is_guest && b.guest_external_player_id)
    .map((b) => b.guest_external_player_id!);
  const replay = new Map<string, { singles: number | null; doubles: number | null }>();
  if (guestExt.length > 0) {
    const { data: rows } = (await createSupabaseServiceClient()
      .from("external_player_ratings")
      .select("external_player_id, discipline, elo, rated_matches_count")
      .in("external_player_id", guestExt)) as unknown as {
      data: Array<{
        external_player_id: string;
        discipline: string;
        elo: number;
        rated_matches_count: number;
      }> | null;
    };
    for (const r of rows ?? []) {
      if (r.rated_matches_count <= 0) continue;
      const cur = replay.get(r.external_player_id) ?? { singles: null, doubles: null };
      if (r.discipline === "doubles") cur.doubles = r.elo;
      if (r.discipline === "singles") cur.singles = r.elo;
      replay.set(r.external_player_id, cur);
    }
  }

  for (const b of basics ?? []) {
    const isGuest = b.is_guest === true;
    const info = lt.get(b.id);
    const rp = b.guest_external_player_id ? replay.get(b.guest_external_player_id) : undefined;
    out.set(b.id, {
      player_id: b.id,
      isGuest,
      ptSingles: isGuest ? null : b.current_elo,
      ptSinglesCount: isGuest ? 0 : (b.rated_matches_count ?? 0),
      ptDoubles: isGuest ? null : b.current_elo_doubles,
      ptDoublesCount: isGuest ? 0 : (b.rated_matches_count_doubles ?? 0),
      ltSingles: info?.lt?.elo ?? null,
      ltDoubles: info?.lt?.eloDoubles ?? null,
      replaySingles: isGuest ? (rp?.singles ?? null) : null,
      replayDoubles: isGuest ? (rp?.doubles ?? null) : null,
    });
  }
  return out;
}

/** Round-1 seed list of a ladder — the same list the preview shows and generation uses. */
export async function computeLadderSeeding(
  supabase: Client,
  opts: {
    tournamentId: string;
    method: SeedingMethod | null;
    rating: LadderSeedingRating;
    participants: LadderSourceParticipant[];
  },
): Promise<LadderSeedEntry[]> {
  const active = opts.participants.filter((p) => p.status === "approved" && !p.withdrawn);
  const manual = ladderSeedOrder(active);
  const byId = await loadLadderSeedCandidates(supabase, manual);
  const candidates = manual.map(
    (id) =>
      byId.get(id) ?? {
        player_id: id,
        isGuest: false,
        ptSingles: null,
        ptSinglesCount: 0,
        ptDoubles: null,
        ptDoublesCount: 0,
        ltSingles: null,
        ltDoubles: null,
        replaySingles: null,
        replayDoubles: null,
      },
  );
  return rankLadderSeeds({
    candidates,
    method: opts.method ?? "rating",
    rating: opts.rating,
    rngSeed: ladderRngSeed(opts.tournamentId, 0),
  });
}
