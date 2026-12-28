import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createSupabaseAnonClient } from "@/lib/supabase/anon";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { MatchRulesSchema } from "@/lib/tournaments/schema";
import { formatFromMatchRules, overlayFromRow, type LiveOverlay } from "@/lib/matches/live-score";
import {
  LIVE_SCORE_COLUMNS,
  LiveScoreRowSchema,
  type LiveFormat,
  type LiveScoreRow,
} from "@/lib/validators/live-score";

/** match_live_scores / live_score_* are not in the generated Database types yet. */
type LooseSupabase = SupabaseClient;

const BATCH = 150;

export function parseLiveRows(data: unknown[] | null | undefined): LiveScoreRow[] {
  const out: LiveScoreRow[] = [];
  for (const raw of data ?? []) {
    const parsed = LiveScoreRowSchema.safeParse(raw);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

/**
 * Live scores (live or finished, not abandoned) of the given feed / match ids
 * — `subject_id` = matches.id or external_matches.id. Anonymous client: RLS
 * returns exactly what a guest may see. Pages of one tournament or match pass
 * "viewer": live scores of a closed tournament are for those who can open it.
 */
export async function loadLiveOverlays(
  ids: readonly string[],
  as: "guest" | "viewer" = "guest",
): Promise<Record<string, LiveOverlay>> {
  const unique = [...new Set(ids)].filter((id) => z.string().uuid().safeParse(id).success);
  if (unique.length === 0) return {};
  const supabase =
    as === "viewer" ? await createSupabaseServerClient() : createSupabaseAnonClient();
  const results = await Promise.all(
    Array.from(
      { length: Math.ceil(unique.length / BATCH) },
      (_, i) =>
        supabase
          .from("match_live_scores" as never)
          .select(LIVE_SCORE_COLUMNS)
          .in("subject_id", unique.slice(i * BATCH, (i + 1) * BATCH))
          .in("status", ["live", "finished"]) as unknown as Promise<{
          data: unknown[] | null;
          error: { message: string } | null;
        }>,
    ),
  );
  const out: Record<string, LiveOverlay> = {};
  for (const r of results) {
    if (r.error) {
      console.warn("[live-score] overlay load failed", { message: r.error.message });
      continue;
    }
    for (const row of parseLiveRows(r.data)) out[row.subject_id] = overlayFromRow(row);
  }
  return out;
}

/** Feed rows with their live score (upcoming rows only — played ones have the result). */
export async function withLiveOverlays<
  T extends { id: string; status: string; live?: LiveOverlay | null },
>(matches: T[]): Promise<T[]> {
  const ids = matches.filter((m) => m.status === "upcoming").map((m) => m.id);
  if (ids.length === 0) return matches;
  const overlays = await loadLiveOverlays(ids);
  return matches.map((m) => (overlays[m.id] ? { ...m, live: overlays[m.id] } : m));
}

// -----------------------------------------------------------------------------
// The match behind a live score (scoring screen + server actions)
// -----------------------------------------------------------------------------

export type LiveRole = "side1" | "side2" | "organizer" | "admin";

export type LivePerson = { id: string | null; name: string | null; avatarUrl: string | null };

/**
 * none — nothing recorded yet (live scoring possible);
 * awaiting_confirmation — a friendly result reported by one side;
 * final — the official result is in (our match completed / LT score synced).
 */
export type LiveResultState = "none" | "awaiting_confirmation" | "final";

export type LiveSubject = {
  id: string;
  kind: "match" | "external";
  matchId: string | null;
  externalMatchId: string | null;
  sides: [LivePerson[], LivePerson[]];
  isDoubles: boolean;
  tournament: { id: string; name: string | null; href: string } | null;
  /** Rules of the tournament; null → the scorer picks a preset. */
  format: LiveFormat | null;
  resultState: LiveResultState;
  /** Friendly awaiting confirmation: the side that reported it. */
  reportedBy: 1 | 2 | null;
  /** Both players known and the match not cancelled / proposed. */
  playable: boolean;
  scheduledAt: string | null;
};

const MatchRow = z.object({
  id: z.string().uuid(),
  tournament_id: z.string().uuid().nullable(),
  outcome: z.string(),
  sets: z.array(z.unknown()).nullable().catch(null),
  winner_side: z.enum(["p1", "p2"]).nullable(),
  is_doubles: z.boolean(),
  p1_id: z.string().uuid().nullable(),
  p1_partner_id: z.string().uuid().nullable(),
  p2_id: z.string().uuid().nullable(),
  p2_partner_id: z.string().uuid().nullable(),
  scheduled_at: z.string().nullable(),
  played_at: z.string().nullable(),
  confirmed_by_p1: z.boolean(),
  confirmed_by_p2: z.boolean(),
  tournaments: z
    .object({ name: z.string().nullable(), match_rules: z.unknown() })
    .nullable()
    .optional(),
});

const ExternalRow = z.object({
  id: z.string().uuid(),
  winner_side: z.number().int().nullable(),
  score: z
    .object({ sets: z.array(z.unknown()).optional(), walkover: z.boolean().optional() })
    .passthrough()
    .nullable()
    .catch(null),
  played_at: z.string().nullable(),
  side1_player1_id: z.string().uuid().nullable(),
  side1_player2_id: z.string().uuid().nullable(),
  side2_player1_id: z.string().uuid().nullable(),
  side2_player2_id: z.string().uuid().nullable(),
  external_tournaments: z
    .object({ name: z.string().nullable(), external_id: z.string() })
    .nullable()
    .optional(),
});

/** Service client: the caller decides what to reveal (role / RLS-visible live row). */
export async function loadLiveSubject(id: string): Promise<LiveSubject | null> {
  if (!z.string().uuid().safeParse(id).success) return null;
  const service: LooseSupabase = createSupabaseServiceClient() as unknown as LooseSupabase;

  const { data: mRaw } = await service
    .from("matches")
    .select(
      "id, tournament_id, outcome, sets, winner_side, is_doubles, p1_id, p1_partner_id, p2_id, " +
        "p2_partner_id, scheduled_at, played_at, confirmed_by_p1, confirmed_by_p2, " +
        "tournaments(name, match_rules)",
    )
    .eq("id", id)
    .maybeSingle();
  const m = mRaw ? MatchRow.safeParse(mRaw) : null;
  if (m?.success) {
    const r = m.data;
    const ids = [r.p1_id, r.p1_partner_id, r.p2_id, r.p2_partner_id].filter(
      (x): x is string => x != null,
    );
    const { data: people } = (await service
      .from("public_player_basic")
      .select("id, display_name, avatar_url")
      .in("id", ids)) as {
      data: Array<{ id: string; display_name: string | null; avatar_url: string | null }> | null;
    };
    const byId = new Map((people ?? []).map((p) => [p.id, p]));
    const person = (pid: string | null): LivePerson[] =>
      pid
        ? [
            {
              id: pid,
              name: byId.get(pid)?.display_name ?? null,
              avatarUrl: byId.get(pid)?.avatar_url ?? null,
            },
          ]
        : [];
    const hasSets = (r.sets?.length ?? 0) > 0;
    const pending = r.outcome === "pending" || r.outcome === "scheduled";
    const resultState: LiveResultState = !pending
      ? "final"
      : hasSets && r.winner_side
        ? r.tournament_id
          ? "final"
          : "awaiting_confirmation"
        : "none";
    const rules = r.tournament_id ? MatchRulesSchema.safeParse(r.tournaments?.match_rules) : null;
    return {
      id: r.id,
      kind: "match",
      matchId: r.id,
      externalMatchId: null,
      sides: [
        [...person(r.p1_id), ...person(r.p1_partner_id)],
        [...person(r.p2_id), ...person(r.p2_partner_id)],
      ],
      isDoubles: r.is_doubles,
      tournament: r.tournament_id
        ? {
            id: r.tournament_id,
            name: r.tournaments?.name ?? null,
            href: `/tournaments/${r.tournament_id}`,
          }
        : null,
      format: r.tournament_id ? formatFromMatchRules(rules?.success ? rules.data : null) : null,
      resultState,
      reportedBy:
        resultState === "awaiting_confirmation"
          ? r.confirmed_by_p1 && !r.confirmed_by_p2
            ? 1
            : r.confirmed_by_p2 && !r.confirmed_by_p1
              ? 2
              : null
          : null,
      playable: pending && r.p1_id != null && r.p2_id != null,
      scheduledAt: r.played_at ?? r.scheduled_at,
    };
  }

  const { data: eRaw } = await service
    .from("external_matches")
    .select(
      "id, winner_side, score, played_at, side1_player1_id, side1_player2_id, side2_player1_id, " +
        "side2_player2_id, external_tournaments(name, external_id)",
    )
    .eq("id", id)
    .maybeSingle();
  const e = eRaw ? ExternalRow.safeParse(eRaw) : null;
  if (!e?.success) return null;
  const r = e.data;
  const xIds = [
    r.side1_player1_id,
    r.side1_player2_id,
    r.side2_player1_id,
    r.side2_player2_id,
  ].filter((x): x is string => x != null);
  const { data: xs } = (await service
    .from("external_players")
    .select("id, source, external_id, display_name")
    .in("id", xIds)) as {
    data: Array<{
      id: string;
      source: string;
      external_id: string;
      display_name: string | null;
    }> | null;
  };
  const { data: links } = (await service
    .from("external_ratings")
    .select("player_id, source, external_id")
    .in(
      "external_id",
      (xs ?? []).map((x) => x.external_id),
    )) as { data: Array<{ player_id: string | null; source: string; external_id: string }> | null };
  const linkOf = new Map(
    (links ?? []).map((l) => [`${l.source}:${l.external_id}`, l.player_id] as const),
  );
  const ourIds = [...linkOf.values()].filter((x): x is string => x != null);
  const { data: ours } = (await service
    .from("public_player_basic")
    .select("id, avatar_url")
    .in("id", ourIds.length > 0 ? ourIds : ["00000000-0000-0000-0000-000000000000"])) as {
    data: Array<{ id: string; avatar_url: string | null }> | null;
  };
  const avatarOf = new Map((ours ?? []).map((p) => [p.id, p.avatar_url]));
  const xById = new Map((xs ?? []).map((x) => [x.id, x]));
  const person = (xid: string | null): LivePerson[] => {
    const x = xid ? xById.get(xid) : null;
    if (!x) return [];
    const our = linkOf.get(`${x.source}:${x.external_id}`) ?? null;
    return [{ id: our, name: x.display_name, avatarUrl: our ? (avatarOf.get(our) ?? null) : null }];
  };
  const hasResult =
    r.winner_side != null || r.score?.walkover === true || (r.score?.sets?.length ?? 0) > 0;
  const et = r.external_tournaments ?? null;
  return {
    id: r.id,
    kind: "external",
    matchId: null,
    externalMatchId: r.id,
    sides: [
      [...person(r.side1_player1_id), ...person(r.side1_player2_id)],
      [...person(r.side2_player1_id), ...person(r.side2_player2_id)],
    ],
    isDoubles: r.side1_player2_id != null || r.side2_player2_id != null,
    tournament: et
      ? {
          id: et.external_id,
          name: et.name,
          href: `/tournaments/lt/${encodeURIComponent(et.external_id)}`,
        }
      : null,
    format: null,
    resultState: hasResult ? "final" : "none",
    reportedBy: null,
    playable: !hasResult && r.side1_player1_id != null && r.side2_player1_id != null,
    scheduledAt: r.played_at,
  };
}

/** The caller's scoring right (SQL live_score_role, evaluated with their session). */
export async function loadLiveRole(
  /** The caller's session client (any Supabase client typing). */
  userClient: { rpc: unknown },
  subject: Pick<LiveSubject, "matchId" | "externalMatchId">,
): Promise<LiveRole | null> {
  const { data, error } = (await (userClient as unknown as LooseSupabase).rpc("live_score_role", {
    _match_id: subject.matchId,
    _external_match_id: subject.externalMatchId,
  })) as { data: unknown; error: { message: string } | null };
  if (error) {
    console.warn("[live-score] role check failed", { message: error.message });
    return null;
  }
  return data === "side1" || data === "side2" || data === "organizer" || data === "admin"
    ? data
    : null;
}

/** Current row with the service client (any status). */
export async function loadLiveRow(subjectId: string): Promise<LiveScoreRow | null> {
  const service: LooseSupabase = createSupabaseServiceClient() as unknown as LooseSupabase;
  const { data } = await service
    .from("match_live_scores")
    .select(LIVE_SCORE_COLUMNS)
    .eq("subject_id", subjectId)
    .maybeSingle();
  return parseLiveRows(data ? [data] : [])[0] ?? null;
}
