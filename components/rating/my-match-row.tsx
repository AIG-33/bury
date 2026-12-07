import { Link } from "@/i18n/routing";
import {
  PlayerEloDeltas,
  RatingAtMatch,
  type PlayerEloDeltaLabels,
} from "@/components/match/elo-delta-badge";
import { mobilePersonHref, type MyMatch } from "@/lib/rating/my-matches";

export type MyMatchRowLabels = {
  win: string;
  loss: string;
  friendly: string;
  doubles: string;
  /** Club chip of league matches, «Лига тенниса». */
  ltClub: string;
  walkover: string;
  retired: string;
  noScore: string;
  /** Hint of the opponents' numbers: rating at match time. */
  atMatch: string;
  deltas: PlayerEloDeltaLabels;
};

/**
 * One row of «Последние матчи» / «Мои матчи» on mobile: W/L tile, opponents,
 * club chip (league matches) · tournament · date, score and the Elo changes —
 * ours for PlayTennis matches, the league's plus «PT ±n» for league ones.
 */
export function MyMatchRow({
  m,
  labels,
  dateFmt,
}: {
  m: MyMatch;
  labels: MyMatchRowLabels;
  dateFmt: Intl.DateTimeFormat;
}) {
  const isLt = m.source === "lt";
  const score = m.sets.map((s) => `${s.p1}:${s.p2}`).join(" ");
  const note =
    m.note === "walkover" ? labels.walkover : m.note === "retired" ? labels.retired : null;
  return (
    <li className="flex items-center gap-3 rounded-[14px] border border-[rgba(20,60,30,0.06)] bg-white px-3 py-2.5 shadow-[0_1px_2px_rgba(20,60,30,0.04)]">
      <span
        className={`grid h-[26px] w-[26px] shrink-0 place-items-center rounded-[8px] text-[12px] font-extrabold ${
          m.won === true
            ? "bg-grass-50 text-[#2C7A4C]"
            : m.won === false
              ? "bg-clay-100 text-clay-500"
              : "bg-ink-100 text-ink-500"
        }`}
      >
        {m.won === true ? labels.win : m.won === false ? labels.loss : "·"}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13.5px] font-bold text-ink-900">
          {m.opponents.map((p, i) => {
            const href = mobilePersonHref(p.href);
            return (
              <span key={`${p.name}-${i}`}>
                {i > 0 ? " / " : null}
                {href ? (
                  <Link
                    href={href as never}
                    rel={href.includes("/players/lt/") ? "nofollow" : undefined}
                    className="transition-opacity active:opacity-85"
                  >
                    {p.name}
                  </Link>
                ) : (
                  p.name
                )}
                <RatingAtMatch elo={p.elo} title={labels.atMatch} className="font-medium" />
              </span>
            );
          })}
        </p>
        <p className="mt-0.5 flex min-w-0 items-center gap-1 text-[11px] font-semibold text-ink-500">
          {isLt ? (
            <span className="shrink-0 rounded-full bg-[#1C2541] px-1.5 py-[2px] text-[9.5px] font-extrabold leading-none text-white">
              {labels.ltClub}
            </span>
          ) : null}
          <span className="truncate">
            {[
              m.playedAt ? dateFmt.format(new Date(m.playedAt)) : null,
              m.isDoubles ? labels.doubles : null,
              m.tournament?.name ?? labels.friendly,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-0.5">
        <span className="font-mono text-[13.5px] font-bold tabular-nums text-ink-700">
          {score || note || labels.noScore}
        </span>
        <PlayerEloDeltas
          league={m.ltDelta}
          leagueBefore={m.ltBefore}
          ours={m.ptDelta}
          oursBefore={m.ptBefore}
          isLt={isLt}
          labels={labels.deltas}
          stack
        />
      </div>
    </li>
  );
}
