import type { RunStep } from "./run-steps";

/**
 * The tournament page, where a tournament is run (docs/TZ.md §5.5a), opened at
 * a step. Locale-less. The step only matters to people who can manage it.
 */
export function tournamentRunPath(
  id: string,
  { step, mobile = false }: { step?: RunStep; mobile?: boolean } = {},
): string {
  return `${mobile ? "/m" : ""}/tournaments/${id}${step ? `?step=${step}` : ""}`;
}
