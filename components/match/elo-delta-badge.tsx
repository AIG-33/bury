import { formatEloDelta } from "@/lib/matches/elo-delta";
import { cn } from "@/lib/utils";

/** «(+12)» green / «(−12)» red next to a player's name; renders nothing for 0 / null. */
export function EloDeltaBadge({
  delta,
  aria,
  hint,
  className,
}: {
  delta: number | null | undefined;
  /** e.g. `Эло +12` — receives the signed value. */
  aria: (signed: string) => string;
  hint: string;
  className?: string;
}) {
  const view = formatEloDelta(delta);
  if (!view) return null;
  return (
    <span
      role="img"
      aria-label={aria(view.signed)}
      title={hint}
      className={cn(
        "shrink-0 font-mono text-[11px] font-bold tabular-nums",
        view.tone === "up" ? "text-grass-700" : "text-red-600",
        className,
      )}
    >
      {view.text}
    </span>
  );
}
