"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ArrowDown, ArrowUp, Coffee, Loader2 } from "lucide-react";
import { HelpTooltip } from "@/components/help/help-tooltip";
import { localizeActionError } from "@/lib/tournaments/action-errors";
import type { LadderPair, LadderRoundDraw } from "@/lib/tournaments/court-ladder";
import type { LadderSeedEntry } from "@/lib/tournaments/court-ladder-seeding";
import type { SeedingMethod } from "@/lib/tournaments/schema";
import type { LadderSeedingRating } from "@/lib/validators/court-ladder";
import { setLadderSeedOrder } from "../ladder-actions";

export type LadderSeedPreviewData = {
  entries: LadderSeedEntry[];
  draw: LadderRoundDraw | null;
  method: SeedingMethod;
  rating: LadderSeedingRating;
};

/** «Посев первого раунда»: seed list with ratings and the projected round-1 courts. */
export function LadderSeedPreview({
  tournamentId,
  data,
  names,
}: {
  tournamentId: string;
  data: LadderSeedPreviewData;
  names: Record<string, string | null>;
}) {
  const t = useTranslations("tournamentsOrganized.ladderRun.seeding");
  const tErrors = useTranslations("tournamentsOrganized.errors");
  const router = useRouter();
  const [pending, startT] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const { entries, draw, method, rating } = data;
  const bySeed = new Map(entries.map((e) => [e.player_id, e] as const));
  const manual = method === "manual";

  const label = (id: string) => {
    const e = bySeed.get(id);
    return `${names[id] ?? "—"}${e?.elo != null ? ` · ${e.elo}` : ""}`;
  };
  const pairAvg = (p: LadderPair) => {
    const elos = p.map((id) => bySeed.get(id)?.elo).filter((x): x is number => x != null);
    return elos.length === 2 ? Math.round((elos[0] + elos[1]) / 2) : null;
  };
  const seedOf = (id: string) => bySeed.get(id)?.seed ?? "—";

  function move(index: number, delta: -1 | 1) {
    const order = entries.map((e) => e.player_id);
    const j = index + delta;
    if (j < 0 || j >= order.length) return;
    [order[index], order[j]] = [order[j], order[index]];
    setError(null);
    startT(async () => {
      const r = await setLadderSeedOrder({ tournament_id: tournamentId, order });
      if (!r.ok) setError(localizeActionError(tErrors, r.error));
      else router.refresh();
    });
  }

  const pairLine = (p: LadderPair) => {
    const avg = pairAvg(p);
    return (
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {p.map((id, i) => (
          <span key={id}>
            {i > 0 && " + "}
            <span className="font-mono text-[11px] tabular-nums text-ink-500">
              #{seedOf(id)}
            </span>{" "}
            {label(id)}
          </span>
        ))}
        {avg != null && (
          <span className="ml-1 font-mono text-[11px] tabular-nums text-ink-500">
            ({t("avg", { elo: avg })})
          </span>
        )}
      </span>
    );
  };

  return (
    <div className="space-y-3 rounded-xl border border-grass-200 bg-grass-50/40 p-3">
      <div>
        <h3 className="flex items-center gap-1 text-sm font-semibold text-ink-900">
          {t("title")}
          <HelpTooltip term="ladder_seeding" />
        </h3>
        <p className="mt-0.5 text-xs text-ink-600">
          {method === "rating"
            ? t("method_rating", { rating: t(`rating.${rating}`) })
            : method === "random"
              ? t("method_random")
              : t("method_manual")}
        </p>
      </div>

      {error && (
        <p className="rounded-lg border border-clay-200 bg-clay-50 px-3 py-2 text-sm text-clay-800">
          {error}
        </p>
      )}

      {draw && (
        <div>
          <p className="mb-1 text-[11px] font-bold uppercase tracking-[0.12em] text-ink-500">
            {t("projected_title")}
          </p>
          <ul className="grid gap-2 md:grid-cols-2">
            {draw.matches.map((m) => (
              <li
                key={m.court}
                className="min-w-0 rounded-xl border border-ink-100/80 bg-white px-3 py-2 text-sm text-ink-800"
              >
                <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500">
                  {t("court", { n: m.court })}
                </p>
                <p className="leading-snug">{pairLine(m.a)}</p>
                <p className="my-0.5 text-[11px] font-semibold text-ink-400">{t("vs")}</p>
                <p className="leading-snug">{pairLine(m.b)}</p>
              </li>
            ))}
          </ul>
          {draw.rest.length > 0 && (
            <p className="mt-2 flex items-start gap-1.5 text-xs text-ink-600">
              <Coffee className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-400" />
              <span>
                <span className="font-semibold">{t("rest")}:</span>{" "}
                {draw.rest.map((id) => names[id] ?? "—").join(", ")}
              </span>
            </p>
          )}
          <p className="mt-1 text-[11px] text-ink-500">{t("projected_note")}</p>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="text-[10px] uppercase tracking-wider text-ink-500">
              <th className="py-1 pr-2">#</th>
              <th className="py-1 pr-2">{t("col.player")}</th>
              <th className="py-1 pr-2 text-right">{t("col.elo")}</th>
              <th className="py-1 pr-2">{t("col.source")}</th>
              {manual && <th className="py-1" />}
            </tr>
          </thead>
          <tbody>
            {entries.map((e, i) => (
              <tr key={e.player_id} className="border-t border-ink-100">
                <td className="py-1 pr-2 font-mono tabular-nums text-ink-500">{e.seed}</td>
                <td className="py-1 pr-2 text-ink-900">{names[e.player_id] ?? "—"}</td>
                <td className="py-1 pr-2 text-right font-mono font-semibold tabular-nums text-ink-900">
                  {e.elo ?? "—"}
                </td>
                <td className="py-1 pr-2 text-ink-600">{t(`source.${e.source}`)}</td>
                {manual && (
                  <td className="whitespace-nowrap py-1 text-right">
                    <button
                      type="button"
                      className="inline-grid h-7 w-7 place-items-center rounded-full text-ink-600 hover:bg-ink-50 disabled:opacity-30"
                      disabled={pending || i === 0}
                      onClick={() => move(i, -1)}
                      aria-label={t("move_up")}
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      className="inline-grid h-7 w-7 place-items-center rounded-full text-ink-600 hover:bg-ink-50 disabled:opacity-30"
                      disabled={pending || i === entries.length - 1}
                      onClick={() => move(i, 1)}
                      aria-label={t("move_down")}
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {pending && <Loader2 className="mt-1 h-4 w-4 animate-spin text-ink-400" />}
      </div>
      <p className="text-[11px] text-ink-500">{manual ? t("manual_hint") : t("change_hint")}</p>
    </div>
  );
}
