import { eloAfter, formatEloDelta } from "@/lib/matches/elo-delta";
import { cn } from "@/lib/utils";

/** «Эло на момент матча: 1513 → 1525» — receives before and after. */
export type EloAtMatchLabel = (before: number, after: number) => string;

/**
 * «1513 (+12)»: the rating at match time (muted) and the change, green / red.
 * Renders nothing when neither is known; a zero change shows the rating only.
 * `pill` is the secondary form «PT 1513 +12» used when the league's own
 * change is the main one (Liga Tennisa cards of linked players).
 */
export function EloDeltaBadge({
  delta,
  before,
  aria,
  hint,
  atMatch,
  variant = "paren",
  label,
  className,
}: {
  delta: number | null | undefined;
  /** Rating right before the match. */
  before?: number | null;
  /** e.g. `Эло +12` — receives the signed value. */
  aria: (signed: string) => string;
  hint: string;
  atMatch?: EloAtMatchLabel;
  variant?: "paren" | "pill";
  /** Pill prefix, e.g. «PT». */
  label?: string;
  className?: string;
}) {
  const view = formatEloDelta(delta);
  const pre = before != null && Number.isFinite(before) ? Math.round(before) : null;
  if (!view && pre == null) return null;
  const tone = view?.tone === "up" ? "text-grass-700" : "text-red-600";
  const after = eloAfter(pre, delta);
  const atText = pre != null && after != null && atMatch ? atMatch(pre, after) : null;
  const ariaLabel = [view ? aria(view.signed) : null, atText].filter(Boolean).join(", ");
  const title = atText ? `${atText} · ${hint}` : hint;
  if (variant === "pill") {
    return (
      <span
        role="img"
        aria-label={ariaLabel}
        title={title}
        className={cn(
          "inline-flex shrink-0 items-center gap-0.5 rounded-full bg-ink-50 px-1.5 py-px font-mono text-[9.5px] font-bold tabular-nums leading-[14px] ring-1 ring-ink-100",
          className,
        )}
      >
        {label ? <span className="text-ink-500">{label}</span> : null}
        {pre != null ? <span className="font-semibold text-ink-400">{pre}</span> : null}
        {view ? <span className={tone}>{view.signed}</span> : null}
      </span>
    );
  }
  return (
    <span
      role="img"
      aria-label={ariaLabel}
      title={title}
      className={cn(
        "inline-flex shrink-0 items-baseline gap-[3px] font-mono text-[11px] font-bold tabular-nums",
        className,
      )}
    >
      {pre != null ? <span className="text-[10.5px] font-semibold text-ink-400">{pre}</span> : null}
      {view ? <span className={tone}>{view.text}</span> : null}
    </span>
  );
}

/** A player's rating at match time next to their name, muted «1480». */
export function RatingAtMatch({
  elo,
  title,
  className,
}: {
  elo: number | null | undefined;
  title?: string;
  className?: string;
}) {
  if (elo == null || !Number.isFinite(elo)) return null;
  return (
    <span
      title={title}
      className={cn(
        "ml-1 shrink-0 font-mono text-[10.5px] font-semibold tabular-nums text-ink-400",
        className,
      )}
    >
      {Math.round(elo)}
    </span>
  );
}

export type EloDeltaLabelSet = {
  aria: (signed: string) => string;
  hint: string;
  atMatch?: EloAtMatchLabel;
};

export type PlayerEloDeltaLabels = {
  pt: EloDeltaLabelSet;
  lt: EloDeltaLabelSet;
  ptShort: string;
};

/**
 * Ratings after a name. PlayTennis matches: ours «1513 (+12)». Liga Tennisa
 * matches: the league's «1600 (+12)» and, for linked players, ours as
 * «PT 1513 +16».
 */
export function PlayerEloDeltas({
  league,
  leagueBefore,
  ours,
  oursBefore,
  isLt,
  labels,
  stack = false,
}: {
  league: number | null | undefined;
  leagueBefore?: number | null;
  ours: number | null | undefined;
  oursBefore?: number | null;
  isLt: boolean;
  labels: PlayerEloDeltaLabels;
  /** League and PT numbers on two lines, right-aligned (narrow right columns). */
  stack?: boolean;
}) {
  if (!isLt) return <EloDeltaBadge delta={ours} before={oursBefore} {...labels.pt} />;
  if (league == null && ours == null && leagueBefore == null && oursBefore == null) return null;
  return (
    <span
      className={
        stack
          ? "inline-flex shrink-0 flex-col items-end gap-0.5"
          : "inline-flex shrink-0 items-baseline gap-1"
      }
    >
      <EloDeltaBadge delta={league} before={leagueBefore} {...labels.lt} />
      <EloDeltaBadge
        delta={ours}
        before={oursBefore}
        {...labels.pt}
        variant="pill"
        label={labels.ptShort}
        className={stack ? undefined : "self-center"}
      />
    </span>
  );
}
