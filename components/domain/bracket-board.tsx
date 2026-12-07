"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Trophy, UserRound } from "lucide-react";
import { Link } from "@/i18n/routing";
import { MatchScoreTiles } from "@/components/domain/match-score";
import { LiveBadge } from "@/components/match/live-badge";
import { LiveScoresProvider, useLiveOverlay } from "@/components/match/live-score-provider";
import { LiveScoreTiles } from "@/components/match/live-score-status";
import { liveScoreText, overlayPhase } from "@/lib/matches/live-score";
import type { BoardData, BoardEntrant, BoardMatch, BoardSide } from "@/lib/brackets/board";

// =============================================================================
// Visual knockout bracket: stage columns left → right (qualification → … →
// final → champion), every match vertically centred on the pair that feeds
// it, connector lines between rounds, sticky stage headers. Large draws get a
// stage switcher: picking a chip hides the earlier rounds and re-spaces the
// tree from that stage, so late rounds stay compact on phones.
// =============================================================================

export type BracketBoardLabels = {
  tbd: string;
  bye: string;
  walkover: string;
  retired: string;
  champion: string;
  third_place: string;
  stages: string;
  live: string;
  /** Finished live score waiting for the official result. */
  live_finished: string;
  /** aria template «Лайв-счёт {score}». */
  live_aria: string;
};

type Size = "web" | "mobile";

const GEOMETRY = {
  web: { col: 256, min: 214, gap: 40, row: 26, pad: 14, champion: 176 },
  mobile: { col: 264, min: 264, gap: 28, row: 26, pad: 12, champion: 168 },
} as const;

/** Tall boards get their own scroll box so stage headers can stick. */
const SCROLL_BOX_FROM_PX = 760;

export function BracketBoard(props: Parameters<typeof Board>[0]) {
  return (
    <LiveScoresProvider>
      <Board {...props} />
    </LiveScoresProvider>
  );
}

function Board({
  data,
  labels,
  size = "web",
}: {
  data: BoardData;
  labels: BracketBoardLabels;
  size?: Size;
}) {
  // Phones open on the main draw; the sparse qualification column is one tap away.
  const [start, setStart] = useState(
    size === "mobile" && data.columns.length > 1 && data.columns[0]?.kind === "qualification"
      ? 1
      : 0,
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const [boxW, setBoxW] = useState<number | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth - 8));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const g = GEOMETRY[size];
  if (data.columns.length === 0) return null;

  const from = Math.min(start, data.columns.length - 1);
  const columns = data.columns.slice(from);
  // A sparse qualification column (no two neighbouring matches) borrows the
  // spacing of the main draw: its cards sit slightly above/below their target.
  const spacingCol =
    columns[0]?.kind === "qualification" &&
    columns[1] != null &&
    columns[0].slots.every((m, i, all) => !(m && all[i + 1]))
      ? columns[1]
      : columns[0]!;
  const lines = Math.max(
    1,
    ...data.columns.flatMap((c) =>
      c.slots.flatMap((m) => (m ? m.sides.map((s) => Math.max(1, s.entrants.length)) : [])),
    ),
  );
  const maxSets = Math.max(
    0,
    ...data.columns.flatMap((c) => c.slots.map((m) => m?.sets.length ?? 0)),
  );
  const extraW = Math.max(0, maxSets - 3) * 26;
  const finalVisible = columns.at(-1)?.slots.length === 1;
  const championW = finalVisible && data.champion ? g.champion : 0;
  // Shrink columns (down to g.min) when that makes the whole board fit; if it
  // has to scroll anyway, keep full-width columns so names stay readable.
  const fitW =
    boxW == null
      ? g.col
      : (boxW -
          championW -
          extraW * columns.length -
          (columns.length - (championW ? 0 : 1)) * g.gap) /
        columns.length;
  const colW = Math.round(fitW >= g.min ? Math.min(g.col, fitW) : g.col) + extraW;
  const cardH = 2 * lines * g.row + 1 + 10;
  const slotH = cardH + g.pad;
  const bodyH = Math.max(
    spacingCol.slots.length * slotH,
    data.thirdPlace && finalVisible ? slotH * 3.4 : slotH,
  );
  const boxed = bodyH > SCROLL_BOX_FROM_PX;

  const pick = (i: number) => {
    setStart(i);
    scrollRef.current?.scrollTo({ left: 0, top: 0 });
  };

  return (
    <div className="space-y-3" data-bracket-board="">
      {data.columns.length >= 3 && (
        <div
          role="tablist"
          aria-label={labels.stages}
          className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5"
        >
          {data.columns.map((c, i) => (
            <button
              key={c.key}
              type="button"
              role="tab"
              aria-selected={i === from}
              onClick={() => pick(i)}
              className={`shrink-0 rounded-full px-3 py-1.5 text-[12px] font-bold tabular-nums transition-colors ${
                i === from
                  ? "bg-grass-700 text-white shadow-[0_2px_6px_rgba(28,122,70,0.3)]"
                  : i > from
                    ? "bg-grass-50 text-grass-800 hover:bg-grass-100"
                    : "bg-ink-100/70 text-ink-500 hover:bg-ink-100"
              }`}
            >
              {c.short}
            </button>
          ))}
        </div>
      )}

      <div
        ref={scrollRef}
        className={`-mx-1 overflow-auto overscroll-x-contain px-1 pb-2 ${
          boxed ? (size === "mobile" ? "max-h-[72vh]" : "max-h-[80vh]") : ""
        }`}
      >
        <div className="flex w-max" style={{ columnGap: g.gap }}>
          {columns.map((col, ci) => {
            const prev = ci > 0 ? columns[ci - 1] : undefined;
            const isLast = ci === columns.length - 1;
            const isFinal = isLast && col.slots.length === 1 && col.kind === "main";
            const hasChampion = isFinal && data.champion != null;
            return (
              <div key={col.key} className="flex shrink-0 flex-col" style={{ width: colW }}>
                <ColumnHeader title={col.title} tone={col.kind} boxed={boxed} />
                <div className="flex flex-col" style={{ height: bodyH }}>
                  {col.slots.map((m, j) => {
                    const fedBy = prev ? [prev.slots[2 * j], prev.slots[2 * j + 1]] : [];
                    const hasFeed = fedBy.some(Boolean);
                    const outgoing = m != null && (!isLast || hasChampion);
                    const tone = (decided: boolean) => (decided ? "bg-grass-400" : "bg-ink-200");
                    return (
                      <div key={j} className="relative flex min-h-0 flex-1 items-center">
                        {m && hasFeed && (
                          <span
                            aria-hidden
                            className={`absolute right-full top-1/2 h-[2px] -translate-y-1/2 ${tone(
                              fedBy.some((f) => f?.decided),
                            )}`}
                            style={{ width: g.gap / 2 }}
                          />
                        )}
                        {outgoing && (
                          <span
                            aria-hidden
                            className={`absolute left-full top-1/2 h-[2px] -translate-y-1/2 ${tone(m.decided)}`}
                            style={{ width: hasChampion ? g.gap : g.gap / 2 }}
                          />
                        )}
                        {outgoing && !hasChampion && (
                          <span
                            aria-hidden
                            className={`absolute w-[2px] ${tone(m.decided)}`}
                            style={{
                              left: `calc(100% + ${g.gap / 2 - 1}px)`,
                              top: j % 2 === 0 ? "50%" : 0,
                              height: "50%",
                            }}
                          />
                        )}
                        {m && (
                          <MatchCard
                            match={m}
                            labels={labels}
                            size={size}
                            final={isFinal}
                            nowIso={data.nowIso}
                          />
                        )}
                        {isFinal && data.thirdPlace && (
                          <div
                            className="absolute inset-x-0"
                            style={{ top: `calc(50% + ${cardH / 2 + slotH * 0.55}px)` }}
                          >
                            <p className="mb-1.5 text-[10.5px] font-bold uppercase tracking-[0.08em] text-clay-700">
                              {labels.third_place}
                            </p>
                            <MatchCard
                              match={data.thirdPlace}
                              labels={labels}
                              size={size}
                              final={false}
                              nowIso={data.nowIso}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {finalVisible && data.champion && (
            <div className="flex shrink-0 flex-col" style={{ width: g.champion }}>
              <ColumnHeader title={labels.champion} tone="champion" boxed={boxed} />
              <div className="flex items-center" style={{ height: bodyH }}>
                <ChampionCard entrants={data.champion} size={size} />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ColumnHeader({
  title,
  tone,
  boxed,
}: {
  title: string;
  tone: "qualification" | "main" | "champion";
  boxed: boolean;
}) {
  const color =
    tone === "qualification"
      ? "text-clay-700"
      : tone === "champion"
        ? "text-ball-800"
        : "text-grass-700";
  return (
    <div
      className={`${boxed ? "sticky top-0 z-10" : ""} mb-1 bg-white/95 pb-2 pt-0.5 backdrop-blur`}
    >
      <p
        className={`truncate border-b-2 pb-1.5 text-[11px] font-extrabold uppercase tracking-[0.08em] ${color} ${
          tone === "qualification"
            ? "border-clay-200"
            : tone === "champion"
              ? "border-ball-400"
              : "border-grass-200"
        }`}
      >
        {title}
      </p>
    </div>
  );
}

function MatchCard({
  match,
  labels,
  size,
  final,
  nowIso,
}: {
  match: BoardMatch;
  labels: BracketBoardLabels;
  size: Size;
  final: boolean;
  nowIso: string | undefined;
}) {
  const loserRetired = match.retired && match.decided;
  const followLive = !match.pending && !match.decided && match.sets.length === 0;
  const overlay = useLiveOverlay(followLive ? match.id : null, match.liveScore);
  const livePhase =
    followLive && nowIso ? overlayPhase(overlay, { hasResult: false }, new Date(nowIso)) : null;
  const live = match.live || livePhase === "live";
  return (
    <div
      className={`relative z-[1] flex w-full items-stretch gap-2 rounded-xl border bg-white px-2.5 py-[5px] ${
        match.pending
          ? "border-dashed border-ink-200 bg-white/70"
          : live
            ? "border-clay-300 shadow-[0_2px_10px_-4px_rgba(204,90,79,0.45)]"
            : final
              ? "border-ball-400 shadow-[0_4px_14px_rgba(155,190,40,0.28)] ring-1 ring-ball-300/60"
              : "border-[rgba(20,60,30,0.10)] shadow-[0_1px_3px_rgba(20,60,30,0.07)]"
      }`}
    >
      <div className="flex min-w-0 flex-1 flex-col justify-center">
        <SideRow
          side={match.sides[0]}
          decided={match.decided}
          showElo={!match.pending}
          labels={labels}
          size={size}
          retired={loserRetired && !match.sides[0].winner}
        />
        <div className="border-t border-dashed border-[rgba(20,60,30,0.10)]" />
        <SideRow
          side={match.sides[1]}
          decided={match.decided}
          showElo={!match.pending}
          labels={labels}
          size={size}
          retired={loserRetired && !match.sides[1].winner}
        />
      </div>
      {match.sets.length > 0 ? (
        <MatchScoreTiles sets={match.sets} size="sm" className="my-[3px] self-stretch" />
      ) : overlay && livePhase ? (
        <span
          className="my-[3px] flex self-stretch"
          role="img"
          aria-label={labels.live_aria.replace("{score}", liveScoreText(overlay.state))}
          title={livePhase === "live" ? labels.live : labels.live_finished}
        >
          <LiveScoreTiles state={overlay.state} live={livePhase === "live"} size="sm" pulse />
        </span>
      ) : match.live ? (
        <LiveBadge label={labels.live} size="sm" className="self-center" />
      ) : match.walkover ? (
        <span className="self-center rounded-full bg-ink-100 px-2 py-0.5 text-[10.5px] font-extrabold text-ink-600">
          {labels.walkover}
        </span>
      ) : match.note ? (
        <span className="max-w-[64px] self-center truncate text-[10.5px] font-semibold text-ink-400">
          {match.note}
        </span>
      ) : null}
    </div>
  );
}

function SideRow({
  side,
  decided,
  showElo,
  labels,
  size,
  retired,
}: {
  side: BoardSide;
  decided: boolean;
  showElo: boolean;
  labels: BracketBoardLabels;
  size: Size;
  retired: boolean;
}) {
  const tone = side.winner
    ? "font-extrabold text-grass-700"
    : decided
      ? "font-medium text-ink-500"
      : side.entrants.length > 0
        ? "font-semibold text-ink-900"
        : "font-medium italic text-ink-400";
  const text = size === "mobile" ? "text-[12.5px]" : "text-[13px]";
  const style: CSSProperties = { minHeight: GEOMETRY[size].row };
  return (
    <div className={`flex min-w-0 items-center gap-1.5 ${text} ${tone}`} style={style}>
      <span
        aria-hidden
        className={`h-[7px] w-[7px] shrink-0 rounded-full ${side.winner ? "bg-ball-500 ring-2 ring-grass-600/25" : "bg-transparent"}`}
      />
      <span className="flex min-w-0 flex-col">
        {side.entrants.length === 0 ? (
          <span className="truncate">{side.placeholder === "bye" ? labels.bye : labels.tbd}</span>
        ) : (
          side.entrants.map((e, i) => <EntrantName key={i} entrant={e} showElo={showElo} />)
        )}
      </span>
      {retired && (
        <span className="shrink-0 rounded bg-ink-100 px-1 py-px text-[9.5px] font-bold not-italic text-ink-500">
          {labels.retired}
        </span>
      )}
    </div>
  );
}

function EntrantName({ entrant, showElo = false }: { entrant: BoardEntrant; showElo?: boolean }) {
  const cls = "truncate underline-offset-2 hover:underline";
  return (
    <span className="flex min-w-0 items-center gap-1">
      {entrant.href == null ? (
        <span className="truncate" title={entrant.name}>
          {entrant.name}
        </span>
      ) : entrant.external ? (
        <a
          href={entrant.href}
          target="_blank"
          rel="noopener noreferrer"
          title={entrant.name}
          className={cls}
        >
          {entrant.name}
        </a>
      ) : (
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        <Link href={entrant.href as any} title={entrant.name} className={cls}>
          {entrant.name}
        </Link>
      )}
      {entrant.badgeHref && (
        <Link
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          href={entrant.badgeHref as any}
          className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-grass-100 text-grass-700 hover:bg-grass-200"
        >
          <UserRound className="h-[10px] w-[10px]" strokeWidth={2.4} aria-hidden />
        </Link>
      )}
      {showElo && entrant.elo != null ? (
        <span
          title={entrant.eloTitle}
          className="shrink-0 font-mono text-[10px] font-semibold not-italic tabular-nums text-ink-400"
        >
          {entrant.elo}
        </span>
      ) : null}
    </span>
  );
}

function ChampionCard({ entrants, size }: { entrants: BoardEntrant[]; size: Size }) {
  return (
    <div className="relative w-full overflow-hidden rounded-2xl border border-ball-400 bg-gradient-to-br from-ball-100 via-white to-grass-50 px-3 py-3 shadow-[0_6px_18px_rgba(155,190,40,0.3)]">
      <span className="grid h-9 w-9 place-items-center rounded-full bg-pt-lime text-grass-900 shadow-[0_2px_6px_rgba(120,160,30,0.4)]">
        <Trophy className="h-[18px] w-[18px]" strokeWidth={2.4} aria-hidden />
      </span>
      <div
        className={`mt-2 flex min-w-0 flex-col font-display font-extrabold leading-tight text-grass-900 ${
          size === "mobile" ? "text-[14px]" : "text-[15px]"
        }`}
      >
        {entrants.map((e, i) => (
          <EntrantName key={i} entrant={e} />
        ))}
      </div>
    </div>
  );
}
