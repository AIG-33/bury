// =============================================================================
// «Играют» (live): a match is being played from its scheduled start until a
// result (sets, W/O, retirement, DSQ, winner) is recorded. Computed at render
// time from «now» — the DB only knows played vs upcoming.
//
// A match with only a day and no court slot (`time_tbd`: Liga Tennisa assigns
// times as courts free up; our tournaments without a slot) never goes live by
// the clock: its placeholder hour means nothing, so it stays «Предстоит» /
// «Время уточняется» until a time or a score appears.
// =============================================================================

import type { FeedMatch } from "@/lib/matches/feed";

export type MatchPhase = "played" | "live" | "upcoming";

/** Generic rule for any match row: scheduled start passed, no result, real time slot. */
export function isLiveAt(
  startIso: string | null | undefined,
  { hasResult, timeTbd = false }: { hasResult: boolean; timeTbd?: boolean },
  now: Date,
): boolean {
  if (hasResult || timeTbd || !startIso) return false;
  const start = Date.parse(startIso);
  return Number.isFinite(start) && start <= now.getTime();
}

/**
 * Our tournament match row (`matches`): both players known, outcome still
 * pending/scheduled, no sets entered, start (`played_at` ?? `scheduled_at`)
 * passed. No slot at all = time TBD, never live.
 */
export function isTournamentMatchLive(
  m: {
    outcome: string;
    p1_id: string | null;
    p2_id: string | null;
    sets?: readonly unknown[] | null;
    played_at?: string | null;
    scheduled_at?: string | null;
  },
  now: Date,
): boolean {
  if (!m.p1_id || !m.p2_id) return false;
  const hasResult =
    (m.outcome !== "pending" && m.outcome !== "scheduled") || (m.sets?.length ?? 0) > 0;
  return isLiveAt(m.played_at ?? m.scheduled_at, { hasResult }, now);
}

export function feedMatchPhase(
  m: Pick<FeedMatch, "status" | "eventAt" | "timeTbd">,
  now: Date,
): MatchPhase {
  if (m.status === "played") return "played";
  return isLiveAt(m.eventAt, { hasResult: false, timeTbd: m.timeTbd }, now) ? "live" : "upcoming";
}

export function isFeedMatchLive(
  m: Pick<FeedMatch, "status" | "eventAt" | "timeTbd">,
  now: Date,
): boolean {
  return feedMatchPhase(m, now) === "live";
}

/**
 * The timeline's «Сейчас» marker sits before the first row at/after now; live
 * rows started earlier, so step it back over the live run right above it —
 * the feed then opens on the matches being played.
 */
export function markerBeforeLive(
  items: ReadonlyArray<Pick<FeedMatch, "status" | "eventAt" | "timeTbd">>,
  marker: number | null,
  now: Date,
): number | null {
  if (marker == null) return null;
  let at = marker;
  while (at > 0 && isFeedMatchLive(items[at - 1], now)) at -= 1;
  return at;
}

/**
 * PostgREST pieces for the feed status filter on `public_match_feed_search`
 * (rows there are `played` / `upcoming`; live splits off the upcoming ones).
 * `eq` pairs AND together; `or` is one OR-group to fold with the others.
 */
export function feedStatusFilter(
  status: "played" | "upcoming" | "live",
  now: Date,
): { eq: Array<[string, string | boolean]>; lte: [string, string] | null; or: string | null } {
  const nowIso = now.toISOString();
  if (status === "played") return { eq: [["status", "played"]], lte: null, or: null };
  if (status === "live") {
    return {
      eq: [
        ["status", "upcoming"],
        ["time_tbd", false],
      ],
      lte: ["event_at", nowIso],
      or: null,
    };
  }
  return {
    eq: [["status", "upcoming"]],
    lte: null,
    or: `time_tbd.eq.true,event_at.gt."${nowIso}"`,
  };
}
