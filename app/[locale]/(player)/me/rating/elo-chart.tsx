"use client";

import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ReferenceLine,
} from "recharts";
import type { EloPoint } from "@/lib/rating/history";
import type { ChartPointInfoMap } from "@/lib/rating/chart-points";
import { ChartPointMatches, type ChartPointCopy } from "@/components/rating/chart-point-matches";

type Props = {
  history: EloPoint[];
  locale: "ru" | "en";
  copy: {
    empty: string;
    elo_axis: string;
    delta: string;
    reason_match: string;
    reason_onboarding: string;
    reason_manual: string;
    reason_decay: string;
    reason_import: string;
    /** Tag of Elo changes produced by Liga Tennisa matches. */
    source_lt: string;
  };
  /** Match behind each point, keyed by rating_history id (see lib/rating/chart-points.ts). */
  pointInfo?: ChartPointInfoMap;
  pointCopy?: ChartPointCopy;
};

export function EloChart({ history, locale, copy, pointInfo, pointCopy }: Props) {
  if (history.length === 0) {
    return (
      <div className="flex h-56 items-center justify-center rounded-lg border border-dashed border-ink-200 bg-ink-50/50 text-sm text-ink-500">
        {copy.empty}
      </div>
    );
  }

  const fullDate = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Europe/Minsk",
  });
  const data = history.map((p, i) => ({
    idx: i + 1,
    id: p.id,
    old: p.old_elo,
    date: fullDate.format(new Date(p.created_at)),
    elo: p.new_elo,
    delta: p.delta,
    reason: p.reason,
    source: p.source,
    label: new Date(p.created_at).toLocaleDateString(locale, {
      day: "2-digit",
      month: "short",
    }),
  }));

  // Compute a comfortable Y range: Elo ± padding
  const elos = data.map((d) => d.elo);
  const minE = Math.min(...elos);
  const maxE = Math.max(...elos);
  const pad = Math.max(20, Math.round((maxE - minE) * 0.15));
  const yMin = Math.floor((minE - pad) / 10) * 10;
  const yMax = Math.ceil((maxE + pad) / 10) * 10;

  const reasonLabel = (r: EloPoint["reason"]) =>
    ({
      match: copy.reason_match,
      onboarding: copy.reason_onboarding,
      manual_adjustment: copy.reason_manual,
      seasonal_decay: copy.reason_decay,
      external_import: copy.reason_import,
    })[r];

  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 10, right: 14, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.06)" />
          <XAxis
            dataKey="label"
            stroke="#7a8a86"
            tick={{ fontSize: 11 }}
            tickLine={false}
            axisLine={{ stroke: "#dde2e0" }}
            interval="preserveStartEnd"
          />
          <YAxis
            domain={[yMin, yMax]}
            stroke="#7a8a86"
            tick={{ fontSize: 11 }}
            tickLine={false}
            axisLine={{ stroke: "#dde2e0" }}
            width={48}
            label={{
              value: copy.elo_axis,
              angle: -90,
              position: "insideLeft",
              style: { fontSize: 11, fill: "#7a8a86" },
            }}
          />
          <Tooltip
            wrapperStyle={{ zIndex: 30 }}
            allowEscapeViewBox={{ x: false, y: true }}
            content={({ active, payload }) => {
              if (!active || !payload || payload.length === 0) return null;
              const p = payload[0].payload as (typeof data)[number];
              const positive = (p.delta ?? 0) >= 0;
              const info = pointInfo?.[p.id];
              return (
                <div className="max-w-[250px] rounded-lg border border-ink-100 bg-white px-3 py-2 text-xs shadow-card">
                  <div className="font-semibold text-ink-900">{p.date}</div>
                  <div className="mt-0.5 flex items-baseline gap-2">
                    <span className="font-mono text-base font-bold tabular-nums text-grass-700">
                      {p.elo}
                    </span>
                    <span
                      className={`font-mono font-bold tabular-nums ${positive ? "text-grass-700" : "text-clay-700"}`}
                    >
                      {positive ? "+" : ""}
                      {p.delta} {copy.delta}
                    </span>
                  </div>
                  {p.old !== p.elo ? (
                    <div className="font-mono text-[10.5px] tabular-nums text-ink-400">
                      {p.old} → {p.elo}
                    </div>
                  ) : null}
                  <div className="mt-0.5 text-ink-500">
                    {reasonLabel(p.reason as EloPoint["reason"])}
                    {p.source === "liga_tennisa" && (
                      <span className="ml-1.5 rounded-full bg-ball-50 px-1.5 py-0.5 text-[10px] font-semibold text-ball-800 ring-1 ring-ball-200">
                        {copy.source_lt}
                      </span>
                    )}
                  </div>
                  {pointCopy ? <ChartPointMatches info={info} copy={pointCopy} /> : null}
                </div>
              );
            }}
          />
          {data.length >= 2 && (
            <ReferenceLine y={data[0].elo} stroke="#c9d2cf" strokeDasharray="4 4" />
          )}
          <Line
            type="monotone"
            dataKey="elo"
            stroke="#16a34a"
            strokeWidth={2.5}
            dot={{ r: 3, fill: "#16a34a", stroke: "white", strokeWidth: 1.5 }}
            activeDot={{ r: 5 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
