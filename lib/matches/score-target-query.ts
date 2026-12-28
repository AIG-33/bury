import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { fromZonedTime } from "date-fns-tz";
import {
  FEED_TZ,
  MATCH_FEED_COLUMNS,
  addDaysIso,
  feedToday,
  parseFeedRows,
} from "@/lib/matches/feed";
import { UPCOMING_GRACE_MS, myUpcomingFromFeed } from "@/lib/matches/home";
import { LIVE_STALE_MS } from "@/lib/matches/live-score";
import { playerFeedOrFilter } from "@/lib/matches/player-search";
import type { ScoreCandidate } from "@/lib/matches/score-target";

/** The caller's session client; embedded relations are parsed with Zod below. */
type LooseSupabase = SupabaseClient;

const OPEN_LIMIT = 60;
const LT_LIMIT = 8;
/** An agreed friendly without a date stops being offered after this. */
const UNDATED_FRIENDLY_MS = 14 * 24 * 3600_000;

const OpenMatchRow = z.object({
  id: z.string(),
  p1_id: z.string().nullable(),
  p1_partner_id: z.string().nullable(),
  p2_id: z.string().nullable(),
  p2_partner_id: z.string().nullable(),
  sets: z.array(z.unknown()).nullable().catch(null),
  scheduled_at: z.string().nullable(),
  played_at: z.string().nullable(),
  created_at: z.string(),
  tournaments: z
    .object({
      name: z.string().nullable(),
      status: z.string(),
      starts_on: z.string(),
      ends_on: z.string().nullable(),
    })
    .nullable(),
});
export type OpenMatchRow = z.infer<typeof OpenMatchRow>;

/**
 * My unplayed PlayTennis match row → candidate, or null when it can't be
 * played now (no opponent yet, tournament not running, stale friendly).
 */
export function candidateFromRow(
  r: OpenMatchRow,
  userId: string,
  now: Date,
  { scoring, nameOf }: { scoring: boolean; nameOf: (id: string) => string | null },
): ScoreCandidate | null {
  if (!r.p1_id || !r.p2_id || (r.sets?.length ?? 0) > 0) return null;
  const t = r.tournaments;
  if (t && t.status !== "in_progress") return null;
  const at = r.played_at ?? r.scheduled_at;
  if (!t && !at && !scoring && now.getTime() - Date.parse(r.created_at) > UNDATED_FRIENDLY_MS) {
    return null;
  }
  const sides = [
    [r.p1_id, r.p1_partner_id],
    [r.p2_id, r.p2_partner_id],
  ].map((side) => side.filter((x): x is string => x != null));
  const mine = sides.findIndex((side) => side.includes(userId));
  if (mine < 0) return null;
  const today = feedToday(now);
  const partnerId = sides[mine].find((id) => id !== userId);
  return {
    id: r.id,
    source: "playtennis",
    at,
    scoring,
    playingToday: !at && !!t && t.starts_on === today && (t.ends_on ?? today) === today,
    opponents: sides[mine === 0 ? 1 : 0].map(nameOf).filter((n): n is string => !!n),
    partner: partnerId ? nameOf(partnerId) : null,
    tournamentName: t?.name ?? null,
  };
}

type Rows = { data: unknown[] | null; error: { message: string } | null };

/**
 * Everything the centre button may open for this player: unplayed PlayTennis
 * matches (read with the caller's RLS, so club-only tournaments count too)
 * and today's Liga Tennisa matches of the linked account. pickScoreTarget
 * decides what is «now».
 */
export async function loadScoreCandidates(
  supabase: LooseSupabase,
  userId: string,
  now: Date = new Date(),
): Promise<ScoreCandidate[]> {
  const today = feedToday(now);
  const dayStart = fromZonedTime(`${today}T00:00:00`, FEED_TZ);
  const dayEnd = fromZonedTime(`${addDaysIso(today, 1)}T00:00:00`, FEED_TZ);
  const floor = new Date(Math.min(dayStart.getTime(), now.getTime() - UPCOMING_GRACE_MS));

  const [ourRes, ltRes] = (await Promise.all([
    supabase
      .from("matches")
      .select(
        "id, p1_id, p1_partner_id, p2_id, p2_partner_id, sets, scheduled_at, played_at, created_at, " +
          "tournaments(name, status, starts_on, ends_on)",
      )
      .in("outcome", ["pending", "scheduled"])
      .or(
        ["p1_id", "p1_partner_id", "p2_id", "p2_partner_id"]
          .map((c) => `${c}.eq.${userId}`)
          .join(","),
      )
      .order("created_at", { ascending: false })
      .limit(OPEN_LIMIT),
    supabase
      .from("public_match_feed_search")
      .select(MATCH_FEED_COLUMNS)
      .eq("source", "liga_tennisa")
      .eq("status", "upcoming")
      .gte("event_at", floor.toISOString())
      .lt("event_at", dayEnd.toISOString())
      .or(playerFeedOrFilter({ kind: "pt", id: userId }))
      .order("event_at", { ascending: true })
      .limit(LT_LIMIT),
  ])) as unknown as [Rows, Rows];
  for (const r of [ourRes, ltRes]) {
    if (r.error) console.error("[score-target] load failed", { message: r.error.message });
  }

  const rows = (ourRes.data ?? []).flatMap((raw) => {
    const parsed = OpenMatchRow.safeParse(raw);
    return parsed.success ? [parsed.data] : [];
  });
  const lt = myUpcomingFromFeed(parseFeedRows(ltRes.data), userId, now, floor);

  const ids = [...rows.map((r) => r.id), ...lt.map((m) => m.id)];
  if (ids.length === 0) return [];
  const people = [
    ...new Set(
      rows
        .flatMap((r) => [r.p1_id, r.p1_partner_id, r.p2_id, r.p2_partner_id])
        .filter((x): x is string => x != null),
    ),
  ];

  const [liveRes, peopleRes] = await Promise.all([
    supabase
      .from("match_live_scores")
      .select("subject_id, status, updated_at")
      .in("subject_id", ids)
      .in("status", ["live", "finished"]) as unknown as Promise<{
      data: Array<{ subject_id: string; status: string; updated_at: string }> | null;
    }>,
    people.length > 0
      ? (supabase
          .from("public_player_basic")
          .select("id, display_name")
          .in("id", people) as unknown as Promise<{
          data: Array<{ id: string; display_name: string | null }> | null;
        }>)
      : Promise.resolve({ data: [] }),
  ]);
  const live = new Map((liveRes.data ?? []).map((r) => [r.subject_id, r]));
  const names = new Map((peopleRes.data ?? []).map((p) => [p.id, p.display_name]));
  // «finished» — the score is in and waits for approval / the league sync.
  const isFinished = (id: string) => live.get(id)?.status === "finished";
  const isScoring = (id: string) => {
    const row = live.get(id);
    return row?.status === "live" && now.getTime() - Date.parse(row.updated_at) <= LIVE_STALE_MS;
  };

  const ours = rows.flatMap((r) => {
    if (isFinished(r.id)) return [];
    const c = candidateFromRow(r, userId, now, {
      scoring: isScoring(r.id),
      nameOf: (id) => names.get(id) ?? null,
    });
    return c ? [c] : [];
  });
  const league = lt
    .filter((m) => !isFinished(m.id))
    .map(
      (m): ScoreCandidate => ({
        id: m.id,
        source: "liga_tennisa",
        at: m.timeTbd ? null : m.at,
        scoring: isScoring(m.id),
        playingToday: false,
        opponents: m.opponents,
        partner: m.partner,
        tournamentName: m.tournamentName,
      }),
    );
  return [...ours, ...league];
}
