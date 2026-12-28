// =============================================================================
// Centre button «Счёт» of the mobile tab bar: which of MY matches should open.
//
//   open   → one tap goes straight to that match's scoring screen;
//   choose → the sheet lists the candidates first;
//   none   → the sheet offers the generic options only.
//
// Pure and unit-tested; the rows come from score-target-query.ts and are
// re-evaluated in the browser at tap time, so a cached list never opens a
// match that has gone stale meanwhile.
// =============================================================================

import { z } from "zod";
import { feedDayOf, feedToday } from "@/lib/matches/feed";
import { UPCOMING_GRACE_MS } from "@/lib/matches/home";

export const ScoreCandidateSchema = z.object({
  /** matches.id or external_matches.id — the /m/live/<id> param. */
  id: z.string(),
  source: z.enum(["playtennis", "liga_tennisa"]),
  /** Scheduled start; null when only the day (or nothing) is known. */
  at: z.string().nullable(),
  /** Someone is already keeping the live score of this match. */
  scoring: z.boolean(),
  /** No start time, but its one-day tournament is being played today. */
  playingToday: z.boolean(),
  opponents: z.array(z.string()),
  partner: z.string().nullable(),
  tournamentName: z.string().nullable(),
});
export type ScoreCandidate = z.infer<typeof ScoreCandidateSchema>;

export const ScoreCandidatesResponse = z.object({ matches: z.array(ScoreCandidateSchema) });

/** A match starting within this window counts as «about to be played». */
export const SCORE_SOON_MS = 2 * 3600_000;
export const SCORE_CHOICES_MAX = 4;

export type ScorePhase = "scoring" | "now" | "soon" | "later";

export type ScoreChoice = ScoreCandidate & { phase: ScorePhase };

export type ScoreTarget =
  | { kind: "open"; match: ScoreChoice }
  | { kind: "choose"; matches: ScoreChoice[] }
  | { kind: "none" };

/** null — not today's match any more (or not yet). */
export function scorePhase(m: ScoreCandidate, now: Date): ScorePhase | null {
  if (m.scoring) return "scoring";
  if (!m.at) return m.playingToday ? "now" : "later";
  const start = Date.parse(m.at);
  if (!Number.isFinite(start)) return null;
  const t = now.getTime();
  if (start <= t) return t - start <= UPCOMING_GRACE_MS ? "now" : null;
  if (start - t <= SCORE_SOON_MS) return "soon";
  return feedDayOf(m.at) === feedToday(now) ? "later" : null;
}

const ORDER: Record<ScorePhase, number> = { scoring: 0, now: 1, soon: 2, later: 3 };

export function pickScoreTarget(candidates: readonly ScoreCandidate[], now: Date): ScoreTarget {
  const choices = candidates
    .flatMap((m): ScoreChoice[] => {
      const phase = scorePhase(m, now);
      return phase ? [{ ...m, phase }] : [];
    })
    .sort(
      (a, b) =>
        ORDER[a.phase] - ORDER[b.phase] ||
        // Undated rows go after dated ones of the same phase.
        (a.at ?? "9999").localeCompare(b.at ?? "9999") ||
        a.id.localeCompare(b.id),
    );
  if (choices.length === 0) return { kind: "none" };

  const scoring = choices.filter((c) => c.phase === "scoring");
  const started = choices.filter((c) => c.phase === "scoring" || c.phase === "now");
  const active = choices.filter((c) => c.phase !== "later");
  // The score being kept beats matches that have not started yet.
  if (scoring.length === 1 && started.length === 1) return { kind: "open", match: scoring[0] };
  if (active.length === 1) return { kind: "open", match: active[0] };
  return { kind: "choose", matches: choices.slice(0, SCORE_CHOICES_MAX) };
}
