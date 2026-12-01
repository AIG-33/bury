// =============================================================================
// Player suggestions for the /matches search combobox: `player=` key parsing,
// suggestion rows → UI shape, ranking, match highlighting and the PostgREST
// filter that narrows the feed to one person. Framework-free, unit-tested.
//
// Keys: `pt:<profile uuid>` — a PlayTennis player (also covers Liga Tennisa
// matches when they linked their LT account: those feed rows carry our id);
// `lt:<upstream id>` — a Liga Tennisa player without a PlayTennis account.
// =============================================================================

import { z } from "zod";

export const PLAYER_SUGGESTION_LIMIT = 8;
export const PLAYER_QUERY_MIN = 2;
export const PLAYER_QUERY_MAX = 80;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const LT_ID = /^\d{1,10}$/u;

export type PlayerKey = { kind: "pt"; id: string } | { kind: "lt"; id: string };

export function parsePlayerKey(raw: string | null | undefined): PlayerKey | null {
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

export function formatPlayerKey(key: PlayerKey): string {
  return `${key.kind}:${key.id}`;
}

/**
 * PostgREST `or=(...)` filter for feed rows where the player sits in any of
 * the four slots. Ids are validated by parsePlayerKey, so no escaping needed.
 */
export function playerFeedOrFilter(key: PlayerKey): string {
  const col = key.kind === "pt" ? "id" : "lt";
  return ["s1_p1", "s1_p2", "s2_p1", "s2_p2"].map((s) => `${s}_${col}.eq.${key.id}`).join(",");
}

/** Validated `?q=` of the suggestions endpoint. */
export const PlayerSearchQuery = z.object({
  q: z
    .string()
    .transform((v) => v.replace(/\s+/gu, " ").trim())
    .pipe(z.string().min(PLAYER_QUERY_MIN).max(PLAYER_QUERY_MAX)),
});

/** One row of `search_match_feed_players()` / `public_match_feed_players`. */
export const PlayerSuggestionRow = z.object({
  player_key: z.string(),
  player_id: z.string().uuid().nullable(),
  lt_external_id: z.string().nullable(),
  display_name: z.string().nullable(),
  avatar_url: z.string().nullable(),
  matches_count: z.number().int().nonnegative(),
  pt_matches: z.number().int().nonnegative(),
  lt_matches: z.number().int().nonnegative(),
});
export type PlayerSuggestionRow = z.infer<typeof PlayerSuggestionRow>;

export type PlayerSuggestion = {
  key: string;
  name: string;
  avatarUrl: string | null;
  /** True for PlayTennis accounts (own players and linked LT players). */
  isOurs: boolean;
  matches: number;
  ptMatches: number;
  ltMatches: number;
};

export const PlayerSuggestion = z.object({
  key: z.string(),
  name: z.string(),
  avatarUrl: z.string().nullable(),
  isOurs: z.boolean(),
  matches: z.number().int().nonnegative(),
  ptMatches: z.number().int().nonnegative(),
  ltMatches: z.number().int().nonnegative(),
});

export const PlayerSuggestionsResponse = z.object({
  ok: z.literal(true),
  players: z.array(PlayerSuggestion),
});

function safeAvatar(url: string | null): string | null {
  return url && /^https:\/\//u.test(url) ? url : null;
}

/** Rows → suggestions; rows with an invalid key or no name are dropped. */
export function parseSuggestionRows(data: unknown[] | null | undefined): PlayerSuggestion[] {
  const out: PlayerSuggestion[] = [];
  for (const raw of data ?? []) {
    const parsed = PlayerSuggestionRow.safeParse(raw);
    if (!parsed.success) continue;
    const r = parsed.data;
    const key = parsePlayerKey(r.player_key);
    const name = r.display_name?.trim();
    if (!key || !name) continue;
    out.push({
      key: formatPlayerKey(key),
      name,
      avatarUrl: key.kind === "pt" ? safeAvatar(r.avatar_url) : null,
      isOurs: key.kind === "pt",
      matches: r.matches_count,
      ptMatches: r.pt_matches,
      ltMatches: r.lt_matches,
    });
  }
  return out;
}

function normalize(s: string): string {
  return s.toLocaleLowerCase("ru").replace(/ё/gu, "е");
}

/** 0 = whole name starts with q, 1 = some word starts with q, 2 = substring, 3 = no match. */
export function matchRank(name: string, q: string): number {
  const n = normalize(name);
  const needle = normalize(q.trim());
  if (!needle) return 3;
  if (n.startsWith(needle)) return 0;
  if (n.split(/[\s-]+/u).some((w) => w.startsWith(needle))) return 1;
  return n.includes(needle) ? 2 : 3;
}

/**
 * Final order of the dropdown: first/last-name prefix matches first, then by
 * matches played, then alphabetically. Duplicate keys are collapsed (first wins).
 */
export function rankSuggestions(
  list: readonly PlayerSuggestion[],
  q: string,
  limit = PLAYER_SUGGESTION_LIMIT,
): PlayerSuggestion[] {
  const seen = new Set<string>();
  const unique = list.filter((p) => (seen.has(p.key) ? false : (seen.add(p.key), true)));
  return unique
    .map((p) => ({ p, rank: matchRank(p.name, q) <= 1 ? 0 : 1 }))
    .sort(
      (a, b) =>
        a.rank - b.rank || b.p.matches - a.p.matches || a.p.name.localeCompare(b.p.name, "ru"),
    )
    .slice(0, limit)
    .map((x) => x.p);
}

/**
 * Split `name` around the matched part of `q` for <mark> highlighting. Prefers
 * a match at the start of a word; case- and ё-insensitive.
 */
export function highlightParts(name: string, q: string): Array<{ text: string; match: boolean }> {
  const needle = normalize(q.trim());
  if (!needle) return [{ text: name, match: false }];
  const hay = normalize(name);
  let idx = -1;
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) {
    if (idx < 0) idx = i;
    if (i === 0 || /[\s-]/u.test(hay[i - 1])) {
      idx = i;
      break;
    }
  }
  if (idx < 0) return [{ text: name, match: false }];
  const parts = [
    { text: name.slice(0, idx), match: false },
    { text: name.slice(idx, idx + needle.length), match: true },
    { text: name.slice(idx + needle.length), match: false },
  ];
  return parts.filter((p) => p.text.length > 0);
}
