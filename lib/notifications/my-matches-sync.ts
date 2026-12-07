/**
 * Data side of «my match» notifications (see my-matches.ts for the rules):
 * loads recently changed matches of PlayTennis players, decides the due
 * events, claims their marks in `notification_marks` and fans them out via
 * notifyUser (in-app row always, e-mail / Telegram per the user's settings).
 *
 *   notifyLtMatchEvents — after each Liga Tennisa sync (results → league Elo
 *                         → PlayTennis replay), for players with a linked
 *                         league account.
 *   notifyPtMatchEvents — from the 5-minute reminders cron, for our matches.
 *
 * MUST be called with the service-role client.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { ExternalMatchScore } from "@/lib/validators/external-tournaments";
import { notifyUser } from "./notify";
import {
  MY_MATCH_NOTIFY_SINCE,
  RESULT_WINDOW_DAYS,
  decideMyMatchEvents,
  type MyMatchEvent,
  type ParticipantMatch,
} from "./my-matches";

export type MyMatchNotifyStats = {
  candidates: number;
  scheduled: number;
  results: number;
  elo: number;
};

const PAGE = 1000;
const IN_CHUNK = 150;
/** Sched marks of long tournaments must stay visible to detect a moved time. */
const MARKS_LOOKBACK_DAYS = 90;

type Db<T> = { data: T[] | null; error: { message: string } | null };

function chunks<T>(list: readonly T[], size = IN_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function windowStart(now: Date, since: string): string {
  return new Date(
    Math.max(Date.parse(since), now.getTime() - RESULT_WINDOW_DAYS * 86_400_000),
  ).toISOString();
}

async function loadMarks(
  service: SupabaseClient,
  pms: ParticipantMatch[],
  now: Date,
): Promise<Map<string, Set<string>>> {
  const byRecipient = new Map<string, Set<string>>();
  const recipients = [...new Set(pms.map((p) => p.recipientId))];
  const since = new Date(now.getTime() - MARKS_LOOKBACK_DAYS * 86_400_000).toISOString();
  for (const rs of chunks(recipients)) {
    for (let from = 0; ; from += PAGE) {
      const { data, error } = (await service
        .from("notification_marks")
        .select("recipient_id, key")
        .in("recipient_id", rs)
        .gte("created_at", since)
        .order("id")
        .range(from, from + PAGE - 1)) as Db<{ recipient_id: string; key: string }>;
      if (error) throw new Error(`marks: ${error.message}`);
      for (const r of data ?? []) {
        const set = byRecipient.get(r.recipient_id) ?? new Set<string>();
        set.add(r.key);
        byRecipient.set(r.recipient_id, set);
      }
      if (!data || data.length < PAGE) break;
    }
  }
  return byRecipient;
}

async function dispatch(
  service: SupabaseClient,
  pms: ParticipantMatch[],
  now: Date,
  stats: MyMatchNotifyStats,
  { dryRun, since, collect }: { dryRun: boolean; since: string; collect?: MyMatchEvent[] },
): Promise<void> {
  if (pms.length === 0) return;
  const marks = await loadMarks(service, pms, now);
  const events: MyMatchEvent[] = pms.flatMap((pm) =>
    decideMyMatchEvents(pm, marks.get(pm.recipientId) ?? new Set(), now, since),
  );
  collect?.push(...events);
  for (const ev of events) {
    if (dryRun) {
      count(stats, ev);
      continue;
    }
    const { data, error } = (await service
      .from("notification_marks")
      .upsert(ev.keys.map((key) => ({ recipient_id: ev.recipientId, key })) as never, {
        onConflict: "recipient_id,key",
        ignoreDuplicates: true,
      })
      .select("key")) as Db<{ key: string }>;
    if (error) {
      console.warn("[my-matches] mark insert failed", {
        template: ev.template,
        error: error.message,
      });
      continue;
    }
    // Another run claimed the event first.
    if (!(data ?? []).some((r) => r.key === ev.keys[0])) continue;
    await notifyUser(service, {
      recipientId: ev.recipientId,
      template: ev.template,
      payload: ev.payload,
      linkUrl: ev.linkUrl,
    });
    count(stats, ev);
  }
}

function count(stats: MyMatchNotifyStats, ev: MyMatchEvent): void {
  if (ev.template === "my_match_scheduled") stats.scheduled += 1;
  else if (ev.template === "my_match_result") stats.results += 1;
  else stats.elo += 1;
}

// ---------------------------------------------------------------------------
// Liga Tennisa
// ---------------------------------------------------------------------------

type LtMatchRow = {
  id: string;
  round: string | null;
  played_at: string | null;
  side1_player1_id: string | null;
  side1_player2_id: string | null;
  side2_player1_id: string | null;
  side2_player2_id: string | null;
  score: unknown;
  winner_side: 1 | 2 | null;
  updated_at: string;
  result_seen_at: string | null;
  tournament: { external_id: string; name: string; status: string | null } | null;
};

const LT_SLOTS = [
  "side1_player1_id",
  "side1_player2_id",
  "side2_player1_id",
  "side2_player2_id",
] as const;

export type MyMatchNotifyOptions = {
  now?: Date;
  /** Count the due events without claiming marks or enqueueing anything. */
  dryRun?: boolean;
  since?: string;
  /** Receives every due event (dry runs, previews). */
  collect?: MyMatchEvent[];
};

export async function notifyLtMatchEvents(
  service: SupabaseClient,
  {
    now = new Date(),
    dryRun = false,
    since = MY_MATCH_NOTIFY_SINCE,
    collect,
  }: MyMatchNotifyOptions = {},
): Promise<MyMatchNotifyStats> {
  const stats: MyMatchNotifyStats = { candidates: 0, scheduled: 0, results: 0, elo: 0 };

  const { data: links, error: linkErr } = (await service
    .from("external_ratings")
    .select("player_id, external_id, created_at")
    .eq("source", "liga_tennisa")
    .not("player_id", "is", null)) as Db<{
    player_id: string;
    external_id: string;
    created_at: string;
  }>;
  if (linkErr) throw new Error(`links: ${linkErr.message}`);
  if (!links || links.length === 0) return stats;

  const extToUs = new Map<string, { playerId: string; linkedAt: string }>();
  for (const l of links)
    extToUs.set(l.external_id, { playerId: l.player_id, linkedAt: l.created_at });

  const ltPlayerByUuid = new Map<string, { externalId: string; name: string }>();
  const linkedUuids: string[] = [];
  for (const ids of chunks([...extToUs.keys()])) {
    const { data, error } = (await service
      .from("external_players")
      .select("id, external_id, display_name")
      .eq("source", "liga_tennisa")
      .in("external_id", ids)) as Db<{ id: string; external_id: string; display_name: string }>;
    if (error) throw new Error(`players: ${error.message}`);
    for (const p of data ?? []) {
      ltPlayerByUuid.set(p.id, { externalId: p.external_id, name: p.display_name });
      linkedUuids.push(p.id);
    }
  }
  if (linkedUuids.length === 0) return stats;

  const windowFrom = windowStart(now, since);
  const rows = new Map<string, LtMatchRow>();
  for (const ids of chunks(linkedUuids, 60)) {
    const list = ids.join(",");
    for (let from = 0; ; from += PAGE) {
      const { data, error } = (await service
        .from("external_matches")
        .select(
          "id, round, played_at, side1_player1_id, side1_player2_id, side2_player1_id, side2_player2_id, score, winner_side, updated_at, result_seen_at, tournament:external_tournaments(external_id, name, status)",
        )
        .eq("source", "liga_tennisa")
        .gte("updated_at", windowFrom)
        .or(LT_SLOTS.map((c) => `${c}.in.(${list})`).join(","))
        .order("id")
        .range(from, from + PAGE - 1)) as Db<LtMatchRow>;
      if (error) throw new Error(`matches: ${error.message}`);
      for (const r of data ?? []) rows.set(r.id, r);
      if (!data || data.length < PAGE) break;
    }
  }
  if (rows.size === 0) return stats;
  const matches = [...rows.values()];

  const unknown = [
    ...new Set(
      matches.flatMap((m) =>
        LT_SLOTS.map((c) => m[c]).filter((v): v is string => v != null && !ltPlayerByUuid.has(v)),
      ),
    ),
  ];
  for (const ids of chunks(unknown)) {
    const { data } = (await service
      .from("external_players")
      .select("id, external_id, display_name")
      .in("id", ids)) as Db<{ id: string; external_id: string; display_name: string }>;
    for (const p of data ?? [])
      ltPlayerByUuid.set(p.id, { externalId: p.external_id, name: p.display_name });
  }

  const matchIds = matches.map((m) => m.id);
  const ltDelta = new Map<string, number>();
  const ltBefore = new Map<string, number>();
  const ptDelta = new Map<string, number>();
  for (const ids of chunks(matchIds)) {
    const [lt, pt] = await Promise.all([
      service
        .from("external_player_elo_history")
        .select("external_player_id, external_match_id, delta, elo_after")
        .eq("source", "match")
        .in("external_match_id", ids) as unknown as Promise<
        Db<{
          external_player_id: string;
          external_match_id: string;
          delta: number | null;
          elo_after: number | null;
        }>
      >,
      service
        .from("rating_history")
        .select("player_id, external_match_id, delta")
        .in("external_match_id", ids) as unknown as Promise<
        Db<{ player_id: string; external_match_id: string; delta: number }>
      >,
    ]);
    for (const r of lt.data ?? []) {
      if (r.delta == null) continue;
      const key = `${r.external_player_id}:${r.external_match_id}`;
      ltDelta.set(key, r.delta);
      if (r.elo_after != null) ltBefore.set(key, r.elo_after - r.delta);
    }
    for (const r of pt.data ?? []) ptDelta.set(`${r.player_id}:${r.external_match_id}`, r.delta);
  }

  const pms: ParticipantMatch[] = [];
  for (const m of matches) {
    const score = ExternalMatchScore.safeParse(m.score);
    const sets = score.success ? score.data.sets : [];
    const walkover = score.success ? score.data.walkover : false;
    const hasResult = m.winner_side != null || walkover || sets.length > 0;
    if (!hasResult && m.tournament?.status === "finished") continue;
    const sides: Array<[string | null, string | null]> = [
      [m.side1_player1_id, m.side1_player2_id],
      [m.side2_player1_id, m.side2_player2_id],
    ];
    sides.forEach((ids, idx) => {
      const side = (idx + 1) as 1 | 2;
      const other = sides[idx === 0 ? 1 : 0];
      for (const uuid of ids) {
        if (!uuid) continue;
        const lp = ltPlayerByUuid.get(uuid);
        const us = lp ? extToUs.get(lp.externalId) : undefined;
        if (!lp || !us) continue;
        const partnerUuid = ids.find((v) => v && v !== uuid) ?? null;
        const opponentUuids = other.filter((v): v is string => !!v && ltPlayerByUuid.has(v));
        const before = (v: string | null) => (v ? (ltBefore.get(`${v}:${m.id}`) ?? null) : null);
        pms.push({
          source: "lt",
          matchId: m.id,
          recipientId: us.playerId,
          side,
          linkedAt: us.linkedAt,
          tournamentName: m.tournament?.name ?? null,
          tournamentRef: m.tournament?.external_id ?? null,
          round: m.round,
          opponents: opponentUuids.map((v) => ltPlayerByUuid.get(v)?.name ?? "—"),
          partner: partnerUuid ? (ltPlayerByUuid.get(partnerUuid)?.name ?? null) : null,
          startsAt: m.played_at,
          changedAt: m.updated_at,
          // Results mirrored before result_seen_at existed have no stamp and never notify.
          resultAt: hasResult ? (m.result_seen_at ?? "1970-01-01T00:00:00.000Z") : null,
          winnerSide: m.winner_side,
          sets,
          walkover,
          ltDelta: ltDelta.get(`${uuid}:${m.id}`) ?? null,
          ptDelta: ptDelta.get(`${us.playerId}:${m.id}`) ?? null,
          ratings: {
            me: before(uuid),
            partner: before(partnerUuid),
            opponents: opponentUuids.map(before),
          },
        });
      }
    });
  }
  stats.candidates = pms.length;
  await dispatch(service, pms, now, stats, { dryRun, since, collect });
  return stats;
}

// ---------------------------------------------------------------------------
// PlayTennis
// ---------------------------------------------------------------------------

type PtMatchRow = {
  id: string;
  tournament_id: string | null;
  stage: string | null;
  is_doubles: boolean;
  p1_id: string | null;
  p1_partner_id: string | null;
  p2_id: string | null;
  p2_partner_id: string | null;
  outcome: string;
  winner_side: "p1" | "p2" | null;
  sets: Array<{ p1: number; p2: number }> | null;
  scheduled_at: string | null;
  updated_at: string;
};

const PT_RESULT_OUTCOMES = new Set([
  "completed",
  "walkover_p1",
  "walkover_p2",
  "retired_p1",
  "retired_p2",
  "dsq_p1",
  "dsq_p2",
]);

export async function notifyPtMatchEvents(
  service: SupabaseClient,
  {
    now = new Date(),
    dryRun = false,
    since = MY_MATCH_NOTIFY_SINCE,
    collect,
  }: MyMatchNotifyOptions = {},
): Promise<MyMatchNotifyStats> {
  const stats: MyMatchNotifyStats = { candidates: 0, scheduled: 0, results: 0, elo: 0 };
  const { data, error } = (await service
    .from("matches")
    .select(
      "id, tournament_id, stage, is_doubles, p1_id, p1_partner_id, p2_id, p2_partner_id, outcome, winner_side, sets, scheduled_at, updated_at",
    )
    .gte("updated_at", windowStart(now, since))
    .in("outcome", [...PT_RESULT_OUTCOMES, "pending", "scheduled"])
    .not("p1_id", "is", null)
    .not("p2_id", "is", null)
    .limit(PAGE)) as Db<PtMatchRow>;
  if (error) throw new Error(`pt matches: ${error.message}`);
  const matches = (data ?? []).filter(
    (m) => PT_RESULT_OUTCOMES.has(m.outcome) || (m.tournament_id && m.scheduled_at),
  );
  if (matches.length === 0) return stats;

  const people = [
    ...new Set(
      matches.flatMap((m) =>
        [m.p1_id, m.p1_partner_id, m.p2_id, m.p2_partner_id].filter((v): v is string => !!v),
      ),
    ),
  ];
  const tournamentIds = [
    ...new Set(matches.map((m) => m.tournament_id).filter((v): v is string => !!v)),
  ];
  const [profiles, tournaments, history] = await Promise.all([
    service.from("profiles").select("id, display_name").in("id", people) as unknown as Promise<
      Db<{ id: string; display_name: string | null }>
    >,
    tournamentIds.length > 0
      ? (service
          .from("tournaments")
          .select("id, name")
          .in("id", tournamentIds) as unknown as Promise<Db<{ id: string; name: string }>>)
      : Promise.resolve({ data: [], error: null } as Db<{ id: string; name: string }>),
    service
      .from("rating_history")
      .select("player_id, match_id, delta, old_elo")
      .eq("reason", "match")
      .in(
        "match_id",
        matches.map((m) => m.id),
      ) as unknown as Promise<
      Db<{ player_id: string; match_id: string; delta: number; old_elo: number }>
    >,
  ]);
  const nameOf = new Map((profiles.data ?? []).map((p) => [p.id, p.display_name ?? "—"]));
  const tName = new Map((tournaments.data ?? []).map((t) => [t.id, t.name]));
  const delta = new Map((history.data ?? []).map((h) => [`${h.player_id}:${h.match_id}`, h.delta]));
  const eloBefore = new Map(
    (history.data ?? []).map((h) => [`${h.player_id}:${h.match_id}`, h.old_elo]),
  );

  const pms: ParticipantMatch[] = [];
  for (const m of matches) {
    const hasResult = PT_RESULT_OUTCOMES.has(m.outcome);
    const winnerSide: 1 | 2 | null =
      m.winner_side === "p1"
        ? 1
        : m.winner_side === "p2"
          ? 2
          : /_p2$/u.test(m.outcome)
            ? 1
            : /_p1$/u.test(m.outcome)
              ? 2
              : null;
    const sides: Array<[string | null, string | null]> = [
      [m.p1_id, m.is_doubles ? m.p1_partner_id : null],
      [m.p2_id, m.is_doubles ? m.p2_partner_id : null],
    ];
    sides.forEach((ids, idx) => {
      const side = (idx + 1) as 1 | 2;
      const other = sides[idx === 0 ? 1 : 0];
      for (const id of ids) {
        if (!id) continue;
        const partner = ids.find((v) => v && v !== id) ?? null;
        const opponentIds = other.filter((v): v is string => !!v);
        const before = (v: string | null) => (v ? (eloBefore.get(`${v}:${m.id}`) ?? null) : null);
        pms.push({
          source: "pt",
          matchId: m.id,
          recipientId: id,
          side,
          linkedAt: null,
          tournamentName: m.tournament_id ? (tName.get(m.tournament_id) ?? null) : null,
          tournamentRef: m.tournament_id,
          round: m.stage === "group" ? "group" : null,
          opponents: opponentIds.map((v) => nameOf.get(v) ?? "—"),
          partner: partner ? (nameOf.get(partner) ?? null) : null,
          startsAt: m.scheduled_at,
          changedAt: m.updated_at,
          resultAt: hasResult ? m.updated_at : null,
          winnerSide,
          sets: (m.sets ?? []).map((s) => ({ p1: s.p1, p2: s.p2 })),
          walkover: m.outcome.startsWith("walkover"),
          ltDelta: null,
          ptDelta: delta.get(`${id}:${m.id}`) ?? null,
          ratings: { me: before(id), partner: before(partner), opponents: opponentIds.map(before) },
        });
      }
    });
  }
  stats.candidates = pms.length;
  await dispatch(service, pms, now, stats, { dryRun, since, collect });
  return stats;
}
