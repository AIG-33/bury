import type {
  ChartMatchInfo,
  ChartMatchPerson,
  ChartPointInfo,
  ChartPointNote,
} from "@/lib/rating/chart-points";

/** Plain strings: the copy crosses the server → client boundary. */
export type ChartPointCopy = {
  won: string;
  lost: string;
  vs: string;
  with_partner: string;
  friendly: string;
  lt_club: string;
  walkover: string;
  /** Tooltip hint for the numbers next to names. */
  at_match: string;
  period: string;
  notes: Record<ChartPointNote, string>;
};

function Person({ p }: { p: ChartMatchPerson }) {
  return (
    <span className="whitespace-nowrap">
      <span className="font-semibold text-ink-900">{p.name}</span>
      {p.elo != null ? (
        <span className="ml-1 font-mono text-[10.5px] tabular-nums text-ink-400">{p.elo}</span>
      ) : null}
    </span>
  );
}

function MatchBlock({ m, copy }: { m: ChartMatchInfo; copy: ChartPointCopy }) {
  const event = m.event ?? (m.source === "lt" ? copy.lt_club : copy.friendly);
  return (
    <div className="mt-1.5 border-t border-ink-100 pt-1.5 first:mt-1 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center gap-x-1.5 text-[10.5px] text-ink-500">
        {m.won != null ? (
          <span
            className={`rounded-full px-1.5 py-px text-[10px] font-extrabold ${
              m.won ? "bg-grass-100 text-grass-800" : "bg-ink-100 text-ink-600"
            }`}
          >
            {m.won ? copy.won : copy.lost}
          </span>
        ) : null}
        <span className="min-w-0 break-words">{event}</span>
      </div>
      <div className="mt-0.5 leading-snug text-ink-700">
        <span className="text-ink-400">{copy.vs} </span>
        {m.opponents.map((p, i) => (
          <span key={`${p.name}-${i}`}>
            {i > 0 ? " / " : null}
            <Person p={p} />
          </span>
        ))}
      </div>
      {m.partner ? (
        <div className="leading-snug text-ink-500">
          {copy.with_partner} <Person p={m.partner} />
        </div>
      ) : null}
      {m.score || m.walkover ? (
        <div className="mt-0.5 font-mono font-bold tabular-nums text-ink-800">
          {m.score ?? copy.walkover}
        </div>
      ) : null}
    </div>
  );
}

/** The match(es) behind one chart point, or why there is none. */
export function ChartPointMatches({
  info,
  copy,
}: {
  info: ChartPointInfo | undefined;
  copy: ChartPointCopy;
}) {
  if (!info) return null;
  if (info.kind === "none") {
    return <p className="mt-1 max-w-[220px] text-[11px] text-ink-500">{copy.notes[info.note]}</p>;
  }
  return (
    <div className="mt-1 max-w-[230px] text-[11.5px]" title={copy.at_match}>
      {info.kind === "period" ? (
        <p className="mb-1 text-[10.5px] font-semibold text-ink-500">{copy.period}</p>
      ) : null}
      {info.matches.map((m) => (
        <MatchBlock key={m.id} m={m} copy={copy} />
      ))}
    </div>
  );
}
