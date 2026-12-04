// =============================================================================
// Liga Tennisa results → `external_tournaments` + `external_players` +
// `external_matches`.
//
//   * Finished tournaments come from `/api/tournaments/playedTournaments?page=N`
//     (50 per page, newest first). Draws and scores come from the Next.js data
//     route of the public tournament page
//     (`/_next/data/{buildId}/tournaments/{id}.json`, ~30 KB) — the only
//     per-tournament source; `/api/matches` ignores filters and returns the
//     whole history (~150 MB).
//   * Everything below `fetch*` / `sync*` is pure and unit-tested on trimmed
//     real payloads in __tests__/fixtures.
//
// Privacy: from each entrant only the upstream id and the public name are
// kept, and only for players who appear in a stored match. Avatars, levels,
// calibration metadata and anything else in the payload are dropped by the
// validators. Nothing here touches our Elo or rating_history.
// =============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  LT_BASE_URL,
  LT_PROFILE_URL_PREFIX,
  LT_USER_AGENT,
  LtUpstreamError,
  UPSTREAM_TIMEOUT_MS,
  fetchWithTimeout,
} from "@/lib/rating/external/liga-tennisa";
import {
  LT_SOURCE,
  LT_TOURNAMENT_SPAN_DAYS,
  addDays,
  mapLtTournament,
  type ExternalTournamentUpsert,
} from "@/lib/external-tournaments/liga-tennisa";
import {
  ExternalMatchScore,
  LtMatch,
  LtPlayedTournament,
  LtRegisteredPlayer,
  LtTournamentPageProps,
  type ExternalMatchScore as ExternalMatchScoreT,
} from "@/lib/validators/external-tournaments";

/** First season mirrored with full results. */
export const LT_RESULTS_SINCE = "2026-01-01";
export const LT_API_PLAYED = `${LT_BASE_URL}/api/tournaments/playedTournaments`;
/** Finished tournaments re-read for late score fixes during this many days… */
export const LT_RECENT_DAYS = 7;
/** …on every 3-hourly cron run (anything below the cron interval). */
export const LT_REFRESH_AFTER_HOURS = 2;

const LT_TYPE_DOUBLES = 201;
const UNKNOWN_PLAYER_PREFIX = "LT #";

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

export function parseLtPlayedPage(json: unknown): LtPlayedTournament[] {
  if (!Array.isArray(json)) throw new LtUpstreamError("liga_tennisa_schema_mismatch", 200);
  const items: LtPlayedTournament[] = [];
  for (const row of json) {
    const parsed = LtPlayedTournament.safeParse(row);
    if (parsed.success) items.push(parsed.data);
  }
  if (json.length > 0 && items.length === 0) {
    throw new LtUpstreamError("liga_tennisa_schema_mismatch", 200);
  }
  return items;
}

export type LtTournamentPage = {
  props: LtTournamentPageProps;
  matches: LtMatch[];
  players: LtRegisteredPlayer[];
  /** Every upstream match passed validation — only then may missing ids be deleted. */
  complete: boolean;
};

/** Validate `{ pageProps }` of the tournament data route; null for a 404-style payload. */
export function parseLtTournamentPage(json: unknown): LtTournamentPage | null {
  if (typeof json !== "object" || json === null || !("pageProps" in json)) return null;
  const parsed = LtTournamentPageProps.safeParse((json as { pageProps: unknown }).pageProps);
  if (!parsed.success) return null;
  const matches: LtMatch[] = [];
  for (const raw of parsed.data.tournamentMatches) {
    const m = LtMatch.safeParse(raw);
    if (m.success) matches.push(m.data);
  }
  const players: LtRegisteredPlayer[] = [];
  for (const raw of parsed.data.registeredPlayers) {
    const p = LtRegisteredPlayer.safeParse(raw);
    if (p.success) players.push(p.data);
  }
  return {
    props: parsed.data,
    matches,
    players,
    complete: matches.length === parsed.data.tournamentMatches.length,
  };
}

export type LtRoundContext = {
  /** Matches per bracket column, in stage order. */
  bracketSizes: number[];
  qualStageCount: number;
  thirdPlaceMatchId: number | null;
};

/**
 * Round code for a match. Columns are counted back from the final
 * (k = 0 final, 1 semifinal, 2 quarterfinal, k ≥ 3 → round of 2^(k+1)).
 * Columns wider than a knockout round allows (team meetings, round-robin
 * «Laver Cup» style events) and stage-less matches become `group`.
 */
export function ltRoundOf(matchId: number, stage: number | null, ctx: LtRoundContext): string {
  if (ctx.thirdPlaceMatchId != null && matchId === ctx.thirdPlaceMatchId) return "third_place";
  const last = ctx.bracketSizes.length - 1;
  if (stage == null || stage < 0 || stage > last) return "group";
  if (stage < ctx.qualStageCount) return "qualification";
  const k = last - stage;
  if ((ctx.bracketSizes[stage] ?? 0) > 2 ** k) return "group";
  if (k === 0) return "final";
  if (k === 1) return "semifinal";
  if (k === 2) return "quarterfinal";
  return `round_of_${2 ** (k + 1)}`;
}

const SET_RE = /^(\d{1,2})-(\d{1,2})$/u;
const POINT_RE = /^(\d{1,2})-(\d{1,2}) W$/iu;
const WALKOVER_RE = /^w\s*\/\s*o\.?$/iu;
const RETIRED_RE = /\s*ret\.?$/iu;

export function normaliseLtScore(raw: string | null): string | null {
  const s = raw?.replace(/\s+/gu, " ").trim() ?? "";
  return s.length > 0 ? s : null;
}

/** LT writes «1-0 W» for a walkover; One Point Slam events use it for real one-point results. */
export function isLtPointScore(raw: string | null): boolean {
  const s = normaliseLtScore(raw);
  return s != null && POINT_RE.test(s);
}

/**
 * Upstream score text (always side 1 first) → `ExternalMatchScore`.
 * Returns null when the text is empty or not parseable — the raw text is
 * still stored and shown as-is.
 */
export function parseLtScore(
  raw: string | null,
  opts: { pointFormat?: boolean } = {},
): ExternalMatchScoreT | null {
  const s = normaliseLtScore(raw);
  if (!s) return null;
  if (WALKOVER_RE.test(s)) return { sets: [], walkover: true, retired: false };
  const point = POINT_RE.exec(s);
  if (point) {
    return opts.pointFormat
      ? { sets: [{ p1: Number(point[1]), p2: Number(point[2]) }], walkover: false, retired: false }
      : { sets: [], walkover: true, retired: false };
  }
  const retired = RETIRED_RE.test(s);
  const body = s.replace(RETIRED_RE, "").trim();
  const sets: ExternalMatchScoreT["sets"] = [];
  for (const part of body.length > 0 ? body.split(" ") : []) {
    const m = SET_RE.exec(part);
    if (!m) return null;
    sets.push({ p1: Number(m[1]), p2: Number(m[2]) });
  }
  if (sets.length === 0 && !retired) return null;
  const parsed = ExternalMatchScore.safeParse({ sets, walkover: false, retired });
  return parsed.success ? parsed.data : null;
}

export function ltWinnerSide(m: LtMatch): 1 | 2 | null {
  if (m.winner_id == null) return null;
  if (m.winner_id === m.player1_id || m.winner_id === m.player3_id) return 1;
  if (m.winner_id === m.player2_id || m.winner_id === m.player4_id) return 2;
  return null;
}

export function ltDisplayName(p: Pick<LtRegisteredPlayer, "first_name" | "last_name">) {
  const name = [p.first_name, p.last_name]
    .filter((v): v is string => Boolean(v))
    .join(" ")
    .replace(/\s+/gu, " ")
    .trim();
  return name.length > 0 ? name.slice(0, 200) : null;
}

function minskDate(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Minsk" }).format(d);
}

export type ExternalPlayerUpsert = {
  source: typeof LT_SOURCE;
  external_id: string;
  display_name: string;
  profile_url: string;
};

export type ExternalMatchDraft = {
  external_id: string;
  round: string;
  stage_index: number | null;
  position: number | null;
  played_at: string | null;
  /** Upstream player ids per side (1 for singles, up to 2 for doubles). */
  side1: string[];
  side2: string[];
  score_text: string | null;
  score: ExternalMatchScoreT | null;
  winner_side: 1 | 2 | null;
};

export type ExternalTournamentResultsUpsert = ExternalTournamentUpsert & {
  winner_name: string | null;
  finalist_name: string | null;
  matches_count: number;
};

export type LtTournamentResults = {
  tournament: ExternalTournamentResultsUpsert;
  players: ExternalPlayerUpsert[];
  matches: ExternalMatchDraft[];
  /** Upstream page parsed without dropping rows — required before deleting stored matches. */
  complete: boolean;
};

/**
 * Map one tournament page to rows. Byes and empty slots (a side without a
 * player) are skipped; only players of kept matches are returned.
 * `winnerNameFallback` (the archive's «winnerName») is used when there is
 * no decided final, e.g. team events.
 */
export function mapLtTournamentResults(
  page: LtTournamentPage,
  opts: { winnerNameFallback?: string | null } = {},
): LtTournamentResults | null {
  const card = mapLtTournament(page.props.tournament);
  if (!card) return null;
  const doubles = page.props.tournament.tournament_type === LT_TYPE_DOUBLES;

  const ctx: LtRoundContext = {
    bracketSizes: page.props.brackets.map((col) => col.length),
    qualStageCount: page.props.qualStageCount ?? 0,
    thirdPlaceMatchId: page.props.thirdPlaceMatchId,
  };
  // Older events leave `stage` null and only place the match in a bracket column.
  const slotOf = new Map<number, { column: number; position: number }>();
  page.props.brackets.forEach((col, column) => {
    col.forEach((slot, position) => {
      if (slot.matchId != null) slotOf.set(slot.matchId, { column, position });
    });
  });

  const real = page.matches.filter((m) => m.player1_id != null && m.player2_id != null);
  const scored = real.filter((m) => normaliseLtScore(m.score) != null);
  const pointFormat = scored.length > 0 && scored.every((m) => isLtPointScore(m.score));

  const nameOf = new Map<number, string>();
  for (const p of page.players) {
    const name = ltDisplayName(p);
    if (name) nameOf.set(p.id, name);
  }

  const used = new Set<number>();
  const matches: ExternalMatchDraft[] = real.map((m) => {
    const side1 = [m.player1_id, doubles ? m.player3_id : null].filter(
      (v): v is number => v != null,
    );
    const side2 = [m.player2_id, doubles ? m.player4_id : null].filter(
      (v): v is number => v != null,
    );
    for (const id of [...side1, ...side2]) used.add(id);
    const slot = slotOf.get(m.id);
    const stage = m.stage ?? slot?.column ?? null;
    const round = ltRoundOf(m.id, stage, ctx);
    return {
      external_id: String(m.id),
      round,
      stage_index: round === "third_place" || round === "group" ? null : stage,
      position: slot?.position ?? null,
      played_at: m.time && !Number.isNaN(Date.parse(m.time)) ? m.time : null,
      side1: side1.map(String),
      side2: side2.map(String),
      score_text: normaliseLtScore(m.score),
      score: parseLtScore(m.score, { pointFormat }),
      winner_side: ltWinnerSide(m),
    };
  });

  const players: ExternalPlayerUpsert[] = [...used].map((id) => ({
    source: LT_SOURCE,
    external_id: String(id),
    display_name: nameOf.get(id) ?? `${UNKNOWN_PLAYER_PREFIX}${id}`,
    profile_url: `${LT_PROFILE_URL_PREFIX}/${id}`,
  }));

  const sideName = (ids: string[]) =>
    ids.map((id) => nameOf.get(Number(id)) ?? `${UNKNOWN_PLAYER_PREFIX}${id}`).join(" / ");
  const final = matches.find((m) => m.round === "final" && m.winner_side != null);
  const winnerName = final
    ? sideName(final.winner_side === 1 ? final.side1 : final.side2)
    : (opts.winnerNameFallback?.replace(/\s+/gu, " ").trim() ?? null) || null;
  const finalistName = final ? sideName(final.winner_side === 1 ? final.side2 : final.side1) : null;

  let endsOn = card.ends_on;
  if (card.status === "finished") {
    const days = matches
      .map((m) => (m.played_at ? minskDate(m.played_at) : null))
      .filter((d): d is string => d != null && d >= card.starts_on)
      .sort();
    endsOn = days.at(-1) ?? addDays(card.starts_on, LT_TOURNAMENT_SPAN_DAYS);
  }

  return {
    tournament: {
      ...card,
      ends_on: endsOn,
      winner_name: winnerName,
      finalist_name: finalistName,
      matches_count: matches.length,
    },
    players,
    matches,
    complete: page.complete,
  };
}

export type ExternalMatchRowUpsert = {
  source: typeof LT_SOURCE;
  external_id: string;
  external_tournament_id: string;
  round: string;
  stage_index: number | null;
  position: number | null;
  played_at: string | null;
  side1_player1_id: string | null;
  side1_player2_id: string | null;
  side2_player1_id: string | null;
  side2_player2_id: string | null;
  score_text: string | null;
  score: ExternalMatchScoreT | null;
  winner_side: 1 | 2 | null;
  /** First time a result was stored (see lt-elo.ts); kept across updates. */
  result_seen_at?: string | null;
};

export type StoredExternalMatch = Omit<ExternalMatchRowUpsert, "source" | "external_tournament_id">;

export function hasLtResult(m: Pick<ExternalMatchRowUpsert, "winner_side" | "score">): boolean {
  return m.winner_side != null || Boolean(m.score?.walkover) || (m.score?.sets.length ?? 0) > 0;
}

/**
 * Carries `result_seen_at` over from the stored row; stamps `now` when a
 * result shows up for the first time (new match with a score, or a score
 * appearing on a scheduled one).
 */
export function stampResultSeen(
  rows: readonly ExternalMatchRowUpsert[],
  stored: readonly StoredExternalMatch[],
  now: string,
): ExternalMatchRowUpsert[] {
  const byId = new Map(stored.map((m) => [m.external_id, m] as const));
  return rows.map((row) => {
    const prev = byId.get(row.external_id);
    const seen =
      prev?.result_seen_at ?? (hasLtResult(row) && !(prev && hasLtResult(prev)) ? now : null);
    return { ...row, result_seen_at: seen };
  });
}

export type ExternalMatchDiff = {
  added: ExternalMatchRowUpsert[];
  updated: ExternalMatchRowUpsert[];
  unchanged: number;
  /** external_id of stored matches to delete. */
  removed: string[];
};

function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    const entries = Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
      a.localeCompare(b),
    );
    return `{${entries.map(([k, val]) => `${JSON.stringify(k)}:${canonicalJson(val)}`).join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

function sameInstant(a: string | null, b: string | null): boolean {
  if (a == null || b == null) return a === b;
  return Date.parse(a) === Date.parse(b);
}

function sameMatch(stored: StoredExternalMatch, next: ExternalMatchRowUpsert): boolean {
  return (
    stored.round === next.round &&
    stored.stage_index === next.stage_index &&
    stored.position === next.position &&
    sameInstant(stored.played_at, next.played_at) &&
    stored.side1_player1_id === next.side1_player1_id &&
    stored.side1_player2_id === next.side1_player2_id &&
    stored.side2_player1_id === next.side2_player1_id &&
    stored.side2_player2_id === next.side2_player2_id &&
    stored.score_text === next.score_text &&
    stored.winner_side === next.winner_side &&
    canonicalJson(stored.score) === canonicalJson(next.score)
  );
}

/**
 * Stored vs freshly mapped matches of one tournament, keyed by the upstream
 * match id. Removals are only reported when `allowRemoval` (the page parsed
 * completely) and never wipe a tournament from an empty page — an upstream
 * glitch must not erase a draw we already mirror.
 */
export function diffExternalMatches(
  stored: StoredExternalMatch[],
  next: ExternalMatchRowUpsert[],
  opts: { allowRemoval: boolean },
): ExternalMatchDiff {
  const byId = new Map(stored.map((m) => [m.external_id, m] as const));
  const nextIds = new Set(next.map((m) => m.external_id));
  const diff: ExternalMatchDiff = { added: [], updated: [], unchanged: 0, removed: [] };
  for (const row of next) {
    const prev = byId.get(row.external_id);
    if (!prev) diff.added.push(row);
    else if (sameMatch(prev, row)) diff.unchanged += 1;
    else diff.updated.push(row);
  }
  if (opts.allowRemoval && next.length > 0) {
    diff.removed = stored.map((m) => m.external_id).filter((id) => !nextIds.has(id));
  }
  return diff;
}

// ---------------------------------------------------------------------------
// IO
// ---------------------------------------------------------------------------

async function fetchJson(url: string): Promise<unknown> {
  let resp: Response;
  try {
    resp = await fetchWithTimeout(url, UPSTREAM_TIMEOUT_MS);
  } catch (err) {
    throw new LtUpstreamError("liga_tennisa_unreachable", 0, err);
  }
  if (!resp.ok) throw new LtUpstreamError("liga_tennisa_bad_status", resp.status);
  try {
    return await resp.json();
  } catch (err) {
    throw new LtUpstreamError("liga_tennisa_invalid_json", resp.status, err);
  }
}

export async function fetchLtPlayedPage(page: number): Promise<LtPlayedTournament[]> {
  return parseLtPlayedPage(await fetchJson(`${LT_API_PLAYED}?page=${page}`));
}

/** Next.js build id of ligatennisa.com — part of every data-route URL, changes on each deploy. */
export async function fetchLtBuildId(): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const resp = await fetch(`${LT_BASE_URL}/tournaments`, {
      headers: { Accept: "text/html", "User-Agent": LT_USER_AGENT },
      signal: ctrl.signal,
      cache: "no-store",
    });
    if (!resp.ok) throw new LtUpstreamError("liga_tennisa_bad_status", resp.status);
    const html = await resp.text();
    const m = /"buildId":"([A-Za-z0-9_-]+)"/u.exec(html);
    if (!m?.[1]) throw new LtUpstreamError("liga_tennisa_build_id_missing", resp.status);
    return m[1];
  } catch (err) {
    if (err instanceof LtUpstreamError) throw err;
    throw new LtUpstreamError("liga_tennisa_unreachable", 0, err);
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchLtTournamentPage(
  id: string,
  buildId: string,
): Promise<LtTournamentPage | null> {
  return parseLtTournamentPage(
    await fetchJson(`${LT_BASE_URL}/_next/data/${buildId}/tournaments/${id}.json`),
  );
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

type DbError = { message: string } | null;

const STORED_MATCH_COLUMNS =
  "external_id, round, stage_index, position, played_at, side1_player1_id, side1_player2_id, side2_player1_id, side2_player2_id, score_text, score, winner_side, result_seen_at";

export type LtTournamentUpsertStats = {
  matches: number;
  added: number;
  updated: number;
  removed: number;
  players: number;
};

/** Idempotent upsert of one tournament with its players and matches. */
export async function upsertLtTournamentResults(
  service: SupabaseClient,
  results: LtTournamentResults,
): Promise<LtTournamentUpsertStats> {
  const now = new Date().toISOString();
  const { data: tRow, error: tErr } = (await service
    .from("external_tournaments")
    .upsert({ ...results.tournament, synced_at: now, results_synced_at: now } as never, {
      onConflict: "source,external_id",
    })
    .select("id")
    .single()) as { data: { id: string } | null; error: DbError };
  if (tErr || !tRow) throw new Error(`external_tournaments upsert failed: ${tErr?.message}`);

  const playerIds = new Map<string, string>();
  if (results.players.length > 0) {
    // Parallel workers share players; a stable row order keeps their locks from deadlocking.
    const players = [...results.players].sort((a, b) => a.external_id.localeCompare(b.external_id));
    const upsertPlayers = () =>
      service
        .from("external_players")
        .upsert(players as never, { onConflict: "source,external_id" })
        .select("id, external_id") as unknown as Promise<{
        data: Array<{ id: string; external_id: string }> | null;
        error: DbError;
      }>;
    let { data, error } = await upsertPlayers();
    if (error?.message.includes("deadlock")) ({ data, error } = await upsertPlayers());
    if (error) throw new Error(`external_players upsert failed: ${error.message}`);
    for (const p of data ?? []) playerIds.set(p.external_id, p.id);
  }

  const ref = (ids: string[], i: number) => {
    const ext = ids[i];
    return ext ? (playerIds.get(ext) ?? null) : null;
  };
  const rows: ExternalMatchRowUpsert[] = results.matches.map((m) => ({
    source: LT_SOURCE,
    external_id: m.external_id,
    external_tournament_id: tRow.id,
    round: m.round,
    stage_index: m.stage_index,
    position: m.position,
    played_at: m.played_at,
    side1_player1_id: ref(m.side1, 0),
    side1_player2_id: ref(m.side1, 1),
    side2_player1_id: ref(m.side2, 0),
    side2_player2_id: ref(m.side2, 1),
    score_text: m.score_text,
    score: m.score,
    winner_side: m.winner_side,
  }));
  const { data: stored, error: readErr } = (await service
    .from("external_matches")
    .select(STORED_MATCH_COLUMNS)
    .eq("external_tournament_id", tRow.id)) as {
    data: StoredExternalMatch[] | null;
    error: DbError;
  };
  if (readErr) throw new Error(`external_matches read failed: ${readErr.message}`);

  const diff = diffExternalMatches(stored ?? [], rows, { allowRemoval: results.complete });
  const changed = stampResultSeen([...diff.added, ...diff.updated], stored ?? [], now);
  if (changed.length > 0) {
    const { error } = (await service
      .from("external_matches")
      .upsert(changed as never, { onConflict: "source,external_id" })) as { error: DbError };
    if (error) throw new Error(`external_matches upsert failed: ${error.message}`);
  }

  // Redraws on the league side drop match ids — mirror that.
  if (diff.removed.length > 0) {
    const { error: staleErr } = (await service
      .from("external_matches")
      .delete()
      .eq("external_tournament_id", tRow.id)
      .in("external_id", diff.removed)) as { error: DbError };
    if (staleErr) throw new Error(`external_matches cleanup failed: ${staleErr.message}`);
  }

  return {
    matches: rows.length,
    added: diff.added.length,
    updated: diff.updated.length,
    removed: diff.removed.length,
    players: results.players.length,
  };
}

export type LtResultsSyncOptions = {
  since?: string;
  /** Archive pages to scan (50 tournaments each). */
  maxPages?: number;
  /** Tournament pages to fetch per run. */
  maxDetails?: number;
  /** Finished tournaments that ended within this many days are re-checked… */
  recentDays?: number;
  /** …at most once per this many hours. */
  refreshAfterHours?: number;
  concurrency?: number;
};

export type LtResultsSyncResult = {
  archive_rows: number;
  candidates: number;
  synced: number;
  failed: number;
  matches: number;
  matches_added: number;
  matches_updated: number;
  matches_removed: number;
  players: number;
  /** Non-fatal problems (archive unavailable, per-tournament failures). */
  errors: string[];
};

type KnownRow = {
  external_id: string;
  status: string;
  ends_on: string | null;
  results_synced_at: string | null;
};

/**
 * Pick tournaments whose results need a (re)fetch: everything in progress,
 * finished ones we have never synced (or saw before they finished), and
 * recently finished ones whose last sync is older than `refreshAfterHours`.
 * Pure — exported for tests.
 */
export function pickLtResultCandidates(
  archive: LtPlayedTournament[],
  known: KnownRow[],
  opts: {
    since: string;
    today: string;
    now: number;
    recentDays: number;
    refreshAfterHours: number;
  },
): string[] {
  const byId = new Map(known.map((r) => [r.external_id, r] as const));
  const out: string[] = known.filter((r) => r.status === "in_progress").map((r) => r.external_id);
  const seen = new Set(out);
  const recentFrom = addDays(opts.today, -opts.recentDays);
  const staleBefore = opts.now - opts.refreshAfterHours * 3600_000;
  for (const row of archive) {
    const id = String(row.id);
    if (seen.has(id) || row.start_date.slice(0, 10) < opts.since) continue;
    const ours = byId.get(id);
    const due =
      !ours ||
      ours.status !== "finished" ||
      !ours.results_synced_at ||
      ((ours.ends_on ?? "") >= recentFrom && Date.parse(ours.results_synced_at) < staleBefore);
    if (due) {
      out.push(id);
      seen.add(id);
    }
  }
  return out;
}

export async function syncLigaTennisaResults(
  service: SupabaseClient,
  options: LtResultsSyncOptions = {},
): Promise<LtResultsSyncResult> {
  const since = options.since ?? LT_RESULTS_SINCE;
  const maxPages = options.maxPages ?? 2;
  const maxDetails = options.maxDetails ?? 40;
  const concurrency = options.concurrency ?? 3;

  // Without the archive the in-progress tournaments can still be refreshed.
  const archive: LtPlayedTournament[] = [];
  let archiveError: string | null = null;
  try {
    for (let page = 1; page <= maxPages; page += 1) {
      const rows = await fetchLtPlayedPage(page);
      if (rows.length === 0) break;
      archive.push(...rows);
    }
  } catch (err) {
    archiveError = `archive: ${err instanceof Error ? err.message : "unknown_error"}`;
    console.error("[external-tournaments] liga_tennisa archive fetch failed", {
      message: archiveError,
    });
  }
  const winnerById = new Map(archive.map((r) => [String(r.id), r.winnerName] as const));

  const { data: known, error } = (await service
    .from("external_tournaments")
    .select("external_id, status, ends_on, results_synced_at")
    .eq("source", LT_SOURCE)
    .gte("starts_on", since)) as { data: KnownRow[] | null; error: DbError };
  if (error) throw new Error(`external_tournaments read failed: ${error.message}`);

  const candidates = pickLtResultCandidates(archive, known ?? [], {
    since,
    today: new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Minsk" }).format(new Date()),
    now: Date.now(),
    recentDays: options.recentDays ?? LT_RECENT_DAYS,
    refreshAfterHours: options.refreshAfterHours ?? LT_REFRESH_AFTER_HOURS,
  }).slice(0, maxDetails);

  const result: LtResultsSyncResult = {
    archive_rows: archive.length,
    candidates: candidates.length,
    synced: 0,
    failed: 0,
    matches: 0,
    matches_added: 0,
    matches_updated: 0,
    matches_removed: 0,
    players: 0,
    errors: archiveError ? [archiveError] : [],
  };
  if (candidates.length === 0) return result;

  let buildId = await fetchLtBuildId();
  const loadPage = async (id: string) => {
    try {
      return await fetchLtTournamentPage(id, buildId);
    } catch (err) {
      if (!(err instanceof LtUpstreamError) || err.status !== 404) throw err;
      buildId = await fetchLtBuildId();
      return fetchLtTournamentPage(id, buildId);
    }
  };

  const queue = [...candidates];
  const worker = async () => {
    for (let id = queue.shift(); id != null; id = queue.shift()) {
      try {
        const page = await loadPage(id);
        const mapped = page
          ? mapLtTournamentResults(page, { winnerNameFallback: winnerById.get(id) ?? null })
          : null;
        if (!mapped) {
          result.failed += 1;
          result.errors.push(`${id}: page_unavailable`);
          continue;
        }
        const stats = await upsertLtTournamentResults(service, mapped);
        result.synced += 1;
        result.matches += stats.matches;
        result.matches_added += stats.added;
        result.matches_updated += stats.updated;
        result.matches_removed += stats.removed;
        result.players += stats.players;
      } catch (err) {
        const message = err instanceof Error ? err.message : "unknown_error";
        result.failed += 1;
        result.errors.push(`${id}: ${message}`);
        console.error("[external-tournaments] liga_tennisa results sync failed", {
          external_id: id,
          message,
        });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, candidates.length) }, worker));
  return result;
}
