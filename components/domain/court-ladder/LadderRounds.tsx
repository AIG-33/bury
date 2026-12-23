import { ArrowDown, ArrowUp, Coffee } from "lucide-react";
import { cn } from "@/lib/utils";
import type { LadderPair } from "@/lib/tournaments/court-ladder";
import type { LadderViewMatch, LadderViewRound } from "@/lib/tournaments/court-ladder-view";
import { LiveScoreStatus, type LiveStatusLabels } from "@/components/match/live-score-status";
import type { LiveOverlay } from "@/lib/matches/live-score";

export type LadderRoundsLabels = {
  round: (n: number) => string;
  court: (n: number) => string;
  rest: string;
  up: string;
  down: string;
  pending: string;
  live: LiveStatusLabels;
};

function pairName(pair: LadderPair, names: Record<string, string | null>): string {
  return pair.map((id) => names[id] ?? "—").join(" / ");
}

/** Where the pair moves after this match (full ladder; null = stays). */
function movement(m: LadderViewMatch, courts: number, won: boolean): "up" | "down" | null {
  if (won) return m.court > 1 ? "up" : null;
  return m.court < courts ? "down" : null;
}

/**
 * Read-only court ladder schedule: rounds (latest first), one card per
 * court with both pairs, score and live status; players resting listed.
 */
export function LadderRounds({
  rounds,
  names,
  labels,
  liveOverlays,
  nowIso,
  showMovement,
}: {
  rounds: LadderViewRound[];
  names: Record<string, string | null>;
  labels: LadderRoundsLabels;
  liveOverlays: Record<string, LiveOverlay>;
  nowIso: string;
  /** Full ladder: show ↑/↓ next to finished pairs. */
  showMovement: boolean;
}) {
  const ordered = [...rounds].sort((a, b) => b.round - a.round);
  return (
    <div className="space-y-2">
      {ordered.map((r, idx) => (
        <details
          key={r.round}
          open={idx === 0}
          className="group/r rounded-2xl border border-ball-100 bg-white shadow-[0_4px_18px_-14px_rgba(15,27,20,0.1)]"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-2xl px-3 py-2 transition hover:bg-ink-50/60 [&::-webkit-details-marker]:hidden">
            <span className="flex min-w-0 items-center gap-2">
              <span className="grid h-6 min-w-6 shrink-0 place-items-center rounded-full bg-ball-100 px-1 font-mono text-[10px] font-bold text-ball-800">
                {r.round}
              </span>
              <span className="truncate font-display text-[14px] font-bold text-ball-900">
                {labels.round(r.round)}
              </span>
            </span>
            {r.start && (
              <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-ink-600">
                {r.start}–{r.end}
              </span>
            )}
          </summary>
          <ul className="grid gap-2 px-3 pb-3 md:grid-cols-2">
            {r.matches.map((m) => {
              const played = m.sa != null && m.sb != null;
              const aWon = played && m.sa! > m.sb!;
              const courts = r.matches.length;
              const side = (pair: LadderPair, score: number | null, won: boolean) => {
                const move = played && showMovement ? movement(m, courts, won) : null;
                return (
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={cn(
                        "min-w-0 text-sm leading-snug [overflow-wrap:anywhere]",
                        played && won ? "font-bold text-ink-900" : "text-ink-700",
                      )}
                    >
                      {pairName(pair, names)}
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      {move === "up" && (
                        <ArrowUp className="h-3.5 w-3.5 text-grass-600" aria-label={labels.up} />
                      )}
                      {move === "down" && (
                        <ArrowDown className="h-3.5 w-3.5 text-clay-600" aria-label={labels.down} />
                      )}
                      <span
                        className={cn(
                          "min-w-7 text-right font-mono text-base font-bold tabular-nums",
                          played && won ? "text-grass-800" : "text-ink-500",
                        )}
                      >
                        {score ?? ""}
                      </span>
                    </span>
                  </div>
                );
              };
              return (
                <li
                  key={m.id}
                  className="min-w-0 rounded-xl border border-ink-100/80 bg-white px-3 py-2 shadow-[0_1px_2px_rgba(20,60,30,0.04)]"
                >
                  <div className="mb-1 flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500">
                    <span>{labels.court(m.court)}</span>
                    {!played && (
                      <LiveScoreStatus
                        id={m.id}
                        initial={liveOverlays[m.id]}
                        hasResult={false}
                        nowIso={nowIso}
                        labels={labels.live}
                        variant="text"
                        size="sm"
                        href={`/m/live/${m.id}`}
                        fallback={
                          <span className="normal-case tracking-normal">{labels.pending}</span>
                        }
                      />
                    )}
                  </div>
                  <div className="space-y-1">
                    {side(m.a, m.sa, aWon)}
                    {side(m.b, m.sb, played && !aWon)}
                  </div>
                </li>
              );
            })}
          </ul>
          {r.rest.length > 0 && (
            <p className="flex items-start gap-1.5 px-3 pb-3 text-xs text-ink-600">
              <Coffee className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-400" />
              <span>
                <span className="font-semibold">{labels.rest}:</span>{" "}
                {r.rest.map((id) => names[id] ?? "—").join(", ")}
              </span>
            </p>
          )}
        </details>
      ))}
    </div>
  );
}
