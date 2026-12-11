import type { ReactNode } from "react";
import { TrendingDown, TrendingUp } from "lucide-react";
import { Link } from "@/i18n/routing";
import { FallbackImg } from "@/components/ui/fallback-img";
import { avatarSrc } from "@/lib/external-tournaments/lt-avatar";
import { playerInitials } from "@/lib/matches/feed";
import type { EloMove } from "@/lib/rating/last-move";

export function signedDelta(n: number): string {
  if (n > 0) return `+${n}`;
  if (n < 0) return `\u2212${Math.abs(n)}`;
  return "±0";
}

/** ▲/▼ chip with the change after the last match, for the dark header. */
export function HeroMoveChip({ move }: { move: EloMove }) {
  const Icon = move.trend === "down" ? TrendingDown : TrendingUp;
  const tone =
    move.trend === "up"
      ? "bg-ball-500/20 text-ball-500"
      : move.trend === "down"
        ? "bg-[#FF6B5A]/30 text-[#FFD0C8]"
        : "bg-white/15 text-white/75";
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-[3px] font-mono text-[11.5px] font-bold tabular-nums leading-none ${tone}`}
    >
      {move.trend === "flat" ? null : <Icon className="h-3 w-3" strokeWidth={2.4} aria-hidden />}
      {signedDelta(move.delta)}
    </span>
  );
}

/**
 * Dark-header hero shared by Home and Profile: the player's photo as a tall
 * card on the full height of the header, everything else in the right column.
 * Portrait photos are anchored a bit above centre so faces are not cut off.
 */
export function MPhotoHero({
  name,
  avatarUrl,
  href,
  label,
  badge,
  tone = "pt",
  size = "md",
  children,
}: {
  name: string | null;
  avatarUrl: string | null | undefined;
  /** Makes the photo a link (e.g. to the profile). */
  href?: string;
  label?: string;
  /** Small caption pinned to the bottom of the photo. */
  badge?: string | null;
  /** Initials placeholder colours: PlayTennis green or Liga Tennisa navy. */
  tone?: "pt" | "lt";
  /** `lg` widens the photo from the md breakpoint (web pages). */
  size?: "md" | "lg";
  children: ReactNode;
}) {
  const initials = (
    <span
      aria-hidden
      className={`absolute inset-0 grid place-items-center font-display text-[40px] font-extrabold min-[390px]:text-[44px] min-[420px]:text-[48px] ${
        tone === "lt" ? "text-[#7FA7FF]" : "text-ball-500"
      } ${size === "lg" ? "md:text-[64px]" : ""}`}
      style={{
        background:
          tone === "lt"
            ? "linear-gradient(160deg,#3A506B,#1C2541)"
            : "linear-gradient(160deg,#1C6B40,#12331F)",
      }}
    >
      {playerInitials(name)}
    </span>
  );
  const photo = (
    <>
      {avatarUrl ? (
        <FallbackImg
          src={avatarSrc(avatarUrl, size === "lg" ? 220 : 148)}
          fallback={initials}
          className="absolute inset-0 h-full w-full object-cover object-[50%_22%]"
        />
      ) : (
        initials
      )}
      {badge ? (
        <span className="absolute inset-x-1.5 bottom-1.5 truncate rounded-[10px] bg-black/45 px-1.5 py-1 text-center font-mono text-[10.5px] font-bold tabular-nums text-white backdrop-blur-sm">
          {badge}
        </span>
      ) : null}
    </>
  );
  const frame = `relative min-h-[164px] w-[124px] shrink-0 self-stretch overflow-hidden rounded-[18px] bg-grass-900/40 shadow-[0_10px_24px_rgba(0,0,0,0.22)] ring-1 ring-white/15 min-[390px]:w-[136px] min-[420px]:w-[148px] ${
    size === "lg" ? "md:min-h-[260px] md:w-[220px] md:rounded-[22px]" : ""
  }`;

  return (
    <div className={size === "lg" ? "flex gap-3 md:gap-6" : "flex gap-3"}>
      {href ? (
        <Link
          href={href as never}
          aria-label={label}
          className={`${frame} transition-opacity active:opacity-85`}
        >
          {photo}
        </Link>
      ) : (
        <div className={frame}>{photo}</div>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-2">{children}</div>
    </div>
  );
}
