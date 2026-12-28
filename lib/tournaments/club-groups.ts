import { z } from "zod";
import { sortPublicTournaments, tournamentPhase, type PublicOrderRow } from "./public-order";

// =============================================================================
// «По клубам» view of the public tournament list (/tournaments, /m/tournaments):
// one collapsible section per organizing club, each opened at «Сейчас» —
// running and upcoming tournaments first, past ones folded above them.
//
// Section order: clubs with running/upcoming tournaments (soonest first),
// the Liga Tennisa catalogue after them, then clubs with only past ones.
// =============================================================================

/** Section key of the Liga Tennisa catalogue (external tournaments). */
export const LT_CLUB_KEY = "lt";
/** Section key for our tournaments without a club. */
export const NO_CLUB_KEY = "other";

export type ClubGroup<T> = {
  key: string;
  /** Chronological (sortPublicTournaments) rows by phase. */
  past: T[];
  current: T[];
  upcoming: T[];
  /** Section is expanded when nothing is stored for it. */
  defaultOpen: boolean;
  /** Up to `previewSize` rows shown under a collapsed header. */
  preview: T[];
};

const activeOf = <T>(g: { current: T[]; upcoming: T[] }) => g.current.length + g.upcoming.length;

export function groupTournamentsByClub<T extends PublicOrderRow>(
  rows: readonly T[],
  keyOf: (row: T) => string,
  today: string,
  previewSize = 3,
): Array<ClubGroup<T>> {
  const byKey = new Map<string, T[]>();
  for (const r of sortPublicTournaments(rows, today)) {
    const k = keyOf(r);
    const list = byKey.get(k);
    if (list) list.push(r);
    else byKey.set(k, [r]);
  }

  const groups: Array<ClubGroup<T>> = [...byKey].map(([key, items]) => {
    const past = items.filter((r) => tournamentPhase(r, today) === "past");
    const current = items.filter((r) => tournamentPhase(r, today) === "current");
    const upcoming = items.filter((r) => tournamentPhase(r, today) === "upcoming");
    const ahead = [...current, ...upcoming];
    return {
      key,
      past,
      current,
      upcoming,
      defaultOpen: false,
      preview: (ahead.length > 0 ? ahead : [...past].reverse()).slice(0, previewSize),
    };
  });

  const anyActive = groups.some((g) => activeOf(g) > 0);
  for (const g of groups) {
    // LT (hundreds of rows) stays folded; with no club active (e.g. the
    // «Завершённые» tab) every club opens so the page is not all headers.
    g.defaultOpen = g.key !== LT_CLUB_KEY && (activeOf(g) > 0 || !anyActive);
  }

  const tier = (g: ClubGroup<T>) =>
    activeOf(g) > 0 ? (g.key === LT_CLUB_KEY ? 1 : 0) : g.key === LT_CLUB_KEY ? 3 : 2;
  const soonest = (g: ClubGroup<T>) => g.current[0]?.starts_on ?? g.upcoming[0]?.starts_on ?? "";
  const latestPast = (g: ClubGroup<T>) => g.past[g.past.length - 1]?.starts_on ?? "";
  return groups.sort(
    (a, b) =>
      tier(a) - tier(b) ||
      b.current.length - a.current.length ||
      soonest(a).localeCompare(soonest(b)) ||
      latestPast(b).localeCompare(latestPast(a)) ||
      a.key.localeCompare(b.key),
  );
}

export type SectionWindow<T> = {
  /** Past rows rendered (folded behind «Прошедшие»); the most recent ones. */
  past: T[];
  /** Past rows not rendered in the section (reachable via the club view). */
  pastMore: number;
  /** Running + upcoming rows rendered, soonest first. */
  ahead: T[];
  aheadMore: number;
};

/**
 * What a section renders inline: all running/upcoming up to `maxAhead`, the
 * most recent `maxPast` past ones; the rest lives in the club's own
 * timeline (`?club=<key>`) so the big LT catalogue never floods the page.
 */
export function sectionWindow<T>(
  g: Pick<ClubGroup<T>, "past" | "current" | "upcoming">,
  { maxPast, maxAhead }: { maxPast: number; maxAhead: number },
): SectionWindow<T> {
  const ahead = [...g.current, ...g.upcoming];
  const past = maxPast > 0 ? g.past.slice(-maxPast) : [];
  return {
    past,
    pastMore: g.past.length - past.length,
    ahead: ahead.slice(0, maxAhead),
    aheadMore: Math.max(0, ahead.length - maxAhead),
  };
}

export type ListView = "clubs" | "date";

export function parseListView(raw: string | undefined): ListView {
  return raw === "date" ? "date" : "clubs";
}

/** A club key from the URL (`?club=`), or null when malformed. */
export function parseClubKey(raw: string | undefined): string | null {
  return raw && /^[a-z0-9][a-z0-9-]{0,63}$/u.test(raw) ? raw : null;
}

export const CLUB_SECTIONS_STORAGE_KEY = "pt:tournament-club-sections:v1";

const StoredSections = z.record(z.string(), z.boolean());

/** Open/closed map saved in localStorage; anything unexpected reads as empty. */
export function parseStoredSections(raw: string | null): Record<string, boolean> {
  if (!raw) return {};
  try {
    const parsed = StoredSections.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}
