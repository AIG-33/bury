"use client";

import { useCallback, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { ChevronRight, Link2 } from "lucide-react";
import { Link } from "@/i18n/routing";
import { HeroMoveChip } from "@/components/mobile/m-photo-hero";
import type { EloMove } from "@/lib/rating/last-move";
import {
  ladderKey,
  ladderQuery,
  parseLadderSelection,
  type Ladder,
  type LadderDiscipline,
  type LadderKey,
  type LadderSelection,
} from "@/lib/rating/profile-ladders";

// The profile's rating switch: tapping a ladder tile in the header (or the
// singles/doubles segment) swaps the chart and the match list in place. The
// choice lives in `?r=` / `?d=` via history.pushState, so back/forward work
// and nothing is refetched — every panel is rendered on the server up front.

export type LadderTile = { elo: number | null; move: EloMove | null };

function useLadder(ltLinked: boolean) {
  const sp = useSearchParams();
  const sel = parseLadderSelection(sp.get("r"), sp.get("d"), ltLinked);
  const select = useCallback((next: LadderSelection) => {
    const { pathname, search } = window.location;
    window.history.pushState(null, "", `${pathname}${ladderQuery(search, next)}`);
  }, []);
  return { sel, select };
}

const ACCENT: Record<Ladder, string> = { pt: "#C3E84F", lt: "#7FA7FF" };

const ROW =
  "flex min-h-[52px] w-full items-center gap-2 rounded-[13px] px-2.5 py-1.5 text-left transition-colors min-[390px]:min-h-[56px]";

export function ProfileLadderTiles({
  tiles,
  ltLinked,
  labels,
}: {
  tiles: Record<LadderKey, LadderTile>;
  ltLinked: boolean;
  labels: {
    pt: string;
    lt: string;
    /** Accessible name per tile, prepared on the server. */
    aria: Record<LadderKey, string>;
    ltLinkTitle: string;
    ltLinkBody: string;
  };
}) {
  const { sel, select } = useLadder(ltLinked);

  const tile = (ladder: Ladder) => {
    const key = ladderKey({ ladder, discipline: sel.discipline });
    const t = tiles[key];
    const active = sel.ladder === ladder;
    const label = ladder === "pt" ? labels.pt : labels.lt;
    const elo = t.elo != null ? String(t.elo) : "—";
    return (
      <button
        type="button"
        aria-pressed={active}
        aria-label={labels.aria[key]}
        onClick={() => select({ ladder, discipline: sel.discipline })}
        className={`${ROW} ${
          active
            ? "bg-white/[0.2] shadow-[inset_0_0_0_1.5px_var(--ring)]"
            : "bg-white/[0.07] active:bg-white/[0.14]"
        }`}
        style={{ ["--ring" as string]: `${ACCENT[ladder]}B3` }}
      >
        <span
          aria-hidden
          className={`h-7 w-[3px] shrink-0 rounded-full transition-opacity ${active ? "" : "opacity-40"}`}
          style={{ background: ACCENT[ladder] }}
        />
        <span className="min-w-0 flex-1">
          <span
            className={`block truncate text-[10px] font-bold uppercase tracking-[0.6px] ${
              active ? "text-white/85" : "text-white/60"
            }`}
          >
            {label}
          </span>
          <span className="mt-0.5 flex items-center gap-1.5">
            <span className="font-mono text-[21px] font-bold tabular-nums leading-none text-white">
              {elo}
            </span>
            {t.move ? <HeroMoveChip move={t.move} /> : null}
          </span>
        </span>
      </button>
    );
  };

  return (
    <div className="flex flex-col gap-2">
      {tile("pt")}
      {ltLinked ? (
        tile("lt")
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
          <ChevronRight className="h-4 w-4 shrink-0 text-white/50" strokeWidth={2.2} aria-hidden />
        </Link>
      )}
    </div>
  );
}

export function ProfileDisciplineSegment({
  ltLinked,
  labels,
}: {
  ltLinked: boolean;
  labels: Record<LadderDiscipline, string>;
}) {
  const { sel, select } = useLadder(ltLinked);
  return (
    <div className="flex rounded-[12px] bg-[#E3ECD8] p-1">
      {(["singles", "doubles"] as const).map((d) => {
        const active = sel.discipline === d;
        return (
          <button
            key={d}
            type="button"
            aria-pressed={active}
            onClick={() => select({ ladder: sel.ladder, discipline: d })}
            className={`min-h-[36px] flex-1 rounded-[9px] text-[13px] font-bold transition-colors ${
              active
                ? "bg-white text-grass-700 shadow-[0_1px_3px_rgba(20,60,30,0.12)]"
                : "text-ink-500"
            }`}
          >
            {labels[d]}
          </button>
        );
      })}
    </div>
  );
}

export function ProfileLadderPanels({
  panels,
  ltLinked,
}: {
  panels: Record<LadderKey, ReactNode>;
  ltLinked: boolean;
}) {
  const { sel } = useLadder(ltLinked);
  return <>{panels[ladderKey(sel)]}</>;
}
