"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Link } from "@/i18n/routing";
import { MatchScoreTiles } from "@/components/domain/match-score";
import { LiveBadge } from "@/components/match/live-badge";
import { useLiveOverlay } from "@/components/match/live-score-provider";
import {
  isLiveMatchComplete,
  liveScoreText,
  overlayPhase,
  type LiveOverlay,
} from "@/lib/matches/live-score";
import type { LiveScoreState } from "@/lib/validators/live-score";

export type LiveStatusLabels = {
  /** «Играют» */
  live: string;
  /** «Ждёт подтверждения» / «Ждёт результат Лиги» */
  finished: string;
  /** aria template: «Лайв-счёт {score}» */
  scoreAria: string;
};

/**
 * Status slot of a match card: the players' live score when there is one
 * (pulsing «Играют» + finished sets + the set in progress), the finished
 * live score while the result is pending, else `fallback` — whatever the
 * card shows without a live score (time-based «Играют», «Предстоит», …).
 * Updates in real time inside <LiveScoresProvider>.
 */
export function LiveScoreStatus({
  id,
  initial,
  hasResult,
  nowIso,
  labels,
  fallback = null,
  variant = "tiles",
  size = "md",
  onDark = false,
  href,
  className,
}: {
  id: string;
  initial?: LiveOverlay | null;
  /** The official result is in — the live score is not shown any more. */
  hasResult: boolean;
  nowIso: string;
  labels: LiveStatusLabels;
  fallback?: ReactNode;
  /** tiles — score tiles under the badge (cards); text — «6:4 2:1» next to it (rows). */
  variant?: "tiles" | "text";
  size?: "sm" | "md";
  onDark?: boolean;
  /** Opens the live screen (only where the card itself is not a link). */
  href?: string;
  className?: string;
}) {
  const overlay = useLiveOverlay(id, initial);
  const phase = overlayPhase(overlay, { hasResult }, new Date(nowIso));
  if (!overlay || !phase) return <>{fallback}</>;
  const body = renderStatus(overlay, phase, labels, variant, size, onDark, className);
  return href ? (
    <Link href={href as never} className="shrink-0 transition-opacity active:opacity-80">
      {body}
    </Link>
  ) : (
    body
  );
}

function renderStatus(
  overlay: LiveOverlay,
  phase: "live" | "finished",
  labels: LiveStatusLabels,
  variant: "tiles" | "text",
  size: "sm" | "md",
  onDark: boolean,
  className: string | undefined,
) {
  const text = liveScoreText(overlay.state);

  if (variant === "text") {
    return (
      <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)}>
        {phase === "live" ? (
          <LiveBadge label={labels.live} size="sm" onDark={onDark} />
        ) : (
          <FinishedChip label={labels.finished} onDark={onDark} />
        )}
        <span
          aria-label={labels.scoreAria.replace("{score}", text)}
          className={cn(
            "font-mono text-[12px] font-bold tabular-nums",
            onDark ? "text-white" : phase === "live" ? "text-clay-600" : "text-ink-700",
          )}
        >
          {text}
        </span>
      </span>
    );
  }

  return (
    <span
      className={cn("flex flex-col items-end gap-1", className)}
      aria-label={labels.scoreAria.replace("{score}", text)}
    >
      {phase === "live" ? (
        <LiveBadge label={labels.live} size={size === "sm" ? "sm" : "md"} onDark={onDark} />
      ) : (
        <FinishedChip label={labels.finished} onDark={onDark} />
      )}
      <LiveScoreTiles state={overlay.state} live={phase === "live"} size={size} />
    </span>
  );
}

function FinishedChip({ label, onDark }: { label: string; onDark: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-2 py-[3px] text-[10px] font-bold leading-none",
        onDark ? "bg-white/20 text-white" : "bg-ink-50 text-ink-600 ring-1 ring-ink-100",
      )}
    >
      {label}
    </span>
  );
}

/** Finished sets as regular tiles + the set in progress in the live (clay) accent. */
export function LiveScoreTiles({
  state,
  live,
  size = "md",
  pulse = false,
}: {
  state: LiveScoreState;
  live: boolean;
  size?: "sm" | "md";
  /** Pulsing dot on the set in progress (when there is no «Играют» badge next to it). */
  pulse?: boolean;
}) {
  const showCurrent = live && !isLiveMatchComplete(state);
  const cell = size === "sm" ? "min-w-[22px] px-1 text-[11.5px]" : "min-w-[28px] px-1.5 text-[13.5px]";
  return (
    <span className="flex shrink-0 items-stretch gap-[3px]">
      <MatchScoreTiles sets={state.sets} size={size} />
      {showCurrent ? (
        <span className="relative flex flex-col rounded-md bg-clay-50 ring-1 ring-clay-300">
          {pulse ? (
            <span aria-hidden className="absolute -right-1 -top-1 flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-clay-500 opacity-70 motion-reduce:animate-none" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-clay-500" />
            </span>
          ) : null}
          <span
            className={`flex flex-1 items-center justify-center py-[2.5px] font-mono font-extrabold leading-none tabular-nums text-clay-700 ${cell}`}
          >
            {state.current.p1}
          </span>
          <span aria-hidden className="border-t border-clay-200" />
          <span
            className={`flex flex-1 items-center justify-center py-[2.5px] font-mono font-extrabold leading-none tabular-nums text-clay-700 ${cell}`}
          >
            {state.current.p2}
          </span>
        </span>
      ) : null}
    </span>
  );
}
