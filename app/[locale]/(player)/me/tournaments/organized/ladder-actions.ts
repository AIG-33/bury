"use server";

import { revalidatePath } from "next/cache";
import { fromZonedTime } from "date-fns-tz";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import {
  countRecipients,
  notifyNewTournamentMatches,
  planTournamentMatchNotifications,
} from "@/lib/notifications/tournament-match";
import {
  DeleteLastLadderRoundSchema,
  GenerateLadderRoundSchema,
  SetLadderSeedOrderSchema,
  SwapLadderPlayerSchema,
  type MatchRules,
  type SeedingMethod,
  type TournamentStatus,
} from "@/lib/tournaments/schema";
import { computeLadderSeeding } from "@/lib/tournaments/court-ladder-seeding-data";
import {
  buildLadderRound,
  ladderMatchesFromRows,
  ladderRngSeed,
  pairHistory,
} from "@/lib/tournaments/court-ladder";
import {
  buildLadderView,
  type LadderView,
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
        "id, round, bracket_slot, p1_id, p1_partner_id, p2_id, p2_partner_id, sets, outcome, winner_side, created_at",
      )
      .eq("tournament_id", tournamentId) as unknown as Promise<{
      data: LadderSourceRow[] | null;
    }>,
  ]);
  return { participants: parts ?? [], rows: rows ?? [] };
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

async function planLadderRound(
  supabase: Parameters<typeof computeLadderSeeding>[0],
  t: LadderTournament,
  settings: CourtLadderSettings,
  source: {
    participants: Array<LadderSourceParticipant & { id: string }>;
    rows: LadderSourceRow[];
    view: LadderView;
    round: number;
  },
) {
  const { participants, rows, view, round } = source;
  const active = participants.filter((p) => p.status === "approved" && !p.withdrawn);
  if (active.length < 4) return { ok: false as const, error: "not_enough_players" };
  const activeIds = new Set(active.map((p) => p.player_id));
  const order =
    round === 1
      ? (
          await computeLadderSeeding(supabase, {
            tournamentId: t.id,
            method: t.draw_method,
            rating: settings.seeding_rating,
            participants: active,
          })
        ).map((e) => e.player_id)
      : view.standings.map((s) => s.player_id).filter((id) => activeIds.has(id));

  const built = buildLadderRound({
    round,
    order,
    previous: ladderMatchesFromRows(rows),
    courts: settings.courts,
    rngSeed: ladderRngSeed(t.id, round),
  });
  if (!built.ok) return { ok: false as const, error: built.error };
  return { ok: true as const, active, order, draw: built.draw };
}

export type LadderFirstRoundPreview = {
  players: number;
  courts: number;
  rest: number;
  /** Resting players have no match yet, so they are not notified. */
  notified: number;
  guests: number;
};

/** Round 1 as it would be created right now; read when the organizer presses the button. */
export async function previewLadderFirstRound(
  input: unknown,
): Promise<Result<LadderFirstRoundPreview>> {
  const parsed = GenerateLadderRoundSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const gate = await requireLadderManager(parsed.data.tournament_id);
  if (!gate.ok) return gate;
  const { supabase, t, settings } = gate;
  const { participants, rows } = await loadLadderSource(supabase, t.id);
  const view = buildLadderView({ settings, startTime: null, participants, rows });
  const plan = await planLadderRound(supabase, t, settings, { participants, rows, view, round: 1 });
  if (!plan.ok) return plan;

  const service = createSupabaseServiceClient();
  const [outbox, { count: guests }] = await Promise.all([
    planTournamentMatchNotifications(
      service,
      t.id,
      plan.draw.matches.map((m) => ({
        id: crypto.randomUUID(),
        p1_id: m.a[0],
        p1_partner_id: m.a[1],
        p2_id: m.b[0],
        p2_partner_id: m.b[1],
        is_doubles: true,
        stage: null,
      })),
    ),
    service
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .in(
        "id",
        plan.active.map((p) => p.player_id),
      )
      .eq("is_guest", true) as unknown as Promise<{ count: number | null }>,
  ]);
  return {
    ok: true,
    data: {
      players: plan.active.length,
      courts: plan.draw.matches.length,
      rest: plan.draw.rest.length,
      notified: countRecipients(outbox),
      guests: guests ?? 0,
    },
  };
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

  const plan = await planLadderRound(supabase, t, settings, { participants, rows, view, round });
  if (!plan.ok) return plan;
  const { active, order, draw } = plan;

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
  const insertRows = draw.matches.map((m) => ({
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
    error: { message: string; code?: string } | null;
  };
  // Unique (tournament, round, court): a double tap / second admin lost the race.
  if (insErr?.code === "23505") return { ok: false, error: "round_already_generated" };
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
    data: { round, matches: draw.matches.length, rest: draw.rest.length },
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

/**
 * Manual round-1 seeding: store `order` (every active player, best first)
 * as participant seeds. Only before round 1 and only for draw_method manual.
 */
export async function setLadderSeedOrder(input: unknown): Promise<Result<{ players: number }>> {
  const parsed = SetLadderSeedOrderSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const gate = await requireLadderManager(parsed.data.tournament_id);
  if (!gate.ok) return gate;
  const { supabase, t } = gate;
  if ((t.draw_method ?? "rating") !== "manual") return { ok: false, error: "seeding_not_manual" };

  const { participants, rows } = await loadLadderSource(supabase, t.id);
  if (rows.length > 0) return { ok: false, error: "ladder_already_started" };
  const active = participants.filter((p) => p.status === "approved" && !p.withdrawn);
  const order = parsed.data.order;
  const activeIds = new Set(active.map((p) => p.player_id));
  if (order.length !== activeIds.size || new Set(order).size !== order.length) {
    return { ok: false, error: "invalid" };
  }
  if (!order.every((id) => activeIds.has(id))) return { ok: false, error: "invalid" };

  const idByPlayer = new Map(active.map((p) => [p.player_id, p.id] as const));
  for (const [i, playerId] of order.entries()) {
    const { error } = await supabase
      .from("tournament_participants")
      .update({ seed: i + 1 } as never)
      .eq("id", idByPlayer.get(playerId)!);
    if (error) return { ok: false, error: error.message };
  }
  revalidatePath(`/me/tournaments/organized/${t.id}`);
  revalidatePath(`/tournaments/${t.id}`);
  revalidatePath(`/m/tournaments/${t.id}`);
  return { ok: true, data: { players: order.length } };
}

type Side = "p1_id" | "p1_partner_id" | "p2_id" | "p2_partner_id";
const SIDES: Side[] = ["p1_id", "p1_partner_id", "p2_id", "p2_partner_id"];
const sideOf = (r: LadderSourceRow, playerId: string): Side | null =>
  SIDES.find((s) => r[s] === playerId) ?? null;

/**
 * Edit the pairs of the current round before it is played: swap two players
 * (same match or two matches) or put a resting / late / substitute player in
 * someone's place. Only unscored matches of the latest round; the caller's
 * view must still be current (`player_id` where they saw it) so a repeated
 * submit can't swap the players back.
 */
export async function swapLadderPlayer(
  input: unknown,
): Promise<Result<{ mode: "swap" | "replace"; repeat: boolean }>> {
  const parsed = SwapLadderPlayerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const gate = await requireLadderManager(v.tournament_id);
  if (!gate.ok) return gate;
  const { supabase, t } = gate;
  if (t.status === "finished" || t.status === "cancelled") {
    return { ok: false, error: "tournament_closed" };
  }

  const { participants, rows } = await loadLadderSource(supabase, t.id);
  const lastRound = Math.max(0, ...rows.map((r) => r.round ?? 0));
  const match = rows.find((r) => r.id === v.match_id);
  if (!match || match.round !== lastRound) return { ok: false, error: "ladder_swap_not_current" };
  if (match.outcome !== "pending") return { ok: false, error: "ladder_swap_scored" };
  const from = sideOf(match, v.player_id);
  if (!from) return { ok: false, error: "ladder_swap_stale" };

  const other = rows.find((r) => r.round === lastRound && sideOf(r, v.replacement_id) != null);
  const patches: Array<{ id: string; patch: Partial<Record<Side, string>> }> = [];
  if (other) {
    if (other.outcome !== "pending") return { ok: false, error: "ladder_swap_scored" };
    const to = sideOf(other, v.replacement_id)!;
    if (other.id === match.id) {
      patches.push({ id: match.id, patch: { [from]: v.replacement_id, [to]: v.player_id } });
    } else {
      patches.push({ id: match.id, patch: { [from]: v.replacement_id } });
      patches.push({ id: other.id, patch: { [to]: v.player_id } });
    }
  } else {
    const p = participants.find((x) => x.player_id === v.replacement_id);
    if (!p || p.status !== "approved" || p.withdrawn) {
      return { ok: false, error: "ladder_swap_not_participant" };
    }
    patches.push({ id: match.id, patch: { [from]: v.replacement_id } });
  }

  const done: typeof patches = [];
  for (const x of patches) {
    const { data, error } = (await supabase
      .from("matches")
      .update(x.patch as never)
      .eq("id", x.id)
      .eq("outcome", "pending")
      .select("id")) as { data: Array<{ id: string }> | null; error: { message: string } | null };
    if (error || !data || data.length === 0) {
      for (const d of done) {
        const back = rows.find((r) => r.id === d.id)!;
        const undo = Object.fromEntries(Object.keys(d.patch).map((k) => [k, back[k as Side]]));
        await supabase
          .from("matches")
          .update(undo as never)
          .eq("id", d.id);
      }
      return { ok: false, error: error?.message ?? "ladder_swap_scored" };
    }
    done.push(x);
  }

  const after = rows
    .filter((r) => r.round === lastRound)
    .map((r) => {
      const own = patches.filter((x) => x.id === r.id).map((x) => x.patch);
      return Object.assign({ ...r }, ...own) as LadderSourceRow;
    });
  const history = pairHistory(
    ladderMatchesFromRows(rows.filter((r) => (r.round ?? 0) < lastRound)),
  );
  const repeat = after
    .filter((r) => patches.some((x) => x.id === r.id))
    .some(
      (r) =>
        (r.p1_id && r.p1_partner_id && history.partners(r.p1_id, r.p1_partner_id) > 0) ||
        (r.p2_id && r.p2_partner_id && history.partners(r.p2_id, r.p2_partner_id) > 0),
    );

  revalidatePath(`/me/tournaments/organized/${t.id}`);
  revalidatePath(`/tournaments/${t.id}`);
  revalidatePath(`/m/tournaments/${t.id}`);
  return { ok: true, data: { mode: other ? "swap" : "replace", repeat: Boolean(repeat) } };
}
