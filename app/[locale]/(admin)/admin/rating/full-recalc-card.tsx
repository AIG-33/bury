"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Surface } from "@/components/ui/surface";
import { EmptyState } from "@/components/help/empty-state";
import { HelpTooltip } from "@/components/help/help-tooltip";
import {
  applyFullRecalc,
  previewFullRecalc,
  type RecalcRunListItem,
  type RecalcSummary,
} from "./actions";

export function FullRecalcCard({ runs, locale }: { runs: RecalcRunListItem[]; locale: string }) {
  const t = useTranslations("adminRating.recalc");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [preview, setPreview] = useState<RecalcSummary | null>(null);
  const [done, setDone] = useState<RecalcSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dateFmt = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });
  const numFmt = new Intl.NumberFormat(locale);

  function handlePreview() {
    setError(null);
    setDone(null);
    start(async () => {
      const res = await previewFullRecalc();
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setPreview(res.summary);
    });
  }

  function handleApply() {
    setError(null);
    start(async () => {
      const res = await applyFullRecalc();
      setPreview(null);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setDone(res.summary);
      router.refresh();
    });
  }

  return (
    <Surface className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="section-title inline-flex items-center gap-1.5">
            {t("title")}
            <HelpTooltip term="lt_matches_in_rating" />
          </h2>
          <p className="mt-1 text-sm text-ink-600">{t("body")}</p>
        </div>
        <Button onClick={handlePreview} disabled={pending || preview != null}>
          {pending && !preview ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <RefreshCw className="h-4 w-4" />
          )}
          {t("button")}
        </Button>
      </div>

      {preview && (
        <div
          role="alertdialog"
          aria-labelledby="full-recalc-confirm-title"
          className="rounded-xl border border-clay-200 bg-clay-50/60 p-4"
        >
          <p
            id="full-recalc-confirm-title"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-clay-800"
          >
            <AlertTriangle className="h-4 w-4" />
            {t("confirm_title")}
          </p>
          <p className="mt-1.5 text-sm text-ink-700">
            {t("confirm_body", {
              players: preview.players_changed,
              events: numFmt.format(preview.events),
              lt: numFmt.format(preview.lt_rated),
              linked: preview.linked_players,
            })}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={handleApply} disabled={pending}>
              {pending && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("confirm_apply")}
            </Button>
            <Button variant="ghost" onClick={() => setPreview(null)} disabled={pending}>
              {t("cancel")}
            </Button>
          </div>
        </div>
      )}

      {done && (
        <p className="inline-flex items-center gap-1.5 text-sm text-grass-800">
          <CheckCircle2 className="h-4 w-4" />
          {t("done", { players: done.players_changed })}
        </p>
      )}
      {error && <p className="text-sm text-clay-700">{t("error", { error })}</p>}

      <div>
        <h3 className="label-eyebrow">{t("runs_title")}</h3>
        {runs.length === 0 ? (
          <EmptyState
            title={t("runs_empty_title")}
            description={t("runs_empty_body")}
            action={
              <Button variant="ghost" onClick={handlePreview} disabled={pending}>
                {t("button")}
              </Button>
            }
          />
        ) : (
          <ul className="mt-2 divide-y divide-ink-100 text-sm">
            {runs.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="text-ink-700">
                  {dateFmt.format(new Date(r.created_at))} · {t(`triggers.${r.trigger}`)}
                  {r.dry_run ? ` · ${t("dry_run")}` : ""}
                </span>
                <span className="font-mono text-xs tabular-nums text-ink-600">
                  {r.skipped
                    ? t("run_skipped")
                    : t("run_summary", {
                        players: r.players_changed,
                        lt: numFmt.format(r.lt_rated),
                        ms: numFmt.format(r.duration_ms),
                      })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Surface>
  );
}
