// =============================================================================
// Token search for /matches (player names and tournament names): every query
// word must occur in the text, in any order, case- and ё/е-insensitive —
// «Иванов Иван» = «Иван Иванов», «иван ив» finds «Иван Иванов».
//
// Mirrors public.match_search_tokens() in
// supabase/migrations/20261203100000_match_feed_text_search.sql: tokens are
// letters/digits only, so they are safe inside LIKE / PostgREST patterns.
// =============================================================================

export const SEARCH_MAX_TOKENS = 6;

const NON_WORD = /[^\p{L}\p{N}]+/u;
const WORD_CHAR = /[\p{L}\p{N}]/u;

/** Lower-case + ё→е, char by char so indexes stay aligned with the source. */
export function normalizeSearchText(s: string): string {
  let out = "";
  for (const ch of s) {
    const lower = ch.toLocaleLowerCase("ru");
    const one = lower.length === ch.length ? lower : ch;
    out += one === "ё" ? "е" : one;
  }
  return out;
}

/** Distinct normalised words of a query, in order, at most SEARCH_MAX_TOKENS. */
export function searchTokens(q: string | null | undefined): string[] {
  if (!q) return [];
  const seen = new Set<string>();
  for (const tok of normalizeSearchText(q).split(NON_WORD)) {
    if (tok && !seen.has(tok)) seen.add(tok);
    if (seen.size >= SEARCH_MAX_TOKENS) break;
  }
  return [...seen];
}

function isWordStart(hay: string, i: number): boolean {
  return i === 0 || !WORD_CHAR.test(hay[i - 1]);
}

function hasWordPrefix(hay: string, tok: string): boolean {
  for (let i = hay.indexOf(tok); i >= 0; i = hay.indexOf(tok, i + 1)) {
    if (isWordStart(hay, i)) return true;
  }
  return false;
}

/** AND over tokens; an empty token list matches nothing. */
export function matchesAllTokens(text: string, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return false;
  const hay = normalizeSearchText(text);
  return tokens.every((t) => hay.includes(t));
}

/**
 * 0 = text starts with the first token and every token starts a word,
 * 1 = every token starts a word (any order), 2 = every token is a substring,
 * 3 = some token is missing.
 */
export function tokenMatchRank(text: string, tokens: readonly string[]): 0 | 1 | 2 | 3 {
  if (tokens.length === 0) return 3;
  const hay = normalizeSearchText(text);
  if (!tokens.every((t) => hay.includes(t))) return 3;
  if (!tokens.every((t) => hasWordPrefix(hay, t))) return 2;
  return hay.startsWith(tokens[0]) ? 0 : 1;
}

export type HighlightPart = { text: string; match: boolean };

/**
 * Split `text` into marked / unmarked parts: one occurrence per token,
 * preferring word starts and occurrences not already covered by a longer token.
 */
export function highlightTokens(text: string, tokens: readonly string[]): HighlightPart[] {
  const hay = normalizeSearchText(text);
  const ranges: Array<[number, number]> = [];
  const overlaps = (s: number, e: number) => ranges.some(([a, b]) => s < b && a < e);

  for (const tok of [...tokens].sort((a, b) => b.length - a.length)) {
    const hits: number[] = [];
    for (let i = hay.indexOf(tok); i >= 0; i = hay.indexOf(tok, i + 1)) hits.push(i);
    if (hits.length === 0) continue;
    const pick =
      hits.find((i) => isWordStart(hay, i) && !overlaps(i, i + tok.length)) ??
      hits.find((i) => !overlaps(i, i + tok.length)) ??
      hits[0];
    ranges.push([pick, pick + tok.length]);
  }
  if (ranges.length === 0) return [{ text, match: false }];

  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }

  const parts: HighlightPart[] = [];
  let at = 0;
  for (const [s, e] of merged) {
    if (s > at) parts.push({ text: text.slice(at, s), match: false });
    parts.push({ text: text.slice(s, e), match: true });
    at = e;
  }
  if (at < text.length) parts.push({ text: text.slice(at), match: false });
  return parts;
}

/**
 * PostgREST `or=(...)` body for free-text feed search on
 * `public_match_feed_search`: all tokens in the players' names OR all tokens
 * in the tournament name. Null when the query has no searchable words.
 */
export function feedTextOrFilter(q: string | null | undefined): string | null {
  const tokens = searchTokens(q);
  if (tokens.length === 0) return null;
  const all = (col: string) => `and(${tokens.map((t) => `${col}.ilike.*${t}*`).join(",")})`;
  return `${all("names_norm")},${all("tournament_norm")}`;
}
