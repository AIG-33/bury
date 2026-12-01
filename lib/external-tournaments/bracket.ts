// =============================================================================
// Liga Tennisa matches → elimination tree for the visual bracket.
//
// Upstream `position` is only reliable inside full columns: LT lists the
// matches of a round compactly (byes are not stored, see mapLtTournamentResults),
// so a 1/32 column with 16 of 32 matches has positions 0..15. The tree is
// therefore rebuilt from the final down by who advanced: the child feeding
// side N of a match is the previous-round match whose winner plays on side N.
// Position is only a fallback for matches whose next-round match does not
// exist yet (tournament in progress, abandoned draw).
//
// Qualification is a separate LT column whose winners enter first-round
// slots; it becomes a sparse column in front of the main draw, aligned to the
// first-round side each qualifier entered.
// =============================================================================

export type LtBracketInput = {
  id: string;
  round: string;
  position: number | null;
  side1_player1_id: string | null;
  side1_player2_id: string | null;
  side2_player1_id: string | null;
  side2_player2_id: string | null;
  winner_side: 1 | 2 | null;
};

export type LtBracketRound<M> = {
  round: string;
  /** 2^k slots for the round k steps before the final; null = no match (bye / not drawn yet). */
  slots: Array<M | null>;
};

export type LtBracket<M> = {
  /** Two slots per first-round match (one per side); null = direct entry. */
  qualification: Array<M | null> | null;
  /** Earliest main round → final. */
  rounds: LtBracketRound<M>[];
  thirdPlace: M | null;
  /** Qualification matches that could not be traced to a first-round side. */
  looseQualification: M[];
};

/** Rounds before the final: final 0, semifinal 1, quarterfinal 2, round_of_N log2(N) − 1. */
export function ltRoundDepth(round: string): number | null {
  if (round === "final") return 0;
  if (round === "semifinal") return 1;
  if (round === "quarterfinal") return 2;
  const m = /^round_of_(\d+)$/u.exec(round);
  if (!m) return null;
  const k = Math.log2(Number(m[1])) - 1;
  return Number.isInteger(k) && k >= 3 && k <= 10 ? k : null;
}

function sideIds(m: LtBracketInput, side: 1 | 2): string[] {
  const ids =
    side === 1
      ? [m.side1_player1_id, m.side1_player2_id]
      : [m.side2_player1_id, m.side2_player2_id];
  return ids.filter((v): v is string => v != null);
}

/** Players who left this match forward: the winners, or both sides while undecided. */
function advancingIds(m: LtBracketInput): string[] {
  return m.winner_side ? sideIds(m, m.winner_side) : [...sideIds(m, 1), ...sideIds(m, 2)];
}

function overlaps(a: string[], b: string[]): boolean {
  return a.some((id) => b.includes(id));
}

function byPosition<M extends LtBracketInput>(a: M, b: M): number {
  return (
    (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER) ||
    a.id.localeCompare(b.id)
  );
}

/** Put the leftovers of a column at their upstream position when free, else the first free slot. */
function placeRemaining<M extends LtBracketInput>(slots: Array<M | null>, rest: M[]) {
  for (const m of rest) {
    const at =
      m.position != null &&
      m.position >= 0 &&
      m.position < slots.length &&
      slots[m.position] == null
        ? m.position
        : slots.indexOf(null);
    if (at >= 0) slots[at] = m;
  }
}

/**
 * Builds the bracket tree. Returns null when there is no knockout round at
 * all (team meetings, round robin) — those render as a plain list.
 */
export function buildLtBracket<M extends LtBracketInput>(
  matches: readonly M[],
): LtBracket<M> | null {
  const byDepth = new Map<number, M[]>();
  for (const m of matches) {
    const k = ltRoundDepth(m.round);
    if (k == null) continue;
    const list = byDepth.get(k) ?? [];
    list.push(m);
    byDepth.set(k, list);
  }
  if (byDepth.size === 0) return null;
  const maxK = Math.max(...byDepth.keys());

  // columns[k] = round k steps before the final.
  const columns: Array<Array<M | null>> = [];
  for (let k = 0; k <= maxK; k += 1) {
    const slots: Array<M | null> = new Array<M | null>(2 ** k).fill(null);
    const pool = [...(byDepth.get(k) ?? [])].sort(byPosition);
    const used = new Set<string>();
    const parents = k > 0 ? columns[k - 1]! : [];
    parents.forEach((parent, p) => {
      if (!parent) return;
      ([1, 2] as const).forEach((side) => {
        const ids = sideIds(parent, side);
        const child =
          pool.find(
            (c) => !used.has(c.id) && c.winner_side && overlaps(sideIds(c, c.winner_side), ids),
          ) ?? pool.find((c) => !used.has(c.id) && overlaps(advancingIds(c), ids));
        if (!child) return;
        slots[2 * p + side - 1] = child;
        used.add(child.id);
      });
    });
    placeRemaining(
      slots,
      pool.filter((m) => !used.has(m.id)),
    );
    columns.push(slots);
  }

  const first = columns[maxK]!;
  const qualMatches = matches.filter((m) => m.round === "qualification").sort(byPosition);
  let qualification: Array<M | null> | null = null;
  const looseQualification: M[] = [];
  if (qualMatches.length > 0) {
    const qslots: Array<M | null> = new Array<M | null>(first.length * 2).fill(null);
    for (const q of qualMatches) {
      const winners = q.winner_side ? sideIds(q, q.winner_side) : [];
      let at = -1;
      if (winners.length > 0) {
        first.forEach((m, p) => {
          if (!m || at >= 0) return;
          if (overlaps(sideIds(m, 1), winners)) at = 2 * p;
          else if (overlaps(sideIds(m, 2), winners)) at = 2 * p + 1;
        });
      }
      if (at >= 0 && qslots[at] == null) qslots[at] = q;
      else looseQualification.push(q);
    }
    if (qslots.some((s) => s != null)) qualification = qslots;
  }

  return {
    qualification,
    rounds: columns.reverse().map((slots, i) => ({ round: roundCode(maxK - i), slots })),
    thirdPlace: matches.find((m) => m.round === "third_place") ?? null,
    looseQualification,
  };
}

function roundCode(k: number): string {
  if (k === 0) return "final";
  if (k === 1) return "semifinal";
  if (k === 2) return "quarterfinal";
  return `round_of_${2 ** (k + 1)}`;
}

/** Winning side ids of the final, if decided. */
export function ltBracketChampionIds<M extends LtBracketInput>(
  bracket: LtBracket<M>,
): string[] | null {
  const final = bracket.rounds.at(-1)?.slots[0];
  return final?.winner_side ? sideIds(final, final.winner_side) : null;
}
