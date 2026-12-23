"use server";

import { revalidatePath } from "next/cache";
import { fromZonedTime } from "date-fns-tz";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { notifyNewTournamentMatches } from "@/lib/notifications/tournament-match";
import {
  DeleteLastLadderRoundSchema,
  GenerateLadderRoundSchema,
  type MatchRules,
  type SeedingMethod,
  type TournamentStatus,
} from "@/lib/tournaments/schema";
import { mulberry32 } from "@/lib/tournaments/draw";
import { loadPlayerLtInfo } from "@/lib/players/lt-links";
import {
  buildLadderRound,
  ladderMatchesFromRows,
  ladderRngSeed,
} from "@/lib/tournaments/court-ladder";
import {
  buildLadderView,
  ladderSeedOrder,
  type LadderSourceParticipant,
  type LadderSourceRow,
} from "@/lib/tournaments/court-ladder-view";
import {
  courtLadderSettingsFromRow,
  ladderSchedule,
  type CourtLadderSettings,
} from "@/lib/validators/court-ladder";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

const TZ = "Europe/Minsk";

type LadderTournament = {
  id: string;
  owner_id: string;
  format: string;
  status: TournamentStatus;
  draw_method: SeedingMethod | null;
  format_settings: unknown;
  match_rules: MatchRules;
  starts_on: string;
  start_time: string | null;
};

/** Owner or co-organizer of a court_ladder tournament (same gate as the other organizer actions). */
async function requireLadderManager(tournamentId: string) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false as const, error: "not_authenticated" };

  const { data: t } = (await supabase
    .from("tournaments")
    .select(
      "id, owner_id, format, status, draw_method, format_settings, match_rules, starts_on, start_time",
    )
    .eq("id", tournamentId)
    .maybeSingle()) as { data: LadderTournament | null };
  if (!t) return { ok: false as const, error: "not_found" };
  if (t.format !== "court_ladder") return { ok: false as const, error: "not_court_ladder" };

  if (t.owner_id !== user.id) {
    const { data: coAdmin } = (await supabase
      .from("tournament_admins")
      .select("id")
      .eq("tournament_id", tournamentId)
      .eq("player_id", user.id)
      .maybeSingle()) as { data: { id: string } | null };
    if (!coAdmin) {
      const { data: isAdmin } = (await supabase.rpc("is_admin" as never)) as unknown as {
        data: unknown;
      };
      if (isAdmin !== true) return { ok: false as const, error: "not_owner" };
    }
  }
  return {
    ok: true as const,
    supabase,
    t,
    settings: courtLadderSettingsFromRow(t.format_settings),
  };
}

type Supa = Awaited<ReturnType<typeof createSupabaseServerClient>>;

async function loadLadderSource(supabase: Supa, tournamentId: string) {
  const [{ data: parts }, { data: rows }] = await Promise.all([
    supabase
      .from("tournament_participants")
      .select("id, player_id, seed, withdrawn, status, registered_at")
      .eq("tournament_id", tournamentId)
      .order("registered_at", { ascending: true }) as unknown as Promise<{
      data: Array<LadderSourceParticipant & { id: string }> | null;
    }>,
    supabase
      .from("matches")
      .select(
        "id, round, bracket_slot, p1_id, p1_partner_id, p2_id, p2_partner_id, sets, outcome, winner_side",
      )
      .eq("tournament_id", tournamentId) as unknown as Promise<{
      data: LadderSourceRow[] | null;
    }>,
  ]);
  return { participants: parts ?? [], rows: rows ?? [] };
}

/** Round-1 order (best first) for draw_method rating / random / manual. */
async function seedOrder(
  supabase: Supa,
  t: LadderTournament,
  settings: CourtLadderSettings,
  active: Array<LadderSourceParticipant & { id: string }>,
): Promise<string[]> {
  const manualOrder = ladderSeedOrder(active);
  const method = t.draw_method ?? "rating";
  if (method === "manual") return manualOrder;
  if (method === "random") {
    const rng = mulberry32(ladderRngSeed(t.id, 0));
    const out = [...manualOrder];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  const ids = active.map((p) => p.player_id);
  const [{ data: basics }, ltInfo] = await Promise.all([
    supabase
      .from("public_player_basic")
      .select("id, current_elo, current_elo_doubles")
      .in("id", ids) as unknown as Promise<{
      data: Array<{
        id: string;
        current_elo: number | null;
        current_elo_doubles: number | null;
      }> | null;
    }>,
    loadPlayerLtInfo(supabase, ids),
  ]);
  const basic = new Map((basics ?? []).map((b) => [b.id, b] as const));
  const rating = (id: string): number => {
    const b = basic.get(id);
    const info = ltInfo.get(id);
    // Guests have no PlayTennis Elo — only their LT rating (if linked) means anything.
    if (info?.isGuest) return info.lt?.eloDoubles ?? info.lt?.elo ?? 1000;
    if (settings.seeding_rating === "singles") return b?.current_elo ?? 1000;
    if (settings.seeding_rating === "doubles") return b?.current_elo_doubles ?? 1000;
    return info?.lt?.eloDoubles ?? b?.current_elo_doubles ?? b?.current_elo ?? 1000;
  };
  const position = new Map(manualOrder.map((id, i) => [id, i] as const));
  return [...manualOrder].sort(
    (a, b) => rating(b) - rating(a) || (position.get(a) ?? 0) - (position.get(b) ?? 0),
  );
}

function scheduledAt(
  t: LadderTournament,
  settings: CourtLadderSettings,
  round: number,
): string | null {
  const start = t.start_time ? t.start_time.slice(0, 5) : null;
  const slot = ladderSchedule(settings, start).find((s) => s.round === round);
  if (!slot) return null;
  return fromZonedTime(`${t.starts_on}T${slot.start}:00`, TZ).toISOString();
}

/**
 * Create the next round. Round 1 also fixes the seeds (stored on the
 * participants, used as the last standings tie-break) and starts the
 * tournament; only round 1 sends «new match» notifications — later rounds
 * follow every 15 minutes and are announced on the live page.
 */
export async function generateLadderRound(
  input: unknown,
): Promise<Result<{ round: number; matches: number; rest: number }>> {
  const parsed = GenerateLadderRoundSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const gate = await requireLadderManager(parsed.data.tournament_id);
  if (!gate.ok) return gate;
  const { supabase, t, settings } = gate;
  if (t.status === "finished" || t.status === "cancelled") {
    return { ok: false, error: "tournament_closed" };
  }

  const { participants, rows } = await loadLadderSource(supabase, t.id);
  const view = buildLadderView({
    settings,
    startTime: t.start_time ? t.start_time.slice(0, 5) : null,
    participants,
    rows,
  });
  if (view.nextRound == null) return { ok: false, error: "all_rounds_generated" };
  if (!view.lastRoundComplete) return { ok: false, error: "previous_round_incomplete" };
  const round = view.nextRound;

  const active = participants.filter((p) => p.status === "approved" && !p.withdrawn);
  if (active.length < 4) return { ok: false, error: "not_enough_players" };
  const activeIds = new Set(active.map((p) => p.player_id));
  const order =
    round === 1
      ? await seedOrder(supabase, t, settings, active)
      : view.standings.map((s) => s.player_id).filter((id) => activeIds.has(id));

  const built = buildLadderRound({
    round,
    order,
    previous: ladderMatchesFromRows(rows),
    courts: settings.courts,
    rngSeed: ladderRngSeed(t.id, round),
  });
  if (!built.ok) return { ok: false, error: built.error };

  if (round === 1) {
    const idByPlayer = new Map(active.map((p) => [p.player_id, p.id] as const));
    for (const [i, playerId] of order.entries()) {
      const { error } = await supabase
        .from("tournament_participants")
        .update({ seed: i + 1 } as never)
        .eq("id", idByPlayer.get(playerId)!);
      if (error) return { ok: false, error: error.message };
    }
  }

  const when = scheduledAt(t, settings, round);
  const insertRows = built.draw.matches.map((m) => ({
    tournament_id: t.id,
    round,
    bracket_slot: m.court,
    is_doubles: true,
    p1_id: m.a[0],
    p1_partner_id: m.a[1],
    p2_id: m.b[0],
    p2_partner_id: m.b[1],
    outcome: "pending",
    winner_side: null,
    match_rules: t.match_rules,
    scheduled_at: when,
  }));
  const { data: inserted, error: insErr } = (await supabase
    .from("matches")
    .insert(insertRows as never)
    .select("id, p1_id, p2_id, p1_partner_id, p2_partner_id, stage")) as {
    data: Array<{
      id: string;
      p1_id: string | null;
      p2_id: string | null;
      p1_partner_id: string | null;
      p2_partner_id: string | null;
      stage: string | null;
    }> | null;
    error: { message: string } | null;
  };
  if (insErr) return { ok: false, error: insErr.message };

  if (t.status !== "in_progress") {
    await supabase
      .from("tournaments")
      .update({ status: "in_progress" } as never)
      .eq("id", t.id);
  }

  if (round === 1) {
    await notifyNewTournamentMatches(
      createSupabaseServiceClient(),
      t.id,
      (inserted ?? []).map((r) => ({ ...r, is_doubles: true })),
    );
  }

  revalidatePath(`/me/tournaments/organized/${t.id}`);
  revalidatePath(`/tournaments/${t.id}`);
  return {
    ok: true,
    data: { round, matches: built.draw.matches.length, rest: built.draw.rest.length },
  };
}

/**
 * Delete the latest round with its results so it can be re-generated (e.g.
 * after a late withdrawal). Unrated ladders keep Elo untouched; a rated one
 * is refused while any of the round's matches is scored — reset those
 * scores first so Elo is rolled back by the regular reset flow.
 */
export async function deleteLastLadderRound(
  input: unknown,
): Promise<Result<{ round: number; deleted: number }>> {
  const parsed = DeleteLastLadderRoundSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const gate = await requireLadderManager(parsed.data.tournament_id);
  if (!gate.ok) return gate;
  const { supabase, t } = gate;
  if (t.status === "finished") return { ok: false, error: "tournament_closed" };

  const { rows } = await loadLadderSource(supabase, t.id);
  const lastRound = Math.max(0, ...rows.map((r) => r.round ?? 0));
  if (lastRound === 0) return { ok: false, error: "no_rounds" };
  if (parsed.data.round !== lastRound) return { ok: false, error: "not_last_round" };

  const roundRows = rows.filter((r) => r.round === lastRound);
  const { data: rated } = (await supabase
    .from("tournaments")
    .select("is_rated")
    .eq("id", t.id)
    .maybeSingle()) as { data: { is_rated: boolean | null } | null };
  if (rated?.is_rated !== false && roundRows.some((r) => r.outcome !== "pending")) {
    return { ok: false, error: "round_has_results" };
  }

  const { error } = await supabase
    .from("matches")
    .delete()
    .eq("tournament_id", t.id)
    .eq("round", lastRound);
  if (error) return { ok: false, error: error.message };

  if (lastRound === 1) {
    await supabase
      .from("tournaments")
      .update({ status: "registration" } as never)
      .eq("id", t.id);
  }

  revalidatePath(`/me/tournaments/organized/${t.id}`);
  revalidatePath(`/tournaments/${t.id}`);
  return { ok: true, data: { round: lastRound, deleted: roundRows.length } };
}
