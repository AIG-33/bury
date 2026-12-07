import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { parseLiveRows } from "@/lib/matches/live-score-query";
import {
  LIVE_SCORE_COLUMNS,
  type LiveScoreRow,
  type LiveScoreState,
  type LiveStatus,
} from "@/lib/validators/live-score";

/** match_live_scores / live_score_* are not in the generated Database types yet. */
type LooseSupabase = SupabaseClient;

export type LiveCommitAction =
  | "start"
  | "game"
  | "tiebreak"
  | "undo"
  | "finish"
  | "approve"
  | "cancel";

export type LiveCommitResult =
  | { ok: true; row: LiveScoreRow }
  | { ok: false; error: "conflict"; row: LiveScoreRow | null }
  | { ok: false; error: "db_error"; message: string };

/**
 * Compare-and-swap through live_score_commit (one transaction: row + audit
 * event). `expectedVersion` 0 = create. Service role only — callers check
 * the scoring right first.
 */
export async function commitLiveScore(args: {
  matchId: string | null;
  externalMatchId: string | null;
  actorId: string;
  expectedVersion: number;
  action: LiveCommitAction;
  payload: Record<string, unknown>;
  state: LiveScoreState;
  status: LiveStatus;
  service?: LooseSupabase;
}): Promise<LiveCommitResult> {
  const service: LooseSupabase =
    args.service ?? (createSupabaseServiceClient() as unknown as LooseSupabase);
  const { data, error } = (await service.rpc("live_score_commit", {
    p_match_id: args.matchId,
    p_external_match_id: args.externalMatchId,
    p_actor: args.actorId,
    p_expected_version: args.expectedVersion,
    p_action: args.action,
    p_payload: args.payload,
    p_state: args.state,
    p_status: args.status,
  })) as {
    data: { ok: boolean; conflict: boolean; row: unknown } | null;
    error: { message: string } | null;
  };
  if (error || !data) return { ok: false, error: "db_error", message: error?.message ?? "empty" };
  const row = parseLiveRows(data.row ? [data.row] : [])[0] ?? null;
  if (data.ok && row) return { ok: true, row };
  if (data.conflict) return { ok: false, error: "conflict", row };
  return { ok: false, error: "db_error", message: "unexpected_row" };
}

/**
 * Drop an active live score of our match (result disputed / cleared): the
 * card must not keep showing a score that is no longer pending. Best-effort.
 */
export async function abandonLiveScoreOfMatch(
  service: LooseSupabase,
  matchId: string,
  actorId: string,
): Promise<void> {
  const { data } = await service
    .from("match_live_scores")
    .select(LIVE_SCORE_COLUMNS)
    .eq("match_id", matchId)
    .maybeSingle();
  const row = parseLiveRows(data ? [data] : [])[0];
  if (!row || row.status === "abandoned") return;
  const res = await commitLiveScore({
    matchId,
    externalMatchId: null,
    actorId,
    expectedVersion: row.version,
    action: "cancel",
    payload: { reason: "result_cleared" },
    state: row.state,
    status: "abandoned",
    service,
  });
  if (!res.ok) console.warn("[live-score] abandon failed", { matchId, error: res.error });
}
