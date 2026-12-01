/** Size of a `round_of_N` code, else null. */
export function roundOfSize(round: string): number | null {
  const m = /^round_of_(\d+)$/u.exec(round);
  return m ? Number(m[1]) : null;
}

/** Display order on the results page: the final on top, qualification and meetings last. */
export function externalRoundRank(round: string): number {
  switch (round) {
    case "final":
      return 0;
    case "third_place":
      return 1;
    case "semifinal":
      return 2;
    case "quarterfinal":
      return 3;
    case "qualification":
      return 100;
    case "group":
      return 101;
    default: {
      const n = roundOfSize(round);
      return n ? 3 + Math.log2(n / 8) : 99;
    }
  }
}

type RoundMatch = { round: string; position: number | null; played_at: string | null };

/** Bucket matches by round in display order; bracket position, then time, within a round. */
export function groupExternalMatchesByRound<T extends RoundMatch>(
  matches: readonly T[],
): Array<{ round: string; matches: T[] }> {
  const buckets = new Map<string, T[]>();
  for (const m of matches) {
    const list = buckets.get(m.round) ?? [];
    list.push(m);
    buckets.set(m.round, list);
  }
  return [...buckets.entries()]
    .sort(([a], [b]) => externalRoundRank(a) - externalRoundRank(b))
    .map(([round, list]) => ({
      round,
      matches: [...list].sort(
        (a, b) =>
          (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER) ||
          (a.played_at ?? "").localeCompare(b.played_at ?? ""),
      ),
    }));
}
