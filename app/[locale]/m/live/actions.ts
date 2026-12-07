"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { notifyUser } from "@/lib/notifications/notify";
import {
  confirmFriendlyResult,
  disputeFriendlyResult,
} from "@/app/[locale]/(player)/me/matches/actions";
import { setMatchScore } from "@/app/[locale]/(player)/me/tournaments/organized/actions";
import {
  LIVE_FORMAT_PRESETS,
  applyLiveAction,
  initialLiveState,
  liveResultSets,
  liveResultWinner,
  liveScoreText,
  overlayFromRow,
  type LiveOverlay,
} from "@/lib/matches/live-score";
import {
  loadLiveRole,
  loadLiveRow,
  loadLiveSubject,
  type LiveRole,
  type LiveSubject,
} from "@/lib/matches/live-score-query";
import { commitLiveScore } from "@/lib/matches/live-score-write";
import { LiveScoreActionSchema, type LiveScoreRow } from "@/lib/validators/live-score";

// =============================================================================
// Live score (sets/games) for the players of a match — see
// lib/matches/live-score.ts for the rules and the migration
// 20261207130000_match_live_scores.sql for the data model.
//
//   start   → a live row (format from the tournament rules or the picked preset)
//   score   → +1 game / tie-break points / undo; compare-and-swap on `version`
//             so two participants never double-count the same game
//   finish  → friendly: the usual «report → opponent confirms» (sets written,
//             reporter's side pre-confirmed, opponent notified);
//             tournament: organizer → official result right away (setMatchScore),
//             player → organizers notified to approve it;
//             Liga Tennisa: overlay only, the LT sync brings the real score
//   cancel  → live scoring dropped (overlay hidden), the match is untouched
// =============================================================================

const PresetSchema = z.enum(
  Object.keys(LIVE_FORMAT_PRESETS) as [keyof typeof LIVE_FORMAT_PRESETS, ...Array<keyof typeof LIVE_FORMAT_PRESETS>],
);

const SubjectSchema = z.object({ subject_id: z.string().uuid() });
const StartSchema = SubjectSchema.extend({ preset: PresetSchema.optional() });
const VersionedSchema = SubjectSchema.extend({ expected_version: z.number().int().min(1) });
const ScoreSchema = VersionedSchema.extend({ action: LiveScoreActionSchema });

export type LiveActionError =
  | "not_authenticated"
  | "invalid_payload"
  | "not_found"
  | "not_authorized"
  | "wrong_state"
  | "conflict"
  | "winner_unknown"
  | "match_complete"
  | "nothing_to_undo"
  | "invalid_tiebreak"
  | "db_error";

export type LiveActionResult =
  | { ok: true; data: LiveOverlay }
  | { ok: false; error: LiveActionError; current?: LiveOverlay | null; message?: string };

type Ctx = {
  userId: string;
  subject: LiveSubject;
  role: LiveRole;
  row: LiveScoreRow | null;
};

async function context(subjectId: string): Promise<Ctx | { ok: false; error: LiveActionError }> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "not_authenticated" };
  const subject = await loadLiveSubject(subjectId);
  if (!subject) return { ok: false, error: "not_found" };
  const role = await loadLiveRole(supabase, subject);
  if (!role) return { ok: false, error: "not_authorized" };
  const row = await loadLiveRow(subject.id);
  return { userId: user.id, subject, role, row };
}

const isCtx = (c: Ctx | { ok: false; error: LiveActionError }): c is Ctx => !("ok" in c);

const current = (row: LiveScoreRow | null) => (row ? overlayFromRow(row) : null);

export async function startLiveScore(input: unknown): Promise<LiveActionResult> {
  const parsed = StartSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_payload" };
  const ctx = await context(parsed.data.subject_id);
  if (!isCtx(ctx)) return ctx;
  const { subject, row } = ctx;
  if (!subject.playable || subject.resultState !== "none") return { ok: false, error: "wrong_state" };
  if (row && row.status !== "abandoned") return { ok: true, data: overlayFromRow(row) };

  const format = subject.format ?? LIVE_FORMAT_PRESETS[parsed.data.preset ?? "three_sets"];
  const res = await commitLiveScore({
    matchId: subject.matchId,
    externalMatchId: subject.externalMatchId,
    actorId: ctx.userId,
    expectedVersion: row?.version ?? 0,
    action: "start",
    payload: { format },
    state: initialLiveState(format),
    status: "live",
  });
  if (!res.ok) {
    if (res.error === "conflict") return { ok: false, error: "conflict", current: current(res.row) };
    return { ok: false, error: "db_error", message: res.message };
  }
  return { ok: true, data: overlayFromRow(res.row) };
}

export async function scoreLive(input: unknown): Promise<LiveActionResult> {
  const parsed = ScoreSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_payload" };
  const ctx = await context(parsed.data.subject_id);
  if (!isCtx(ctx)) return ctx;
  const { subject, row } = ctx;
  if (!row || row.status !== "live" || subject.resultState !== "none") {
    return { ok: false, error: "wrong_state", current: current(row) };
  }
  if (row.version !== parsed.data.expected_version) {
    return { ok: false, error: "conflict", current: overlayFromRow(row) };
  }
  const next = applyLiveAction(row.state, parsed.data.action);
  if (!next.ok) return { ok: false, error: next.error, current: overlayFromRow(row) };
  const res = await commitLiveScore({
    matchId: subject.matchId,
    externalMatchId: subject.externalMatchId,
    actorId: ctx.userId,
    expectedVersion: row.version,
    action: parsed.data.action.type,
    payload: parsed.data.action,
    state: next.state,
    status: "live",
  });
  if (!res.ok) {
    if (res.error === "conflict") return { ok: false, error: "conflict", current: current(res.row) };
    return { ok: false, error: "db_error", message: res.message };
  }
  return { ok: true, data: overlayFromRow(res.row) };
}

export async function cancelLiveScore(input: unknown): Promise<LiveActionResult> {
  const parsed = VersionedSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_payload" };
  const ctx = await context(parsed.data.subject_id);
  if (!isCtx(ctx)) return ctx;
  const { subject, row } = ctx;
  if (!row || row.status !== "live") return { ok: false, error: "wrong_state", current: current(row) };
  const res = await commitLiveScore({
    matchId: subject.matchId,
    externalMatchId: subject.externalMatchId,
    actorId: ctx.userId,
    expectedVersion: parsed.data.expected_version,
    action: "cancel",
    payload: {},
    state: row.state,
    status: "abandoned",
  });
  if (!res.ok) {
    if (res.error === "conflict") return { ok: false, error: "conflict", current: current(res.row) };
    return { ok: false, error: "db_error", message: res.message };
  }
  return { ok: true, data: overlayFromRow(res.row) };
}

function sideNames(subject: LiveSubject, side: 0 | 1): string {
  return subject.sides[side].map((p) => p.name ?? "—").join(" / ");
}

async function actorName(userId: string): Promise<string> {
  const service = createSupabaseServiceClient();
  const { data } = (await service
    .from("public_player_basic")
    .select("display_name")
    .eq("id", userId)
    .maybeSingle()) as { data: { display_name: string | null } | null };
  return data?.display_name ?? "—";
}

export async function finishLiveScore(input: unknown): Promise<LiveActionResult> {
  const parsed = VersionedSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_payload" };
  const ctx = await context(parsed.data.subject_id);
  if (!isCtx(ctx)) return ctx;
  const { subject, row, role, userId } = ctx;
  if (!row || subject.resultState !== "none") {
    return { ok: false, error: "wrong_state", current: current(row) };
  }
  const isTournament = subject.kind === "match" && subject.tournament != null;
  const manages = role === "organizer" || role === "admin";
  // A finished tournament score waits for the organizer's approval; anything
  // else finishes only from live.
  const approving = row.status === "finished" && isTournament && manages;
  if (row.status !== "live" && !approving) {
    return { ok: false, error: "wrong_state", current: overlayFromRow(row) };
  }
  if (row.version !== parsed.data.expected_version) {
    return { ok: false, error: "conflict", current: overlayFromRow(row) };
  }
  const winner = liveResultWinner(row.state);
  if (!winner) return { ok: false, error: "winner_unknown", current: overlayFromRow(row) };
  const sets = liveResultSets(row.state);
  const service = createSupabaseServiceClient();

  if (subject.kind === "match" && !isTournament) {
    if (role !== "side1" && role !== "side2") return { ok: false, error: "not_authorized" };
    const { data: updated, error } = (await service
      .from("matches")
      .update({
        sets: sets.map((s) => ({
          p1_games: s.p1,
          p2_games: s.p2,
          tiebreak_p1: s.tb_p1 ?? null,
          tiebreak_p2: s.tb_p2 ?? null,
        })),
        winner_side: winner === 1 ? "p1" : "p2",
        played_at: new Date().toISOString(),
        confirmed_by_p1: role === "side1",
        confirmed_by_p2: role === "side2",
      } as never)
      .eq("id", subject.id)
      .eq("outcome", "scheduled")
      .is("sets", null)
      .select("id")) as { data: Array<{ id: string }> | null; error: { message: string } | null };
    if (error) return { ok: false, error: "db_error", message: error.message };
    if (!updated || updated.length === 0) return { ok: false, error: "wrong_state" };
  } else if (isTournament && manages) {
    const official = await setMatchScore({
      match_id: subject.id,
      outcome: "completed",
      sets: sets.map((s) => ({ p1: s.p1, p2: s.p2, tb_p1: s.tb_p1 ?? null, tb_p2: s.tb_p2 ?? null })),
    });
    if (!official.ok) return { ok: false, error: "db_error", message: official.error };
  }

  const res = await commitLiveScore({
    matchId: subject.matchId,
    externalMatchId: subject.externalMatchId,
    actorId: userId,
    expectedVersion: row.version,
    action: approving || (isTournament && manages) ? "approve" : "finish",
    payload: { sets, winner },
    state: row.state,
    status: "finished",
  });
  if (!res.ok) {
    if (res.error === "conflict") return { ok: false, error: "conflict", current: current(res.row) };
    return { ok: false, error: "db_error", message: res.message };
  }

  // Who has to act next: the opposing side of a friendly, the organizers of
  // a tournament match finished by a player.
  const by = await actorName(userId);
  if (subject.kind === "match" && !isTournament) {
    const otherSide: 1 | 2 = role === "side1" ? 2 : 1;
    for (const p of subject.sides[otherSide - 1]) {
      if (!p.id) continue;
      await notifyUser(service, {
        recipientId: p.id,
        template: "match_result_reported",
        payload: { match_id: subject.id, opponent_name: by, score: liveScoreText(row.state, otherSide) },
        linkUrl: `/m/live/${subject.id}`,
      });
    }
    revalidatePath("/me/matches");
  } else if (isTournament && !manages && subject.tournament) {
    const { data: t } = (await service
      .from("tournaments")
      .select("owner_id")
      .eq("id", subject.tournament.id)
      .maybeSingle()) as { data: { owner_id: string } | null };
    const { data: admins } = (await service
      .from("tournament_admins")
      .select("player_id")
      .eq("tournament_id", subject.tournament.id)) as { data: Array<{ player_id: string }> | null };
    const recipients = new Set([t?.owner_id, ...(admins ?? []).map((a) => a.player_id)]);
    for (const id of recipients) {
      if (!id) continue;
      await notifyUser(service, {
        recipientId: id,
        template: "match_result_reported",
        payload: {
          match_id: subject.id,
          opponent_name: by,
          score: liveScoreText(row.state),
          match_name: `${sideNames(subject, 0)} — ${sideNames(subject, 1)}`,
          tournament_name: subject.tournament.name ?? "",
        },
        linkUrl: `/m/live/${subject.id}`,
      });
    }
  }
  return { ok: true, data: overlayFromRow(res.row) };
}

export type LiveConfirmResult =
  | { ok: true; data: { eloDelta: number | null } }
  | { ok: false; error: string };

/** Friendly finished in live scoring: the opposing side confirms (Elo moves). */
export async function confirmLiveResult(input: unknown): Promise<LiveConfirmResult> {
  const parsed = SubjectSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_payload" };
  const res = await confirmFriendlyResult(parsed.data.subject_id);
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, data: { eloDelta: res.eloDelta } };
}

/** …or disputes it: the score is cleared and the match is back to «scheduled». */
export async function disputeLiveResult(
  input: unknown,
): Promise<{ ok: true; data: null } | { ok: false; error: string }> {
  const parsed = SubjectSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_payload" };
  const res = await disputeFriendlyResult(parsed.data.subject_id);
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, data: null };
}

// -----------------------------------------------------------------------------
// «Записать счёт» → «Играем сейчас»: a new friendly scored live from the start
// -----------------------------------------------------------------------------

const StartFriendlySchema = z.object({
  opponent_id: z.string().uuid(),
  preset: PresetSchema.default("three_sets"),
});

export async function startLiveFriendly(
  input: unknown,
): Promise<{ ok: true; data: { subject_id: string } } | { ok: false; error: LiveActionError }> {
  const parsed = StartFriendlySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_payload" };
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "not_authenticated" };
  if (parsed.data.opponent_id === user.id) return { ok: false, error: "invalid_payload" };

  const { data: opp } = (await supabase
    .from("profiles")
    .select("id")
    .eq("id", parsed.data.opponent_id)
    .maybeSingle()) as { data: { id: string } | null };
  if (!opp) return { ok: false, error: "not_found" };

  const service = createSupabaseServiceClient();
  const { data: inserted, error } = (await service
    .from("matches")
    .insert({
      p1_id: user.id,
      p2_id: parsed.data.opponent_id,
      is_doubles: false,
      outcome: "scheduled",
      scheduled_at: new Date().toISOString(),
      confirmed_by_p1: false,
      confirmed_by_p2: false,
    } as never)
    .select("id")
    .single()) as { data: { id: string } | null; error: { message: string } | null };
  if (error || !inserted) return { ok: false, error: "db_error" };

  const format = LIVE_FORMAT_PRESETS[parsed.data.preset];
  const res = await commitLiveScore({
    matchId: inserted.id,
    externalMatchId: null,
    actorId: user.id,
    expectedVersion: 0,
    action: "start",
    payload: { format },
    state: initialLiveState(format),
    status: "live",
    service,
  });
  if (!res.ok) return { ok: false, error: "db_error" };
  revalidatePath("/me/matches");
  return { ok: true, data: { subject_id: inserted.id } };
}
