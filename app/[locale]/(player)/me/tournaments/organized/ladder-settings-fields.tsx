"use client";

import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";
import { HelpTooltip } from "@/components/help/help-tooltip";
import type { TournamentForm } from "@/lib/tournaments/schema";
import {
  DEFAULT_COURT_LADDER_SETTINGS,
  LADDER_REST_POINTS,
  LADDER_SCORING,
  LADDER_SEEDING_RATINGS,
  hhmmOf,
  ladderSchedule,
  minutesOfDay,
  roundsThatFit,
  type CourtLadderSettings,
} from "@/lib/validators/court-ladder";

const inputCls =
  "h-9 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-sm tabular-nums outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200 disabled:cursor-not-allowed disabled:opacity-60";

type NumericKey =
  | "courts"
  | "rounds"
  | "match_minutes"
  | "transition_minutes"
  | "warmup_minutes"
  | "awards_minutes";

const NUMERIC_FIELDS: Array<{ key: NumericKey; min: number; max: number; lockable: boolean }> = [
  { key: "courts", min: 1, max: 16, lockable: true },
  { key: "rounds", min: 1, max: 30, lockable: false },
  { key: "match_minutes", min: 5, max: 90, lockable: false },
  { key: "transition_minutes", min: 0, max: 30, lockable: false },
  { key: "warmup_minutes", min: 0, max: 90, lockable: false },
  { key: "awards_minutes", min: 0, max: 90, lockable: false },
];

/**
 * Court-ladder block of the tournament constructor: courts, rounds, timing,
 * scoring, seeding and rating flag, plus a live schedule preview.
 */
export function LadderSettingsFields({
  form,
  locked,
}: {
  form: UseFormReturn<TournamentForm>;
  /** Round 1 exists — settings that shape the draw are read-only. */
  locked: boolean;
}) {
  const t = useTranslations("tournamentsOrganized.ladder");
  const settings: CourtLadderSettings = {
    ...DEFAULT_COURT_LADDER_SETTINGS,
    ...(form.watch("format_settings") ?? {}),
  };
  const startTime = form.watch("start_time") || null;
  const drawMethod = form.watch("draw_method");
  const fit = roundsThatFit(settings, startTime);
  const schedule = ladderSchedule(settings, startTime);
  const lastEnd = schedule.at(-1)?.end ?? null;
  const awardsEnd =
    lastEnd != null ? hhmmOf(minutesOfDay(lastEnd) + settings.awards_minutes) : null;
  const overrun =
    awardsEnd != null &&
    settings.end_time != null &&
    minutesOfDay(awardsEnd) > minutesOfDay(settings.end_time);

  const set = <K extends keyof CourtLadderSettings>(key: K, value: CourtLadderSettings[K]) =>
    form.setValue("format_settings", { ...settings, [key]: value }, { shouldDirty: true });

  return (
    <div className="rounded-xl border border-ink-100 bg-grass-50/40 p-4">
      <p className="mb-1 flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-grass-800">
        {t("section")}
        <HelpTooltip term="court_ladder" />
      </p>
      <p className="mb-3 text-[11px] text-ink-600">{t("section_hint")}</p>

      <div className="grid gap-3 sm:grid-cols-3">
        {NUMERIC_FIELDS.map((f) => (
          <div key={f.key}>
            <label className="mb-1 block text-[11px] font-semibold text-ink-700">
              {t(`fields.${f.key}`)}
            </label>
            <input
              type="number"
              min={f.min}
              max={f.max}
              disabled={locked && f.lockable}
              value={settings[f.key]}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isFinite(n)) set(f.key, Math.max(f.min, Math.min(f.max, Math.round(n))));
              }}
              className={inputCls}
            />
          </div>
        ))}
        <div>
          <label className="mb-1 block text-[11px] font-semibold text-ink-700">
            {t("fields.end_time")}
          </label>
          <input
            type="time"
            value={settings.end_time ?? ""}
            onChange={(e) => set("end_time", e.target.value || null)}
            className={inputCls}
          />
        </div>
      </div>

      {fit != null && fit !== settings.rounds && fit > 0 && (
        <button
          type="button"
          onClick={() => set("rounds", Math.min(30, fit))}
          className="mt-2 text-[11px] font-semibold text-grass-700 underline underline-offset-2"
        >
          {t("fit_rounds", { n: fit })}
        </button>
      )}

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-ink-700">
            {t("fields.scoring")}
            <HelpTooltip term="open_tiebreak" />
          </label>
          <select
            value={settings.scoring}
            disabled={locked}
            onChange={(e) => set("scoring", e.target.value as CourtLadderSettings["scoring"])}
            className={inputCls}
          >
            {LADDER_SCORING.map((s) => (
              <option key={s} value={s}>
                {t(`scoring.${s}`)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-ink-700">
            {t("fields.rest_points")}
            <HelpTooltip term="ladder_rest_points" />
          </label>
          <select
            value={settings.rest_points}
            disabled={locked}
            onChange={(e) =>
              set("rest_points", e.target.value as CourtLadderSettings["rest_points"])
            }
            className={inputCls}
          >
            {LADDER_REST_POINTS.map((s) => (
              <option key={s} value={s}>
                {t(`rest_points.${s}`)}
              </option>
            ))}
          </select>
        </div>
        {drawMethod === "rating" && (
          <div className="sm:col-span-2">
            <label className="mb-1 block text-[11px] font-semibold text-ink-700">
              {t("fields.seeding_rating")}
            </label>
            <select
              value={settings.seeding_rating}
              disabled={locked}
              onChange={(e) =>
                set("seeding_rating", e.target.value as CourtLadderSettings["seeding_rating"])
              }
              className={inputCls}
            >
              {LADDER_SEEDING_RATINGS.map((s) => (
                <option key={s} value={s}>
                  {t(`seeding_rating.${s}`)}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-lg border border-ink-100 bg-white p-3">
        <input
          type="checkbox"
          disabled={locked}
          {...form.register("is_rated")}
          className="mt-0.5 h-4 w-4 rounded border-ink-300 text-grass-600 focus:ring-grass-200"
        />
        <span className="text-xs">
          <span className="font-semibold text-ink-800">{t("is_rated_label")}</span>
          <span className="mt-0.5 block text-ink-600">{t("is_rated_hint")}</span>
        </span>
      </label>

      <div className="mt-3 rounded-lg bg-white p-3 text-[11px] text-ink-700">
        <p className="mb-1 font-semibold text-ink-800">{t("schedule_title")}</p>
        {schedule.length === 0 ? (
          <p className="text-ink-500">{t("schedule_needs_start")}</p>
        ) : (
          <>
            <p className="tabular-nums">
              {t("schedule_summary", {
                warmup: settings.warmup_minutes,
                first: schedule[0].start,
                rounds: schedule.length,
                last: lastEnd ?? "",
                awards: awardsEnd ?? "",
              })}
            </p>
            {overrun && (
              <p className="mt-1 font-semibold text-clay-700">
                {t("schedule_overrun", { end: settings.end_time ?? "" })}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
