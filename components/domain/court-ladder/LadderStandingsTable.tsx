import { useLocale } from "next-intl";
import { cn } from "@/lib/utils";
import type { LadderStandingRow } from "@/lib/tournaments/court-ladder";

export type LadderStandingsLabels = {
  pos: string;
  player: string;
  points: string;
  diff: string;
  played: string;
  wins: string;
  rests: string;
  court: string;
};

/** Individual standings of a court ladder: points → diff → seed. */
export function LadderStandingsTable({
  rows,
  names,
  labels,
  showRests,
  compact = false,
}: {
  rows: LadderStandingRow[];
  names: Record<string, string | null>;
  labels: LadderStandingsLabels;
  /** Only incomplete ladders have rests — hide the column otherwise. */
  showRests: boolean;
  compact?: boolean;
}) {
  // Rest points are halves: «61,5» in Russian, «61.5» in English.
  const nf = new Intl.NumberFormat(useLocale(), { maximumFractionDigits: 1 });
  const fmt = (n: number) => nf.format(n);
  const signed = (n: number) => (n > 0 ? `+${fmt(n)}` : fmt(n));
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm tabular-nums">
        <thead>
          <tr className="text-[10px] font-semibold uppercase tracking-wider text-ink-500">
            <th className="py-1.5 pr-1 text-left">{labels.pos}</th>
            <th className="px-1 py-1.5 text-left">{labels.player}</th>
            <th className="px-1 py-1.5 text-center">{labels.points}</th>
            <th className="px-1 py-1.5 text-center">{labels.diff}</th>
            {!compact && <th className="px-1 py-1.5 text-center">{labels.played}</th>}
            <th className="px-1 py-1.5 text-center">{labels.wins}</th>
            {showRests && !compact && <th className="px-1 py-1.5 text-center">{labels.rests}</th>}
            <th className="py-1.5 pl-1 text-center">{labels.court}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.player_id}
              className={cn(
                "border-t border-ink-100",
                r.position <= 3 && r.played > 0 && "bg-ball-50/60",
              )}
            >
              <td className="py-1.5 pr-1 font-mono text-xs font-bold text-ink-500">{r.position}</td>
              <td className="max-w-[12rem] truncate px-1 py-1.5 font-medium text-ink-900">
                {names[r.player_id] ?? "—"}
              </td>
              <td className="px-1 py-1.5 text-center font-bold text-grass-800">{fmt(r.points)}</td>
              <td className="px-1 py-1.5 text-center text-ink-600">{signed(r.diff)}</td>
              {!compact && <td className="px-1 py-1.5 text-center text-ink-600">{r.played}</td>}
              <td className="px-1 py-1.5 text-center text-ink-600">{r.wins}</td>
              {showRests && !compact && (
                <td className="px-1 py-1.5 text-center text-ink-600">{r.rests}</td>
              )}
              <td className="py-1.5 pl-1 text-center text-ink-600">{r.court ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
