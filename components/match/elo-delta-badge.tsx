import { formatEloDelta } from "@/lib/matches/elo-delta";
import { cn } from "@/lib/utils";

/**
 * «(+12)» green / «(−12)» red next to a player's name; renders nothing for 0 / null.
 * `pill` is the secondary form «PT +12» used when the league's own change is
 * the main one (Liga Tennisa cards of linked players).
 */
export function EloDeltaBadge({
  delta,
  aria,
  hint,
  variant = "paren",
  label,
  className,
}: {
  delta: number | null | undefined;
  /** e.g. `Эло +12` — receives the signed value. */
  aria: (signed: string) => string;
  hint: string;
  variant?: "paren" | "pill";
  /** Pill prefix, e.g. «PT». */
  label?: string;
  className?: string;
}) {
  const view = formatEloDelta(delta);
  if (!view) return null;
  const tone = view.tone === "up" ? "text-grass-700" : "text-red-600";
  if (variant === "pill") {
    return (
      <span
        role="img"
        aria-label={aria(view.signed)}
        title={hint}
        className={cn(
          "inline-flex shrink-0 items-center gap-0.5 rounded-full bg-ink-50 px-1.5 py-px font-mono text-[9.5px] font-bold tabular-nums leading-[14px] ring-1 ring-ink-100",
          className,
        )}
      >
        {label ? <span className="text-ink-500">{label}</span> : null}
        <span className={tone}>{view.signed}</span>
      </span>
    );
  }
  return (
    <span
      role="img"
      aria-label={aria(view.signed)}
      title={hint}
      className={cn("shrink-0 font-mono text-[11px] font-bold tabular-nums", tone, className)}
    >
      {view.text}
    </span>
  );
}

export type PlayerEloDeltaLabels = {
  pt: { aria: (signed: string) => string; hint: string };
  lt: { aria: (signed: string) => string; hint: string };
  ptShort: string;
};

/**
 * Deltas after a name. PlayTennis matches: our change «(+12)». Liga Tennisa
 * matches: the league's change «(+12)» and, for linked players, ours as «PT +16».
 */
export function PlayerEloDeltas({
  league,
  ours,
  isLt,
  labels,
}: {
  league: number | null | undefined;
  ours: number | null | undefined;
  isLt: boolean;
  labels: PlayerEloDeltaLabels;
}) {
  if (!isLt) return <EloDeltaBadge delta={ours} {...labels.pt} />;
  if (league == null && ours == null) return null;
  return (
    <span className="inline-flex shrink-0 items-baseline gap-1">
      <EloDeltaBadge delta={league} {...labels.lt} />
      <EloDeltaBadge
        delta={ours}
        {...labels.pt}
        variant="pill"
        label={labels.ptShort}
        className="self-center"
      />
    </span>
  );
}
