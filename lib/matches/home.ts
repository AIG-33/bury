/**
 * Pure pieces of the mobile home screen built on the unified match feed:
 *   myUpcomingFromFeed — «Ближайшие»: my upcoming feed matches (PlayTennis +
 *                        Liga Tennisa via the linked profile id);
 *   pickLiveMatches    — «Матчи сейчас»: playing now + nearest upcoming +
 *                        just finished.
 */

import { compareTimeline } from "@/lib/matches/timeline";
import { feedMatchPhase, isFeedMatchLive } from "@/lib/matches/live";
import { feedDayOf, feedToday, type FeedMatch } from "@/lib/matches/feed";

export type MyUpcomingMatch = {
  id: string;
  source: FeedMatch["source"];
  at: string;
  timeTbd: boolean;
  opponents: string[];
  partner: string | null;
  tournamentName: string | null;
  tournamentHref: string | null;
  roundCode: string | null;
};

/** Upcoming rows older than this are treated as stale (never scored). */
export const UPCOMING_GRACE_MS = 6 * 3600_000;

export function myUpcomingFromFeed(
  matches: readonly FeedMatch[],
  userId: string,
  now: Date,
  since: Date = new Date(now.getTime() - UPCOMING_GRACE_MS),
): MyUpcomingMatch[] {
  const floor = since.getTime();
  const out: MyUpcomingMatch[] = [];
  for (const m of matches) {
    if (m.status !== "upcoming" || !m.eventAt) continue;
    if (Date.parse(m.eventAt) < floor) continue;
    const mine = m.sides.findIndex((side) => side.some((p) => p.ourId === userId));
    if (mine < 0) continue;
    const opponents = m.sides[mine === 0 ? 1 : 0]
      .map((p) => p.name)
      .filter((n): n is string => !!n);
    if (opponents.length === 0) continue;
    const partner = m.sides[mine].find((p) => p.ourId !== userId)?.name ?? null;
    out.push({
      id: m.id,
      source: m.source,
      at: m.eventAt,
      timeTbd: m.timeTbd,
      opponents,
      partner,
      tournamentName: m.tournament?.name ?? null,
      tournamentHref: m.tournament?.href ?? null,
      roundCode: m.roundCode,
    });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * «Матчи сейчас»: from an ascending window around now take the matches being
 * played right now first (latest start first), then the nearest upcoming
 * ones, then the most recently finished; whichever side is short is filled
 * from the other. Live rows that started over UPCOMING_GRACE_MS ago are
 * treated as stale (never scored) and skipped here.
 */
export function pickLiveMatches(
  matches: readonly FeedMatch[],
  now: Date,
  { total = 5, upcoming = 2 }: { total?: number; upcoming?: number } = {},
): FeedMatch[] {
  const sorted = [...matches].sort(compareTimeline);
  const t = now.getTime();
  const fresh = (m: FeedMatch) => !!m.sortAt && Date.parse(m.sortAt) >= t - UPCOMING_GRACE_MS;
  const live = sorted.filter((m) => isFeedMatchLive(m, now) && fresh(m)).reverse();
  const future = sorted.filter(
    (m) => m.status === "upcoming" && !isFeedMatchLive(m, now) && fresh(m),
  );
  const past = sorted.filter((m) => m.status === "played").reverse();
  const head = live.slice(0, total);
  const room = total - head.length;
  const takeFuture = Math.min(future.length, room, Math.max(upcoming, room - past.length));
  const next = future.slice(0, takeFuture);
  return [...head, ...next, ...past.slice(0, room - next.length)];
}

export type TodayMatchCounts = { live: number; upcoming: number; played: number };

export type TodayMatches = {
  /** Live → nearest upcoming → most recently finished, see pickLiveMatches. */
  matches: FeedMatch[];
  /** Over every given match of today, not just the picked ones. */
  counts: TodayMatchCounts;
};

/**
 * «Матчи сегодня» on the web landing: only matches of today's calendar day
 * in Minsk, picked like «Матчи сейчас» with an even live/upcoming/finished mix.
 */
export function pickTodayMatches(
  matches: readonly FeedMatch[],
  now: Date,
  total = 6,
): TodayMatches {
  const today = feedToday(now);
  const todays = matches.filter((m) => !!m.eventAt && feedDayOf(m.eventAt) === today);
  const floor = now.getTime() - UPCOMING_GRACE_MS;
  const counts: TodayMatchCounts = { live: 0, upcoming: 0, played: 0 };
  for (const m of todays) {
    const phase = feedMatchPhase(m, now);
    // Same staleness rule as pickLiveMatches: never-scored rows don't count.
    if (phase !== "played" && !(m.sortAt && Date.parse(m.sortAt) >= floor)) continue;
    counts[phase] += 1;
  }
  return {
    matches: pickLiveMatches(todays, now, { total, upcoming: Math.ceil(total / 2) }),
    counts,
  };
}
