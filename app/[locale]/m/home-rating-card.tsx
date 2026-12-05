import type { ReactNode } from "react";
import { ChevronRight, Link2 } from "lucide-react";
import { Link } from "@/i18n/routing";
import { HeroMoveChip, MPhotoHero, signedDelta } from "@/components/mobile/m-photo-hero";
import type { EloMove } from "@/lib/rating/last-move";

// Home hero: the photo on the full height of the header; greeting and the two
// ladders on the right — PlayTennis Elo and Liga Tennisa Elo, each with the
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

const ROW =
  "flex min-h-[52px] items-center gap-2 rounded-[13px] px-2.5 py-1.5 transition-colors min-[390px]:min-h-[56px]";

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
      aria-label={labels.aria(label, elo, tile.move ? signedDelta(tile.move.delta) : labels.noMove)}
      className={`${ROW} bg-white/[0.08] active:bg-white/[0.16]`}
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
          {tile.move ? <HeroMoveChip move={tile.move} /> : null}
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
  top,
}: {
  name: string | null;
  avatarUrl: string | null;
  pt: Tile;
  /** null = no linked league account. */
  lt: Tile | null;
  labels: HomeRatingCardLabels;
  /** Greeting + bell, shown above the ladders. */
  top: ReactNode;
}) {
  return (
    <MPhotoHero
      name={name}
      avatarUrl={avatarUrl}
      href="/m/profile"
      label={labels.profile}
      badge={labels.clubRank}
    >
      {top}
      <div className="mt-auto flex flex-col gap-2">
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
            className={`${ROW} border border-dashed border-white/25 active:bg-white/[0.08]`}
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
    </MPhotoHero>
  );
}
