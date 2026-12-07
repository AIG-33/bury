/**
 * «Мои матчи» notifications: a player hears about their own matches —
 * PlayTennis matches and, for players who linked their Liga Tennisa account,
 * league matches mirrored by the 3-hourly sync.
 *
 * Events per (recipient, match):
 *   sched  — the match got a slot (LT: new pairing, time TBD or a time);
 *            a later time change is a new event version (key carries the time).
 *            PlayTennis pairings are already announced by
 *            tournament_match_scheduled, so for our matches only a set or
 *            moved time is announced.
 *   result — score and win/loss, together with the Elo changes known by then
 *            (league delta + PlayTennis delta).
 *   elo    — the league delta arrived after the result went out (once).
 *
 * No history spam: an event only counts when the underlying change happened
 * after both the feature launch and the moment the recipient linked their
 * league account, and results older than RESULT_WINDOW_DAYS never notify.
 * Idempotency lives in `notification_marks` (unique recipient + key).
 */

import { z } from "zod";

export const MY_MATCH_TEMPLATES = [
  "my_match_scheduled",
  "my_match_result",
  "my_match_elo",
] as const;
export type MyMatchTemplate = (typeof MY_MATCH_TEMPLATES)[number];

/** Changes before this moment never notify (launch of the feature). */
export const MY_MATCH_NOTIFY_SINCE = "2026-12-05T09:00:00.000Z";
export const RESULT_WINDOW_DAYS = 7;
/** LT: wait this long for the league delta before sending the result without it. */
export const LT_DELTA_WAIT_MS = 3 * 3600_000;
/** PlayTennis Elo is applied with the result; a short grace covers slow writes. */
export const PT_DELTA_WAIT_MS = 30 * 60_000;

export type MyMatchSource = "lt" | "pt";

export type MyMatchSet = { p1: number; p2: number };

/** One match seen from one participant. Sets are in side-1/side-2 order. */
export type ParticipantMatch = {
  source: MyMatchSource;
  matchId: string;
  recipientId: string;
  side: 1 | 2;
  /** When the recipient linked the league account (LT only). */
  linkedAt: string | null;
  tournamentName: string | null;
  /** LT upstream tournament id or our tournament uuid. */
  tournamentRef: string | null;
  round: string | null;
  opponents: string[];
  partner: string | null;
  startsAt: string | null;
  /** Last change of the match row. */
  changedAt: string;
  /** When the result first became known (null = no result yet). */
  resultAt: string | null;
  winnerSide: 1 | 2 | null;
  sets: MyMatchSet[];
  walkover: boolean;
  ltDelta: number | null;
  ptDelta: number | null;
  /**
   * Ratings at match time (before it): PlayTennis Elo for our matches, the
   * league's Elo for LT matches (known only for attributed changes).
   */
  ratings?: MatchRatings;
};

export type MatchRatings = {
  me: number | null;
  partner: number | null;
  /** Aligned with `opponents`. */
  opponents: Array<number | null>;
};

/** Who played whom with ratings at match time (rebuilt from the flat payload). */
export type MyMatchLineup = {
  me: number | null;
  partner: { name: string; elo: number | null } | null;
  opponents: Array<{ name: string; elo: number | null }>;
};

const elo = z.number().int().nullable().optional();

export const MyMatchPayload = z.object({
  source: z.enum(["lt", "pt"]),
  match_id: z.string().uuid(),
  tournament_name: z.string().nullable(),
  tournament_ref: z.string().nullable(),
  round: z.string().nullable(),
  opponent_name: z.string(),
  partner_name: z.string().nullable(),
  starts_at: z.string().nullable().optional(),
  /** sched only: «new» pairing or a «time» set/moved. */
  kind: z.enum(["new", "time"]).optional(),
  won: z.boolean().nullable().optional(),
  /** Recipient-first score, e.g. «6-4 6-3» or «W/O». */
  score: z.string().nullable().optional(),
  lt_delta: z.number().int().nullable().optional(),
  pt_delta: z.number().int().nullable().optional(),
  /**
   * Ratings at match time, result / Elo events only. Flat because payloads
   * hold primitives only; set together by withLineup().
   */
  my_elo: elo,
  partner_elo: elo,
  opponent1_name: z.string().optional(),
  opponent1_elo: elo,
  opponent2_name: z.string().optional(),
  opponent2_elo: elo,
});
export type MyMatchPayload = z.infer<typeof MyMatchPayload>;

/** Null for payloads without ratings (scheduling, or sent before they existed). */
export function payloadLineup(p: MyMatchPayload): MyMatchLineup | null {
  if (p.opponent1_name == null) return null;
  const opponents = [
    { name: p.opponent1_name, elo: p.opponent1_elo ?? null },
    ...(p.opponent2_name != null ? [{ name: p.opponent2_name, elo: p.opponent2_elo ?? null }] : []),
  ];
  return {
    me: p.my_elo ?? null,
    partner: p.partner_name ? { name: p.partner_name, elo: p.partner_elo ?? null } : null,
    opponents,
  };
}

export type MyMatchEvent = {
  recipientId: string;
  template: MyMatchTemplate;
  /** Marks to insert; the event is sent only if the first one is new. */
  keys: string[];
  payload: MyMatchPayload;
  linkUrl: string | null;
};

export function schedKey(m: Pick<ParticipantMatch, "source" | "matchId" | "startsAt">): string {
  return `sched:${m.source}:${m.matchId}:${m.startsAt ?? "tbd"}`;
}
export function resultKey(m: Pick<ParticipantMatch, "source" | "matchId">): string {
  return `result:${m.source}:${m.matchId}`;
}
export function eloKey(m: Pick<ParticipantMatch, "source" | "matchId">): string {
  return `elo:${m.source}:${m.matchId}`;
}

/** Recipient-first score text. */
export function scoreFor(m: Pick<ParticipantMatch, "side" | "sets" | "walkover">): string | null {
  if (m.walkover) return "W/O";
  if (m.sets.length === 0) return null;
  return m.sets.map((s) => (m.side === 1 ? `${s.p1}-${s.p2}` : `${s.p2}-${s.p1}`)).join(" ");
}

export function matchLink(m: Pick<ParticipantMatch, "source" | "tournamentRef">): string | null {
  if (!m.tournamentRef) return m.source === "pt" ? "/me/matches" : null;
  return m.source === "lt"
    ? `/tournaments/lt/${m.tournamentRef}`
    : `/tournaments/${m.tournamentRef}`;
}

function later(...isos: Array<string | null>): number {
  return Math.max(...isos.map((v) => (v ? Date.parse(v) : -Infinity)));
}

function basePayload(m: ParticipantMatch): MyMatchPayload {
  return {
    source: m.source,
    match_id: m.matchId,
    tournament_name: m.tournamentName,
    tournament_ref: m.tournamentRef,
    round: m.round,
    opponent_name: m.opponents.join(" / ") || "—",
    partner_name: m.partner,
  };
}

/** Unchanged when no rating at match time is known for anyone in the match. */
function withLineup(payload: MyMatchPayload, m: ParticipantMatch): MyMatchPayload {
  const r = m.ratings;
  const [o1, o2] = m.opponents;
  if (!r || o1 == null) return payload;
  if (r.me == null && r.partner == null && r.opponents.every((v) => v == null)) return payload;
  return {
    ...payload,
    my_elo: r.me,
    partner_elo: m.partner ? r.partner : null,
    opponent1_name: o1,
    opponent1_elo: r.opponents[0] ?? null,
    ...(o2 != null ? { opponent2_name: o2, opponent2_elo: r.opponents[1] ?? null } : {}),
  };
}

/**
 * Events due for one participant match, given the marks already stored for
 * that recipient. Pure: the caller inserts `keys` and sends what was new.
 */
export function decideMyMatchEvents(
  m: ParticipantMatch,
  marks: ReadonlySet<string>,
  now: Date,
  since: string = MY_MATCH_NOTIFY_SINCE,
): MyMatchEvent[] {
  const nowMs = now.getTime();
  const floor = later(since, m.linkedAt);
  const link = matchLink(m);
  const events: MyMatchEvent[] = [];
  const hasResult = m.resultAt != null;

  if (!hasResult && m.opponents.length > 0) {
    const future = m.startsAt ? Date.parse(m.startsAt) > nowMs : m.source === "lt";
    const key = schedKey(m);
    const announced = m.source === "lt" || m.startsAt != null;
    if (future && announced && Date.parse(m.changedAt) > floor && !marks.has(key)) {
      const prefix = `sched:${m.source}:${m.matchId}:`;
      const moved = [...marks].some((k) => k.startsWith(prefix));
      events.push({
        recipientId: m.recipientId,
        template: "my_match_scheduled",
        keys: [key],
        payload: {
          ...basePayload(m),
          starts_at: m.startsAt,
          kind: moved || (m.source === "pt" && m.startsAt) ? "time" : "new",
        },
        linkUrl: link,
      });
    }
  }

  if (hasResult) {
    const resultMs = Date.parse(m.resultAt as string);
    const fresh = resultMs > floor && resultMs > nowMs - RESULT_WINDOW_DAYS * 86_400_000;
    const rKey = resultKey(m);
    const eKey = eloKey(m);
    if (fresh && !marks.has(rKey)) {
      const waited = nowMs - resultMs;
      const ready =
        m.walkover ||
        (m.source === "lt"
          ? m.ltDelta != null || waited >= LT_DELTA_WAIT_MS
          : m.ptDelta != null || waited >= PT_DELTA_WAIT_MS);
      if (ready) {
        const won = m.winnerSide == null ? null : m.winnerSide === m.side;
        events.push({
          recipientId: m.recipientId,
          template: "my_match_result",
          keys: m.source === "lt" && m.ltDelta == null && !m.walkover ? [rKey] : [rKey, eKey],
          payload: withLineup(
            {
              ...basePayload(m),
              won,
              score: scoreFor(m),
              lt_delta: m.source === "lt" ? m.ltDelta : null,
              pt_delta: m.ptDelta,
            },
            m,
          ),
          linkUrl: link,
        });
      }
    } else if (fresh && m.source === "lt" && m.ltDelta != null && !marks.has(eKey)) {
      events.push({
        recipientId: m.recipientId,
        template: "my_match_elo",
        keys: [eKey],
        payload: withLineup({ ...basePayload(m), lt_delta: m.ltDelta, pt_delta: m.ptDelta }, m),
        linkUrl: link,
      });
    }
  }
  return events;
}

/** Signed delta for copy: «+12», «−8», «±0». */
export function signedDelta(n: number): string {
  if (n > 0) return `+${n}`;
  if (n < 0) return `\u2212${Math.abs(n)}`;
  return "±0";
}
