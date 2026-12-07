import type { FeedMatch, FeedPlayer } from "@/lib/matches/feed";

// =============================================================================
// What the rating chart tells about one point (tap / hover): the match that
// moved the rating, seen from the chart's player — result, opponents with
// their rating at match time, score viewer first, event — or why there is no
// single match (start rating, adjustment, deleted match, league snapshot that
// covers several results).
//
// Source rows are `FeedMatch` (public_match_feed + deltas), so PlayTennis and
// Liga Tennisa matches read the same way. Pure; IO in chart-points-query.ts.
// =============================================================================

export type ChartLadder = "pt" | "lt";

export type ChartMatchPerson = { name: string; elo: number | null };

export type ChartMatchInfo = {
  id: string;
  source: "pt" | "lt";
  playedAt: string | null;
  won: boolean | null;
  opponents: ChartMatchPerson[];
  partner: ChartMatchPerson | null;
  /** Games viewer first, «6:4 3:6 10:8». */
  score: string | null;
  /** Tournament name; null = friendly (ours). */
  event: string | null;
  walkover: boolean;
  /** The chart player's rating on this ladder right before the match. */
  before: number | null;
};

export type ChartPointNote =
  /** Rating set without a match: quiz, import, manual, decay. */
  | "no_match"
  /** The PlayTennis match was deleted; its change stays in the history. */
  | "deleted"
  /** First observation of the league rating. */
  | "baseline"
  /** League change not tied to one match, and no played match in its window. */
  | "unattributed"
  /** The match exists but is not public / not mirrored. */
  | "not_found";

export type ChartPointInfo =
  | { kind: "match"; matches: ChartMatchInfo[] }
  /** League change over a period: these matches were played in it. */
  | { kind: "period"; matches: ChartMatchInfo[] }
  | { kind: "none"; note: ChartPointNote };

export type ChartPointInfoMap = Record<string, ChartPointInfo>;

export type ChartViewer = { ourId?: string | null; ltId?: string | null };

const isViewer = (p: FeedPlayer, v: ChartViewer) =>
  (v.ourId != null && p.ourId === v.ourId) || (v.ltId != null && p.ltId === v.ltId);

const ratingOf = (p: FeedPlayer, ladder: ChartLadder) =>
  ladder === "pt" ? p.eloBefore : p.ltEloBefore;

const person = (p: FeedPlayer, ladder: ChartLadder): ChartMatchPerson => ({
  name: p.name ?? "—",
  elo: ratingOf(p, ladder),
});

/** One feed match from the chart player's side; null when they did not play in it. */
export function chartMatchInfo(
  m: FeedMatch,
  viewer: ChartViewer,
  ladder: ChartLadder,
): ChartMatchInfo | null {
  const side = m.sides.findIndex((s) => s.some((p) => isViewer(p, viewer)));
  if (side < 0) return null;
  const mine = m.sides[side];
  const theirs = m.sides[side === 0 ? 1 : 0];
  const me = mine.find((p) => isViewer(p, viewer)) ?? null;
  const partner = mine.find((p) => p !== me) ?? null;
  const score = m.sets.map((s) => (side === 0 ? `${s.p1}:${s.p2}` : `${s.p2}:${s.p1}`)).join(" ");
  return {
    id: m.id,
    source: m.source === "liga_tennisa" ? "lt" : "pt",
    playedAt: m.eventAt,
    won: m.winnerSide == null ? null : m.winnerSide === side + 1,
    opponents: theirs.map((p) => person(p, ladder)),
    partner: partner ? person(partner, ladder) : null,
    score: score || null,
    event: m.tournament?.name ?? null,
    walkover: m.walkover,
    before: me ? ratingOf(me, ladder) : null,
  };
}

/** A PlayTennis Elo point (rating_history row). */
export type PtChartPoint = {
  id: string;
  reason: string;
  match_id: string | null;
  external_match_id?: string | null;
  source: "playtennis" | "liga_tennisa";
};

/** Feed ids to load for the PT chart: the match of every match row. */
export function ptPointMatchIds(points: readonly PtChartPoint[]): string[] {
  const ids = points.flatMap((p) =>
    p.reason !== "match" ? [] : [p.match_id ?? p.external_match_id ?? null],
  );
  return [...new Set(ids.filter((x): x is string => x != null))];
}

/** PT chart: every match row → its match; other rows say why there is none. */
export function ptPointInfo(
  points: readonly PtChartPoint[],
  matches: ReadonlyMap<string, FeedMatch>,
  viewer: ChartViewer,
): ChartPointInfoMap {
  const out: ChartPointInfoMap = {};
  for (const p of points) {
    if (p.reason !== "match") {
      out[p.id] = { kind: "none", note: "no_match" };
      continue;
    }
    const id = p.match_id ?? p.external_match_id ?? null;
    const m = id ? matches.get(id) : undefined;
    const info = m ? chartMatchInfo(m, viewer, "pt") : null;
    out[p.id] = info
      ? { kind: "match", matches: [info] }
      : { kind: "none", note: id ? "not_found" : "deleted" };
  }
  return out;
}

/** A league Elo point (external_player_elo_history row). */
export type LtChartPoint = {
  id: string;
  at: string;
  source: "snapshot" | "match";
  matchId: string | null;
  delta: number | null;
};

/** A played league match of the player that may sit inside a snapshot window. */
export type LtWindowMatch = { id: string; playedAt: string | null; played: boolean };

/** How many matches a snapshot tooltip lists at most. */
export const PERIOD_MATCH_LIMIT = 4;

/**
 * Feed ids per league point (oldest → newest, one discipline): the attributed
 * match, or for a plain snapshot the player's played matches between the
 * previous observation and this one (newest first, capped).
 */
export function ltPointMatchIds(
  points: readonly LtChartPoint[],
  matches: readonly LtWindowMatch[],
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  points.forEach((p, i) => {
    if (p.source === "match" && p.matchId) {
      out[p.id] = [p.matchId];
      return;
    }
    if (i === 0) return;
    const from = Date.parse(points[i - 1].at);
    const to = Date.parse(p.at);
    out[p.id] = matches
      .filter((m) => {
        if (!m.played || !m.playedAt) return false;
        const t = Date.parse(m.playedAt);
        return t > from && t <= to;
      })
      .sort((a, b) => Date.parse(b.playedAt ?? "") - Date.parse(a.playedAt ?? ""))
      .slice(0, PERIOD_MATCH_LIMIT)
      .map((m) => m.id);
  });
  return out;
}

/** League chart: attributed points → their match, snapshots → the period's matches. */
export function ltPointInfo(
  points: readonly LtChartPoint[],
  idsByPoint: Readonly<Record<string, string[]>>,
  matches: ReadonlyMap<string, FeedMatch>,
  viewer: ChartViewer,
): ChartPointInfoMap {
  const out: ChartPointInfoMap = {};
  points.forEach((p, i) => {
    const infos = (idsByPoint[p.id] ?? []).flatMap((id) => {
      const m = matches.get(id);
      const info = m ? chartMatchInfo(m, viewer, "lt") : null;
      return info ? [info] : [];
    });
    if (p.source === "match" && infos.length > 0) out[p.id] = { kind: "match", matches: infos };
    else if (infos.length > 0) out[p.id] = { kind: "period", matches: infos };
    else
      out[p.id] = {
        kind: "none",
        note: p.source === "match" ? "not_found" : i === 0 ? "baseline" : "unattributed",
      };
  });
  return out;
}
