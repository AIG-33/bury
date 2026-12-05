/**
 * Profile «ladder switch»: which rating (PlayTennis / Liga Tennisa) and which
 * discipline the profile chart and match list show, read from `?r=` / `?d=`,
 * plus the per-ladder chart summary and match filter.
 */

import type { MyMatch } from "@/lib/rating/my-matches";

export type Ladder = "pt" | "lt";
export type LadderDiscipline = "singles" | "doubles";
export type LadderKey = `${Ladder}-${LadderDiscipline}`;

export const LADDER_KEYS: readonly LadderKey[] = [
  "pt-singles",
  "pt-doubles",
  "lt-singles",
  "lt-doubles",
];

export type LadderSelection = { ladder: Ladder; discipline: LadderDiscipline };

/** Unknown values fall back to PlayTennis singles; LT only when the account is linked. */
export function parseLadderSelection(
  r: string | null | undefined,
  d: string | null | undefined,
  ltLinked: boolean,
): LadderSelection {
  return {
    ladder: r === "lt" && ltLinked ? "lt" : "pt",
    discipline: d === "doubles" ? "doubles" : "singles",
  };
}

export const ladderKey = (s: LadderSelection): LadderKey => `${s.ladder}-${s.discipline}`;

/** Query string for a selection; defaults are omitted so the plain URL stays canonical. */
export function ladderQuery(current: string, s: LadderSelection): string {
  const q = new URLSearchParams(current);
  if (s.ladder === "lt") q.set("r", "lt");
  else q.delete("r");
  if (s.discipline === "doubles") q.set("d", "doubles");
  else q.delete("d");
  const out = q.toString();
  return out ? `?${out}` : "";
}

/**
 * Matches that moved this ladder: PlayTennis — our matches plus league matches
 * that carry a PT change; Liga Tennisa — league matches only.
 */
export function ladderMatches(
  s: LadderSelection,
  pt: readonly MyMatch[],
  lt: readonly MyMatch[],
): MyMatch[] {
  const doubles = s.discipline === "doubles";
  const rows =
    s.ladder === "lt"
      ? lt.filter((m) => m.source === "lt")
      : [...pt.filter((m) => m.source === "pt"), ...lt.filter((m) => m.ptDelta != null)];
  return rows.filter((m) => m.isDoubles === doubles);
}

export type ChartPoint = {
  at: string;
  elo: number;
  /** Rating before this point, when known. */
  before?: number | null;
};

export type ChartSummary = { values: number[]; delta: number };

const DAY_MS = 86_400_000;

/**
 * Oldest → newest values for the sparkline and the change over the last
 * `windowDays`: latest value minus the rating at the window start (the last
 * point before it, else the first in-window point's `before`, else its value).
 */
export function chartSummary(
  points: readonly ChartPoint[],
  nowMs: number,
  windowDays = 30,
): ChartSummary {
  const sorted = points
    .filter((p) => Number.isFinite(Date.parse(p.at)))
    .slice()
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const values = sorted.map((p) => p.elo);
  if (sorted.length === 0) return { values, delta: 0 };
  const from = nowMs - windowDays * DAY_MS;
  const inWindow = sorted.findIndex((p) => Date.parse(p.at) >= from);
  if (inWindow === -1) return { values, delta: 0 };
  const first = sorted[inWindow];
  const base = inWindow > 0 ? sorted[inWindow - 1].elo : (first.before ?? first.elo);
  return { values, delta: sorted[sorted.length - 1].elo - base };
}
