import * as React from "react";
import { Trophy } from "lucide-react";
import { Link } from "@/i18n/routing";
import { MatchScoreTiles, type DisplaySet } from "@/components/domain/match-score";
import { EloDeltaBadge } from "@/components/match/elo-delta-badge";

/**
 * Compact scorecard for one match, shared between the public matches feed
 * (`/matches`) and the public tournament detail (`/tournaments/[id]`) so
 * both pages render the *same* visual shape — same avatar size, same
 * stacked-names layout, same set tiles, same winner styling.
 *
 *   ┌──────────────────────────────────────────────────────┐
 *   │ [meta row: any chips]                                 │
 *   │ ────────────────────────────────────────────────      │
 *   │ [BIG]  Player 1 🏆        ┃ 6 ┃ 4 ┃ 10 ┃              │
 *   │ [BIG]  Player 2           ┃ 3 ┃ 6 ┃  6 ┃              │
 *   └──────────────────────────────────────────────────────┘
 *
 * The score is one column of per-set tiles (top digit = p1, bottom = p2);
 * inside each tile the digit of the SET winner is bold on brand green
 * (see components/domain/match-score.tsx).
 *
 * The component is a pure presentational primitive: data shaping happens
 * upstream so each call site can decide which badges (date, tournament,
 * round, venue, …) to surface in the meta row.
 *
 * Avatar + name share one tap target → /coaches/{id} for coaches, otherwise
 * /players/{id}. Set scores sit outside the link so they read as data, not
 * as link text.
 */

export type ScorecardPlayer = {
  id: string | null;
  name: string | null;
  avatarUrl: string | null;
  isCoach?: boolean | null;
  /** For doubles, displayed under the main name as `+ Partner Name`. */
  partnerName?: string | null;
  isWinner: boolean;
  /** Our Elo change in this match; shown as «(+12)» / «(−12)» after the name. */
  eloDelta?: number | null;
  /** Our Elo right before the match, shown muted before the change. */
  eloBefore?: number | null;
};

export type EloDeltaLabels = {
  aria: (signed: string) => string;
  hint: string;
  atMatch?: (before: number, after: number) => string;
};

export type MatchScorecardProps = {
  /** Anything that should appear above the player rows: chips, date, badges. */
  meta?: React.ReactNode;
  p1: ScorecardPlayer;
  p2: ScorecardPlayer;
  /** Recorded sets: `p1` = the top row's games, `p2` = the bottom row's. */
  sets: DisplaySet[];
  /** Type accent — affects the left stripe colour and hover border. */
  accent?: "tournament" | "friendly";
  /** Shown as a faint footer row when neither side has played sets yet. */
  noScoreLabel?: string;
  /** SR-only label for the trophy icon next to the winner's name. */
  winnerLabel?: string;
  /** Required for the Elo deltas to render. */
  eloDeltaLabels?: EloDeltaLabels;
  /** Extra classes for the outer `<li>` wrapper. */
  className?: string;
};

export function MatchScorecard({
  meta,
  p1,
  p2,
  sets,
  accent = "tournament",
  noScoreLabel,
  winnerLabel,
  eloDeltaLabels,
  className,
}: MatchScorecardProps) {
  const showNoScore = sets.length === 0 && noScoreLabel;

  return (
    <li
      className={[
        "lift-on-hover relative h-full overflow-hidden rounded-xl2 border border-ink-200/70 bg-white p-2 transition-shadow duration-300 hover:shadow-[0_8px_24px_-14px_rgba(15,27,20,0.18)]",
        accent === "tournament" ? "hover:border-ball-200" : "hover:border-grass-200",
        className ?? "",
      ].join(" ")}
    >
      <span
        aria-hidden
        className={
          "absolute inset-y-0 left-0 w-[3px] " +
          (accent === "tournament" ? "bg-ball-400" : "bg-grass-400")
        }
      />

      <div className="space-y-1.5 pl-2">
        {meta && (
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 px-0.5 text-[10px] font-semibold uppercase tracking-wider">
            {meta}
          </div>
        )}

        <div className="rounded-lg border border-ink-100/70 bg-white">
          <div className="flex items-stretch gap-2 pr-2">
            <div className="min-w-0 flex-1">
              <PlayerRow
                position="top"
                player={p1}
                winnerLabel={winnerLabel}
                eloDeltaLabels={eloDeltaLabels}
              />
              <PlayerRow
                position="bottom"
                player={p2}
                winnerLabel={winnerLabel}
                eloDeltaLabels={eloDeltaLabels}
              />
            </div>
            {sets.length > 0 && <MatchScoreTiles sets={sets} size="md" className="self-center" />}
          </div>
          {showNoScore && (
            <p className="border-t border-ink-100/60 px-2 py-1 text-center text-[10.5px] font-medium text-ink-400">
              {noScoreLabel}
            </p>
          )}
        </div>
      </div>
    </li>
  );
}

function PlayerRow({
  position,
  player,
  winnerLabel,
  eloDeltaLabels,
}: {
  position: "top" | "bottom";
  player: ScorecardPlayer;
  winnerLabel?: string;
  eloDeltaLabels?: EloDeltaLabels;
}) {
  const display = player.name ?? "—";
  const initial = display.slice(0, 1).toUpperCase();
  const profileHref = player.id
    ? player.isCoach
      ? `/coaches/${player.id}`
      : `/players/${player.id}`
    : null;

  const avatarBlock = player.avatarUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={player.avatarUrl}
      alt={display}
      className={
        "h-9 w-9 shrink-0 rounded-full object-cover ring-2 transition group-hover/row:scale-[1.04] " +
        (player.isWinner
          ? "shadow-[0_4px_12px_-6px_rgba(31,138,76,0.55)] ring-grass-400"
          : "shadow-[0_3px_10px_-6px_rgba(15,27,20,0.25)] ring-white")
      }
    />
  ) : (
    <span
      className={
        "grid h-9 w-9 shrink-0 place-items-center rounded-full font-display text-sm font-bold ring-2 transition group-hover/row:scale-[1.04] " +
        (player.isWinner
          ? "bg-grass-100 text-grass-900 shadow-[0_4px_12px_-6px_rgba(31,138,76,0.55)] ring-grass-400"
          : "bg-ink-100 text-ink-700 shadow-[0_3px_10px_-6px_rgba(15,27,20,0.25)] ring-white")
      }
    >
      {initial}
    </span>
  );

  const nameBlock = (
    <span className="flex min-w-0 flex-col leading-tight">
      <span className="flex items-center gap-1">
        <span
          className={
            "truncate font-display text-[13px] font-bold leading-tight transition-colors group-hover/row:text-grass-700 " +
            (player.isWinner ? "text-grass-900" : "text-ink-900")
          }
          title={display}
        >
          {display}
        </span>
        {eloDeltaLabels ? (
          <EloDeltaBadge
            delta={player.eloDelta}
            before={player.eloBefore}
            aria={eloDeltaLabels.aria}
            hint={eloDeltaLabels.hint}
            atMatch={eloDeltaLabels.atMatch}
          />
        ) : null}
        {player.isWinner && (
          <Trophy className="h-3 w-3 shrink-0 text-grass-600" aria-label={winnerLabel} />
        )}
      </span>
      {player.partnerName && (
        <span
          className="truncate text-[10.5px] font-medium text-ink-500"
          title={`+ ${player.partnerName}`}
        >
          + {player.partnerName}
        </span>
      )}
    </span>
  );

  const inner = (
    <>
      {avatarBlock}
      {nameBlock}
    </>
  );

  return (
    <div
      className={
        "flex items-center gap-2 px-2 py-1.5 " +
        (position === "top" ? "border-b border-ink-100/60" : "")
      }
    >
      {profileHref ? (
        <Link
          /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
          href={profileHref as any}
          className="group/row flex min-w-0 flex-1 items-center gap-2 rounded-lg outline-none transition focus-visible:ring-2 focus-visible:ring-grass-300"
        >
          {inner}
        </Link>
      ) : (
        <div className="group/row flex min-w-0 flex-1 items-center gap-2">{inner}</div>
      )}
    </div>
  );
}
