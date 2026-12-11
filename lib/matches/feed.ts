// =============================================================================
// Public match feed (/matches, /m/matches «Все матчи»): filter parsing, date
// ranges, row normalisation and day grouping. Framework-free — the Supabase
// query lives in feed-query.ts; everything here is unit-tested.
//
// Source of rows: the `public_match_feed` view (PlayTennis matches + Liga
// Tennisa results, see supabase/migrations/20261201200000_public_match_feed.sql).
// =============================================================================

import { z } from "zod";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import type { DisplaySet } from "@/lib/tournaments/score-format";
import { formatPlayerKey, parsePlayerKey } from "@/lib/matches/player-search";
import { formatTournamentKey, parseTournamentKey } from "@/lib/matches/tournament-search";
import { LiveOverlaySchema, type LiveOverlay } from "@/lib/validators/live-score";

export const FEED_TZ = "Europe/Minsk";
/** Matches per timeline chunk (each side of «now» on open, each «earlier»/«later» load). */
export const FEED_PAGE_SIZE = 20;
export const FEED_QUERY_MAX_LENGTH = 80;

/** Calendar periods in Minsk: today, this Mon–Sun week, this calendar month, or a custom range. */
export const FEED_PERIODS = ["all", "today", "week", "month", "custom"] as const;
/** Old preset links (`?period=7d`) keep working. */
const LEGACY_PERIODS: Record<string, FeedPeriod> = { "7d": "week", "30d": "month", year: "all" };
export const FEED_SOURCES = ["all", "playtennis", "liga_tennisa"] as const;
/** `live` = upcoming rows whose start has passed (lib/matches/live.ts). */
export const FEED_STATUSES = ["all", "played", "live", "upcoming"] as const;

export type FeedPeriod = (typeof FEED_PERIODS)[number];
export type FeedSourceFilter = (typeof FEED_SOURCES)[number];
export type FeedStatusFilter = (typeof FEED_STATUSES)[number];
export type FeedSource = Exclude<FeedSourceFilter, "all">;

export type FeedFilters = {
  period: FeedPeriod;
  /** Custom range bounds, `YYYY-MM-DD` in Europe/Minsk, inclusive. */
  from: string | null;
  to: string | null;
  q: string | null;
  /** One picked person (`pt:<uuid>` / `lt:<id>`), see lib/matches/player-search.ts. */
  player: string | null;
  /** One picked tournament (`pt:<uuid>` / `lt:<id>`), see lib/matches/tournament-search.ts. */
  tournament: string | null;
  source: FeedSourceFilter;
  status: FeedStatusFilter;
  city: string | null;
};

export const DEFAULT_FEED_FILTERS: FeedFilters = {
  period: "all",
  from: null,
  to: null,
  q: null,
  player: null,
  tournament: null,
  source: "all",
  status: "all",
  city: null,
};

type RawSearchParams = Record<string, string | string[] | undefined>;

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

function oneOf<T extends string>(list: readonly T[], v: string | undefined, fallback: T): T {
  return v && (list as readonly string[]).includes(v) ? (v as T) : fallback;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;

/** `YYYY-MM-DD` that is a real calendar date, else null. */
export function parseIsoDate(v: string | undefined | null): string | null {
  if (!v) return null;
  const m = ISO_DATE.exec(v.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return m[0];
}

/** Calendar arithmetic on `YYYY-MM-DD` strings (timezone-free). */
export function addDaysIso(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/** Today's calendar date in the feed timezone. */
export function feedToday(now: Date): string {
  return formatInTimeZone(now, FEED_TZ, "yyyy-MM-dd");
}

/** Calendar day of an instant in the feed timezone. */
export function feedDayOf(iso: string): string {
  return formatInTimeZone(new Date(iso), FEED_TZ, "yyyy-MM-dd");
}

export function parseFeedFilters(sp: RawSearchParams): FeedFilters {
  let from = parseIsoDate(first(sp.from));
  let to = parseIsoDate(first(sp.to));
  if (from && to && from > to) [from, to] = [to, from];

  const rawPeriod = first(sp.period);
  let period = oneOf(FEED_PERIODS, LEGACY_PERIODS[rawPeriod ?? ""] ?? rawPeriod, "all");
  if (!rawPeriod && (from || to)) period = "custom";
  if (period === "custom" && !from && !to) period = "all";
  if (period !== "custom") {
    from = null;
    to = null;
  }

  const qRaw = first(sp.q)?.replace(/\s+/gu, " ").trim() ?? "";
  const q = qRaw.length > 0 ? qRaw.slice(0, FEED_QUERY_MAX_LENGTH) : null;

  const cityRaw = first(sp.city)?.trim() ?? "";
  const city = cityRaw.length > 0 ? cityRaw.slice(0, 80) : null;

  const playerKey = parsePlayerKey(first(sp.player));
  const tournamentKey = parseTournamentKey(first(sp.tournament));

  return {
    period,
    from,
    to,
    q,
    player: playerKey ? formatPlayerKey(playerKey) : null,
    tournament: tournamentKey ? formatTournamentKey(tournamentKey) : null,
    source: oneOf(FEED_SOURCES, first(sp.source), "all"),
    status: oneOf(FEED_STATUSES, first(sp.status), "all"),
    city,
  };
}

/** True when anything narrows the feed. */
export function hasActiveFilters(f: FeedFilters): boolean {
  return (
    f.period !== "all" ||
    f.q != null ||
    f.player != null ||
    f.tournament != null ||
    f.source !== "all" ||
    f.status !== "all" ||
    f.city != null
  );
}

/** Query string for a feed URL; default values are omitted to keep links short. */
export function feedQueryString(f: FeedFilters, overrides: Partial<FeedFilters> = {}): string {
  const next = { ...f, ...overrides };
  const sp = new URLSearchParams();
  if (next.period !== "all") sp.set("period", next.period);
  if (next.period === "custom") {
    if (next.from) sp.set("from", next.from);
    if (next.to) sp.set("to", next.to);
  }
  if (next.q) sp.set("q", next.q);
  if (next.player) sp.set("player", next.player);
  if (next.tournament) sp.set("tournament", next.tournament);
  if (next.source !== "all") sp.set("source", next.source);
  if (next.status !== "all") sp.set("status", next.status);
  if (next.city) sp.set("city", next.city);
  const qs = sp.toString();
  return qs ? `?${qs}` : "";
}

/**
 * UTC bounds for `event_at`: `gte` inclusive, `lt` exclusive. Presets are
 * whole calendar units around today (Minsk), so they cover past and upcoming
 * matches alike: «Эта неделя» = Monday 00:00 … next Monday 00:00.
 */
export function resolveDateRange(
  f: Pick<FeedFilters, "period" | "from" | "to">,
  now: Date,
): { gte: string | null; lt: string | null } {
  const today = feedToday(now);
  const startOf = (day: string) => fromZonedTime(`${day}T00:00:00`, FEED_TZ).toISOString();
  const tomorrow = addDaysIso(today, 1);
  switch (f.period) {
    case "today":
      return { gte: startOf(today), lt: startOf(tomorrow) };
    case "week": {
      const [y, m, d] = today.split("-").map(Number);
      const isoDow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
      const monday = addDaysIso(today, -isoDow);
      return { gte: startOf(monday), lt: startOf(addDaysIso(monday, 7)) };
    }
    case "month": {
      const [y, m] = today.split("-").map(Number);
      const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
      return { gte: startOf(`${today.slice(0, 7)}-01`), lt: startOf(next) };
    }
    case "custom":
      return {
        gte: f.from ? startOf(f.from) : null,
        lt: f.to ? startOf(addDaysIso(f.to, 1)) : null,
      };
    default:
      return { gte: null, lt: null };
  }
}

// -----------------------------------------------------------------------------
// Row normalisation
// -----------------------------------------------------------------------------

const nullableText = z
  .string()
  .nullable()
  .optional()
  .transform((v) => v ?? null);
const nullableUuid = z
  .string()
  .uuid()
  .nullable()
  .optional()
  .transform((v) => v ?? null);
const intOrNull = z
  .union([z.number(), z.null(), z.undefined()])
  .transform((v) => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : null));

const FeedSetRaw = z.object({ p1: intOrNull, p2: intOrNull, tb_p1: intOrNull, tb_p2: intOrNull });

/** One row of `public.public_match_feed`. */
export const MatchFeedRow = z.object({
  id: z.string().uuid(),
  source: z.enum(["playtennis", "liga_tennisa"]),
  status: z.enum(["played", "upcoming"]),
  event_at: nullableText,
  is_doubles: z
    .boolean()
    .nullable()
    .transform((v) => v ?? false),
  sets: z.array(FeedSetRaw).nullable().catch(null),
  score_note: nullableText,
  winner_side: z
    .union([z.literal(1), z.literal(2), z.null()])
    .catch(null)
    .optional()
    .transform((v) => v ?? null),
  walkover: z
    .boolean()
    .nullable()
    .transform((v) => v ?? false),
  retired: z
    .boolean()
    .nullable()
    .transform((v) => v ?? false),
  dsq: z
    .boolean()
    .nullable()
    .transform((v) => v ?? false),
  s1_p1_id: nullableUuid,
  s1_p1_name: nullableText,
  s1_p1_avatar: nullableText,
  s1_p1_url: nullableText,
  s1_p2_id: nullableUuid,
  s1_p2_name: nullableText,
  s1_p2_avatar: nullableText,
  s1_p2_url: nullableText,
  s2_p1_id: nullableUuid,
  s2_p1_name: nullableText,
  s2_p1_avatar: nullableText,
  s2_p1_url: nullableText,
  s2_p2_id: nullableUuid,
  s2_p2_name: nullableText,
  s2_p2_avatar: nullableText,
  s2_p2_url: nullableText,
  tournament_id: nullableUuid,
  tournament_external_id: nullableText,
  tournament_name: nullableText,
  round_code: nullableText,
  city: nullableText,
  /** Liga Tennisa player ids (upstream), null for our own players. */
  s1_p1_lt: nullableText.optional().transform((v) => v ?? null),
  s1_p2_lt: nullableText.optional().transform((v) => v ?? null),
  s2_p1_lt: nullableText.optional().transform((v) => v ?? null),
  s2_p2_lt: nullableText.optional().transform((v) => v ?? null),
  /** Timeline key (public_match_feed_search): `event_at`, or the end of its Minsk day when time_tbd. */
  sort_at: nullableText,
  /** Upcoming match without a court slot yet; `event_at` is a placeholder (noon, Minsk). */
  time_tbd: z
    .boolean()
    .nullish()
    .transform((v) => v ?? false),
});
export type MatchFeedRow = z.infer<typeof MatchFeedRow>;

export const MATCH_FEED_COLUMNS = Object.keys(MatchFeedRow.shape).join(", ");

export type FeedPlayer = {
  name: string | null;
  /** PlayTennis profile id (own players, or LT players who linked their account). */
  ourId: string | null;
  avatarUrl: string | null;
  /** Public ligatennisa.com profile. */
  externalUrl: string | null;
  /** Liga Tennisa player id — our mirror card lives at /players/lt/{ltId}. */
  ltId: string | null;
  /** Our (PlayTennis) Elo change in this match, see lib/matches/elo-delta.ts. */
  eloDelta: number | null;
  /** Our Elo at match time (before it). */
  eloBefore: number | null;
  /** The league's own Elo change in this match (LT matches), see lib/external-tournaments/lt-elo.ts. */
  ltEloDelta: number | null;
  /** The league's Elo at match time (before it), known only for attributed changes. */
  ltEloBefore: number | null;
};

export type FeedMatch = {
  id: string;
  source: FeedSource;
  status: "played" | "upcoming";
  eventAt: string | null;
  /** Chronological key + cursor part, see lib/matches/timeline.ts. */
  sortAt: string | null;
  /** The day is known, the hour isn't (Liga Tennisa assigns slots as courts free up). */
  timeTbd: boolean;
  isDoubles: boolean;
  sets: DisplaySet[];
  scoreNote: string | null;
  winnerSide: 1 | 2 | null;
  walkover: boolean;
  retired: boolean;
  dsq: boolean;
  sides: [FeedPlayer[], FeedPlayer[]];
  tournament: { name: string | null; href: string } | null;
  roundCode: string | null;
  city: string | null;
  /** Players' live score (lib/matches/live-score.ts), attached for upcoming rows. */
  live?: LiveOverlay | null;
};

function player(
  id: string | null,
  name: string | null,
  avatar: string | null,
  url: string | null,
  lt: string | null,
): FeedPlayer | null {
  if (!id && !name) return null;
  const externalUrl = url && /^https:\/\//u.test(url) ? url : null;
  const ltId = lt && /^\d{1,10}$/u.test(lt) ? lt : null;
  return {
    name,
    ourId: id,
    avatarUrl: avatar && /^https:\/\//u.test(avatar) ? avatar : null,
    externalUrl,
    ltId,
    eloDelta: null,
    eloBefore: null,
    ltEloDelta: null,
    ltEloBefore: null,
  };
}

export function normalizeFeedRow(r: MatchFeedRow): FeedMatch {
  const side = (players: Array<FeedPlayer | null>) =>
    players.filter((p): p is FeedPlayer => p != null);
  const sets: DisplaySet[] = (r.sets ?? [])
    .filter((s) => s.p1 != null && s.p2 != null)
    .map((s) => ({ p1: s.p1 ?? 0, p2: s.p2 ?? 0, tb_p1: s.tb_p1, tb_p2: s.tb_p2 }));

  let tournament: FeedMatch["tournament"] = null;
  if (r.source === "playtennis" && r.tournament_id) {
    tournament = { name: r.tournament_name, href: `/tournaments/${r.tournament_id}` };
  } else if (r.source === "liga_tennisa" && r.tournament_external_id) {
    tournament = {
      name: r.tournament_name,
      href: `/tournaments/lt/${encodeURIComponent(r.tournament_external_id)}`,
    };
  }

  return {
    id: r.id,
    source: r.source,
    status: r.status,
    eventAt: r.event_at,
    sortAt: r.sort_at ?? r.event_at,
    timeTbd: r.time_tbd && r.status === "upcoming",
    isDoubles: r.is_doubles,
    sets,
    scoreNote: r.score_note,
    winnerSide: r.winner_side,
    walkover: r.walkover,
    retired: r.retired,
    dsq: r.dsq,
    sides: [
      side([
        player(r.s1_p1_id, r.s1_p1_name, r.s1_p1_avatar, r.s1_p1_url, r.s1_p1_lt),
        player(r.s1_p2_id, r.s1_p2_name, r.s1_p2_avatar, r.s1_p2_url, r.s1_p2_lt),
      ]),
      side([
        player(r.s2_p1_id, r.s2_p1_name, r.s2_p1_avatar, r.s2_p1_url, r.s2_p1_lt),
        player(r.s2_p2_id, r.s2_p2_name, r.s2_p2_avatar, r.s2_p2_url, r.s2_p2_lt),
      ]),
    ],
    tournament,
    roundCode: r.round_code,
    city: r.city,
    live: null,
  };
}

/** Parse raw view rows; malformed rows are dropped, not thrown. */
export function parseFeedRows(data: unknown[] | null | undefined): FeedMatch[] {
  const out: FeedMatch[] = [];
  for (const raw of data ?? []) {
    const parsed = MatchFeedRow.safeParse(raw);
    if (parsed.success) out.push(normalizeFeedRow(parsed.data));
  }
  return out;
}

/**
 * Where a player name links: our profile wins (own players and LT players who
 * linked their account), then our mirror card of an LT player (it links out to
 * ligatennisa.com itself), else the external profile, else plain text.
 */
export function feedPlayerHref(
  p: Pick<FeedPlayer, "ourId" | "ltId" | "externalUrl">,
): { href: string; external: false } | { href: string; external: true } | null {
  if (p.ourId) return { href: `/players/${p.ourId}`, external: false };
  if (p.ltId) return { href: `/players/lt/${p.ltId}`, external: false };
  if (p.externalUrl) return { href: p.externalUrl, external: true };
  return null;
}

/** Up to two initials for the avatar placeholder. */
export function playerInitials(name: string | null): string {
  const parts = (name ?? "").trim().split(/\s+/u).filter(Boolean);
  if (parts.length === 0) return "?";
  const letters = parts.length === 1 ? [parts[0][0]] : [parts[0][0], parts[parts.length - 1][0]];
  return letters.join("").toUpperCase();
}

// -----------------------------------------------------------------------------
// Day grouping
// -----------------------------------------------------------------------------

export type FeedDayKind = "today" | "yesterday" | "tomorrow" | "date" | "unknown";

export type FeedDayGroup<T> = {
  /** `YYYY-MM-DD` in Europe/Minsk, or null for undated rows. */
  day: string | null;
  kind: FeedDayKind;
  items: T[];
};

/** Consecutive rows (already sorted newest first) bucketed by Minsk calendar day. */
export function groupFeedByDay<T extends { eventAt: string | null }>(
  items: readonly T[],
  now: Date,
): Array<FeedDayGroup<T>> {
  const today = feedToday(now);
  const yesterday = addDaysIso(today, -1);
  const tomorrow = addDaysIso(today, 1);
  const groups: Array<FeedDayGroup<T>> = [];
  for (const item of items) {
    const day = item.eventAt ? feedDayOf(item.eventAt) : null;
    const last = groups[groups.length - 1];
    if (last && last.day === day) {
      last.items.push(item);
      continue;
    }
    const kind: FeedDayKind =
      day == null
        ? "unknown"
        : day === today
          ? "today"
          : day === yesterday
            ? "yesterday"
            : day === tomorrow
              ? "tomorrow"
              : "date";
    groups.push({ day, kind, items: [item] });
  }
  return groups;
}

const FeedPlayerSchema = z.object({
  name: z.string().nullable(),
  ourId: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  externalUrl: z.string().nullable(),
  ltId: z.string().nullable(),
  eloDelta: z.number().int().nullable(),
  eloBefore: z.number().int().nullable(),
  ltEloDelta: z.number().int().nullable(),
  ltEloBefore: z.number().int().nullable(),
});

/** Wire shape of FeedMatch (client-side validation of /api/matches/feed). */
export const FeedMatchSchema = z.object({
  id: z.string(),
  source: z.enum(["playtennis", "liga_tennisa"]),
  status: z.enum(["played", "upcoming"]),
  eventAt: z.string().nullable(),
  sortAt: z.string().nullable(),
  timeTbd: z.boolean(),
  isDoubles: z.boolean(),
  sets: z.array(
    z.object({
      p1: z.number(),
      p2: z.number(),
      tb_p1: z.number().nullable().optional(),
      tb_p2: z.number().nullable().optional(),
    }),
  ),
  scoreNote: z.string().nullable(),
  winnerSide: z.union([z.literal(1), z.literal(2), z.null()]),
  walkover: z.boolean(),
  retired: z.boolean(),
  dsq: z.boolean(),
  sides: z.tuple([z.array(FeedPlayerSchema), z.array(FeedPlayerSchema)]),
  tournament: z.object({ name: z.string().nullable(), href: z.string() }).nullable(),
  roundCode: z.string().nullable(),
  city: z.string().nullable(),
  live: LiveOverlaySchema.nullish(),
}) satisfies z.ZodType<FeedMatch>;

export const FeedChunkResponse = z.object({
  ok: z.literal(true),
  matches: z.array(FeedMatchSchema),
  hasMore: z.boolean(),
});
