// =============================================================================
// Tournament suggestions for the /matches search combobox and the
// `tournament=` feed filter. Framework-free, unit-tested.
//
// Keys: `pt:<tournament uuid>` — our public tournament;
// `lt:<upstream id>` — a Liga Tennisa tournament (external_tournaments.external_id).
// =============================================================================

import { z } from "zod";
import { PlayerSuggestion } from "@/lib/matches/player-search";
import { searchTokens, tokenMatchRank } from "@/lib/matches/text-search";

export const TOURNAMENT_SUGGESTION_LIMIT = 6;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const LT_ID = /^\d{1,10}$/u;

export type TournamentKey = { kind: "pt"; id: string } | { kind: "lt"; id: string };

export function parseTournamentKey(raw: string | null | undefined): TournamentKey | null {
  if (!raw) return null;
  const v = raw.trim();
  const sep = v.indexOf(":");
  if (sep < 0) return null;
  const kind = v.slice(0, sep);
  const id = v.slice(sep + 1);
  if (kind === "pt" && UUID.test(id)) return { kind: "pt", id: id.toLowerCase() };
  if (kind === "lt" && LT_ID.test(id)) return { kind: "lt", id };
  return null;
}

export function formatTournamentKey(key: TournamentKey): string {
  return `${key.kind}:${key.id}`;
}

/**
 * Equality filters that narrow `public_match_feed` to one tournament. Ids are
 * validated by parseTournamentKey, so no escaping needed.
 */
export function tournamentFeedFilters(key: TournamentKey): Array<[column: string, value: string]> {
  return key.kind === "pt"
    ? [["tournament_id", key.id]]
    : [
        ["source", "liga_tennisa"],
        ["tournament_external_id", key.id],
      ];
}

const IsoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/u)
  .nullable();

/** One row of `search_match_feed_tournaments()` / `public_match_feed_tournaments`. */
export const TournamentSuggestionRow = z.object({
  tournament_key: z.string(),
  source: z.enum(["playtennis", "liga_tennisa"]),
  name: z.string().nullable(),
  starts_on: IsoDate,
  ends_on: IsoDate,
  matches_count: z.number().int().nonnegative(),
});

export const TournamentSuggestion = z.object({
  key: z.string(),
  name: z.string(),
  source: z.enum(["playtennis", "liga_tennisa"]),
  startsOn: IsoDate,
  endsOn: IsoDate,
  matches: z.number().int().nonnegative(),
});
export type TournamentSuggestion = z.infer<typeof TournamentSuggestion>;

/** `GET /api/matches/suggest` body: both combobox groups. */
export const MatchSuggestResponse = z.object({
  ok: z.literal(true),
  players: z.array(PlayerSuggestion),
  tournaments: z.array(TournamentSuggestion),
});
export type MatchSuggestResponse = z.infer<typeof MatchSuggestResponse>;

/** Rows → suggestions; rows with an invalid key, a source mismatch or no name are dropped. */
export function parseTournamentRows(data: unknown[] | null | undefined): TournamentSuggestion[] {
  const out: TournamentSuggestion[] = [];
  for (const raw of data ?? []) {
    const parsed = TournamentSuggestionRow.safeParse(raw);
    if (!parsed.success) continue;
    const r = parsed.data;
    const key = parseTournamentKey(r.tournament_key);
    const name = r.name?.trim();
    if (!key || !name) continue;
    if ((key.kind === "pt") !== (r.source === "playtennis")) continue;
    out.push({
      key: formatTournamentKey(key),
      name,
      source: r.source,
      startsOn: r.starts_on,
      endsOn: r.ends_on ?? r.starts_on,
      matches: r.matches_count,
    });
  }
  return out;
}

/**
 * Dropdown order: word-prefix matches first, then the newest tournament, then
 * the busiest. Duplicate keys are collapsed (first wins).
 */
export function rankTournaments(
  list: readonly TournamentSuggestion[],
  q: string,
  limit = TOURNAMENT_SUGGESTION_LIMIT,
): TournamentSuggestion[] {
  const tokens = searchTokens(q);
  const seen = new Set<string>();
  return list
    .filter((t) => (seen.has(t.key) ? false : (seen.add(t.key), true)))
    .map((t) => ({ t, rank: tokenMatchRank(t.name, tokens) }))
    .filter((x) => x.rank < 3)
    .sort(
      (a, b) =>
        (a.rank <= 1 ? 0 : 1) - (b.rank <= 1 ? 0 : 1) ||
        (b.t.startsOn ?? "").localeCompare(a.t.startsOn ?? "") ||
        b.t.matches - a.t.matches ||
        a.t.name.localeCompare(b.t.name, "ru"),
    )
    .slice(0, limit)
    .map((x) => x.t);
}

function utcDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** «28 нояб. – 7 дек. 2026 г.» / «Nov 28 – Dec 7, 2026»; one day → that day; none → "". */
export function formatTournamentDates(
  startsOn: string | null,
  endsOn: string | null,
  locale: string,
): string {
  const start = startsOn ?? endsOn;
  if (!start) return "";
  const end = endsOn && endsOn >= start ? endsOn : start;
  const fmt = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  return start === end ? fmt.format(utcDate(start)) : fmt.formatRange(utcDate(start), utcDate(end));
}
