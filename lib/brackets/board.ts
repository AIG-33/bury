// =============================================================================
// Serializable view model of a knockout bracket, shared by our tournaments
// (components/domain/playoff-bracket.tsx) and Liga Tennisa mirrors
// (components/domain/external-tournament-detail.tsx). Adapters turn their own
// match rows into this shape; components/domain/bracket-board.tsx renders it.
//
// Column i has 2^(n-1-i) slots for an n-column main draw; slot j of column
// i+1 is fed by slots 2j and 2j+1 of column i. A qualification column, when
// present, comes first and has two slots per first-round match.
// =============================================================================

import type { DisplaySet } from "@/lib/tournaments/score-format";
import type { LiveOverlay } from "@/lib/validators/live-score";

export type BoardEntrant = {
  name: string;
  href: string | null;
  /** href leaves the site (opens in a new tab). */
  external: boolean;
  /** Link to the PlayTennis profile shown as a small badge next to an external name. */
  badgeHref: string | null;
  /** Rating at match time (before it); not shown on pending cards or the champion. */
  elo?: number | null;
  /** Hint of that number, e.g. «Рейтинг на момент матча». */
  eloTitle?: string;
};

export type BoardSide = {
  entrants: BoardEntrant[];
  /** Shown instead of a name when `entrants` is empty. */
  placeholder: "tbd" | "bye" | null;
  winner: boolean;
};

export type BoardMatch = {
  id: string;
  sides: [BoardSide, BoardSide];
  sets: DisplaySet[];
  decided: boolean;
  walkover: boolean;
  retired: boolean;
  /** Raw score text when it could not be parsed into sets. */
  note: string | null;
  /** Not drawn yet: dashed card, sides filled from the feeding matches' winners. */
  pending: boolean;
  /** Started, no result yet — «Играют» (lib/matches/live.ts). */
  live?: boolean;
  /** Players' live score (match_live_scores), updated in real time on the board. */
  liveScore?: LiveOverlay | null;
};

export type BoardColumn = {
  key: string;
  title: string;
  /** Chip label for the stage switcher («1/8», «QF»). */
  short: string;
  kind: "qualification" | "main";
  slots: Array<BoardMatch | null>;
};

export type BoardData = {
  columns: BoardColumn[];
  thirdPlace: BoardMatch | null;
  champion: BoardEntrant[] | null;
  /** Server render time — the live-score staleness reference. */
  nowIso?: string;
};

const TBD_SIDE: BoardSide = { entrants: [], placeholder: "tbd", winner: false };

function winnerSide(m: BoardMatch | null | undefined): BoardSide {
  const w = m?.sides.find((s) => s.winner);
  return w ? { entrants: w.entrants, placeholder: null, winner: false } : TBD_SIDE;
}

/**
 * Fills holes in main-draw columns after the first one with pending cards
 * whenever something feeds into them, so in-progress brackets show who is
 * already through. Holes in the first column (byes) stay empty.
 */
export function fillPendingSlots(columns: BoardColumn[]): BoardColumn[] {
  const out: BoardColumn[] = [];
  columns.forEach((col, i) => {
    const prev = out[i - 1];
    if (col.kind !== "main" || !prev || prev.kind !== "main") {
      out.push(col);
      return;
    }
    out.push({
      ...col,
      slots: col.slots.map((slot, j) => {
        if (slot) return slot;
        const a = prev.slots[2 * j];
        const b = prev.slots[2 * j + 1];
        if (!a && !b) return null;
        return {
          id: `${col.key}-pending-${j}`,
          sides: [winnerSide(a), winnerSide(b)],
          sets: [],
          decided: false,
          walkover: false,
          retired: false,
          note: null,
          pending: true,
        };
      }),
    });
  });
  return out;
}
