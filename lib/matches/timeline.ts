// =============================================================================
// Chronological match feed («от сейчас»): oldest → newest by `sort_at`, opened
// around the current moment, paged in both directions with keyset cursors on
// (sort_at, id). Framework-free — the queries live in feed-query.ts.
//
//   * open:        N rows before now (newest of the past) + N rows from now on
//   * ?before=c:   N rows right before cursor c («Показать раньше»)
//   * ?after=c:    N rows right after cursor c («Показать позже»)
//
// `sort_at` = event_at, except time-TBD matches which sort at the end of their
// Minsk day (after the matches with a real time).
// =============================================================================

export type FeedCursor = { at: string; id: string };
export type TimelineRequest =
  | { kind: "around" }
  | { kind: "before"; cursor: FeedCursor }
  | { kind: "after"; cursor: FeedCursor };

const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export function formatCursor(c: FeedCursor): string {
  return `${c.at}~${c.id}`;
}

/** `<iso timestamp>~<uuid>`; anything else (filter injection, junk) → null. */
export function parseCursor(raw: string | null | undefined): FeedCursor | null {
  if (!raw) return null;
  const sep = raw.lastIndexOf("~");
  if (sep < 0) return null;
  // URLSearchParams turns a literal "+" offset into a space.
  const at = raw
    .slice(0, sep)
    .trim()
    .replace(/ (\d{2}(?::?\d{2})?)$/u, "+$1");
  const id = raw.slice(sep + 1).trim();
  if (!ISO_TS.test(at) || !UUID.test(id) || Number.isNaN(Date.parse(at))) return null;
  return { at, id: id.toLowerCase() };
}

type RawSearchParams = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function parseTimelineRequest(sp: RawSearchParams): TimelineRequest {
  const before = parseCursor(first(sp.before));
  if (before) return { kind: "before", cursor: before };
  const after = parseCursor(first(sp.after));
  if (after) return { kind: "after", cursor: after };
  return { kind: "around" };
}

/**
 * PostgREST `or=(...)` body for rows strictly before / after a cursor in
 * (sort_at, id) order. Values are validated by parseCursor.
 */
export function cursorOrFilter(side: "before" | "after", c: FeedCursor): string {
  const op = side === "before" ? "lt" : "gt";
  return `sort_at.${op}."${c.at}",and(sort_at.eq."${c.at}",id.${op}.${c.id})`;
}

export type TimelineItem = { id: string; sortAt: string | null };

export function itemCursor(item: TimelineItem): FeedCursor | null {
  return item.sortAt ? { at: item.sortAt, id: item.id } : null;
}

function key(item: TimelineItem): number {
  return item.sortAt ? Date.parse(item.sortAt) : Number.POSITIVE_INFINITY;
}

/** Ascending (sort_at, id) — the order every timeline chunk is rendered in. */
export function compareTimeline(a: TimelineItem, b: TimelineItem): number {
  return key(a) - key(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Merge chunks into one ascending list without duplicates (a row can come twice on races). */
export function mergeTimeline<T extends TimelineItem>(...chunks: ReadonlyArray<readonly T[]>): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const chunk of chunks) {
    for (const item of chunk) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
    }
  }
  return out.sort(compareTimeline);
}

/**
 * Where «Сейчас» sits in an ascending list: index of the first item at or
 * after `now` (items.length when everything is in the past). Null when the
 * loaded range doesn't reach the current moment — e.g. a page opened with
 * ?before= deep in the past, or an all-past list that still has newer rows.
 */
export function nowMarkerIndex(
  items: readonly TimelineItem[],
  now: Date,
  more: { before: boolean; after: boolean },
): number | null {
  const t = now.getTime();
  const idx = items.findIndex((i) => key(i) >= t);
  const at = idx < 0 ? items.length : idx;
  const reachesFromBelow = at > 0 || !more.before;
  const reachesFromAbove = at < items.length || !more.after;
  return reachesFromBelow && reachesFromAbove ? at : null;
}
