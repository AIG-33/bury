import { ChevronRight, Link2, TrendingDown, TrendingUp } from "lucide-react";
import { Link } from "@/i18n/routing";
import { playerInitials } from "@/lib/matches/feed";
import type { EloMove } from "@/lib/rating/last-move";

// Home hero card: a square player photo, the two ladders on the right — PlayTennis Elo and Liga Tennisa Elo, each with the
// change after the last match and a tap-through to its history screen.

export type HomeRatingCardLabels = {
  profile: string;
  pt: string;
  lt: string;
  aria: (label: string, elo: string, delta: string) => string;
  noMove: string;
  ltLinkTitle: string;
  ltLinkBody: string;
  clubRank: string | null;
};

type Tile = { elo: number | null; move: EloMove | null };

function signed(n: number): string {
  if (n > 0) return `+${n}`;
  if (n < 0) return `\u2212${Math.abs(n)}`;
  return "±0";
}

function MoveChip({ move }: { move: EloMove }) {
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
      {signed(move.delta)}
    </span>
  );
}

function EloRow({
  href,
  label,
  tile,
  labels,
  accent,
}: {
  href: string;
  label: string;
  tile: Tile;
  labels: HomeRatingCardLabels;
  accent: string;
}) {
  const elo = tile.elo != null ? String(tile.elo) : "—";
  return (
    <Link
      href={href as never}
      aria-label={labels.aria(label, elo, tile.move ? signed(tile.move.delta) : labels.noMove)}
      className="flex min-h-[52px] items-center gap-2 rounded-[13px] bg-white/[0.08] px-2.5 py-1.5 transition-colors active:bg-white/[0.16] min-[390px]:min-h-[58px] min-[420px]:min-h-[62px]"
    >
      <span
        aria-hidden
        className="h-7 w-[3px] shrink-0 rounded-full"
        style={{ background: accent }}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[10px] font-bold uppercase tracking-[0.6px] text-white/65">
          {label}
        </span>
        <span className="mt-0.5 flex items-center gap-1.5">
          <span className="font-mono text-[21px] font-bold tabular-nums leading-none">{elo}</span>
          {tile.move ? <MoveChip move={tile.move} /> : null}
        </span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-white/50" strokeWidth={2.2} aria-hidden />
    </Link>
  );
}

export function HomeRatingCard({
  name,
  avatarUrl,
  pt,
  lt,
  labels,
}: {
  name: string | null;
  avatarUrl: string | null;
  pt: Tile;
  /** null = no linked league account. */
  lt: Tile | null;
  labels: HomeRatingCardLabels;
}) {
  return (
    <div className="glass-on-dark mt-4 flex items-center gap-3 rounded-[20px] p-2.5">
      <Link
        href={"/m/profile" as never}
        aria-label={labels.profile}
        className="relative aspect-square w-[112px] shrink-0 overflow-hidden rounded-[15px] bg-grass-900/40 transition-opacity active:opacity-85 min-[390px]:w-[128px] min-[420px]:w-[140px]"
      >
        {avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={avatarUrl}
            alt=""
            className="absolute inset-0 h-full w-full object-cover object-center"
          />
        ) : (
          <span
            aria-hidden
            className="absolute inset-0 grid place-items-center font-display text-[38px] font-extrabold text-ball-500 min-[390px]:text-[42px] min-[420px]:text-[46px]"
            style={{ background: "linear-gradient(160deg,#1C6B40,#12331F)" }}
          >
            {playerInitials(name)}
          </span>
        )}
        {labels.clubRank ? (
          <span className="absolute inset-x-1.5 bottom-1.5 truncate rounded-[9px] bg-black/45 px-1.5 py-1 text-center font-mono text-[10.5px] font-bold tabular-nums text-white backdrop-blur-sm">
            {labels.clubRank}
          </span>
        ) : null}
      </Link>
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-2">
        <EloRow href="/m/rating/pt" label={labels.pt} tile={pt} labels={labels} accent="#C3E84F" />
        {lt ? (
          <EloRow
            href="/m/rating/lt"
            label={labels.lt}
            tile={lt}
            labels={labels}
            accent="#7FA7FF"
          />
        ) : (
          <Link
            href={"/onboarding/import-lt" as never}
            className="flex min-h-[52px] items-center gap-2 rounded-[13px] border border-dashed border-white/25 px-2.5 py-1.5 transition-colors active:bg-white/[0.08] min-[390px]:min-h-[58px] min-[420px]:min-h-[62px]"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[10px] font-bold uppercase tracking-[0.6px] text-white/65">
                {labels.ltLinkTitle}
              </span>
              <span className="mt-0.5 flex items-center gap-1.5 text-[13px] font-extrabold leading-tight text-[#B9CCFF]">
                <Link2
                  className="hidden h-3.5 w-3.5 shrink-0 min-[390px]:block"
                  strokeWidth={2.4}
                  aria-hidden
                />
                <span className="truncate">{labels.ltLinkBody}</span>
              </span>
            </span>
            <ChevronRight
              className="h-4 w-4 shrink-0 text-white/50"
              strokeWidth={2.2}
              aria-hidden
            />
          </Link>
        )}
      </div>
    </div>
  );
}
