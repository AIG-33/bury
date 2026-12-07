import { cn } from "@/lib/utils";

/**
 * «Играют»: match started, no score yet (lib/matches/live.ts). Same clay
 * accent + pulsing dot as the «Сейчас» marker of the match timeline.
 * `onDark` — for gradient / dark cards.
 */
export function LiveBadge({
  label,
  onDark = false,
  size = "md",
  className,
}: {
  label: string;
  onDark?: boolean;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full font-extrabold uppercase leading-none tracking-[0.06em]",
        size === "sm" ? "px-1.5 py-[3px] text-[9.5px]" : "px-2 py-1 text-[10.5px]",
        onDark
          ? "bg-white text-clay-600"
          : "bg-clay-500 text-white shadow-[0_4px_12px_-5px_rgba(204,90,79,0.7)]",
        className,
      )}
    >
      <span aria-hidden className="relative flex h-1.5 w-1.5">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-current opacity-70 motion-reduce:animate-none" />
        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-current" />
      </span>
      {label}
    </span>
  );
}
