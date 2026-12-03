"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { CalendarRange, Info, MapPin, RotateCcw } from "lucide-react";
import { Link, useRouter } from "@/i18n/routing";
import { HelpTooltip } from "@/components/help/help-tooltip";
import { MatchSearchCombobox } from "@/components/match/match-search-combobox";
import type { PlayerSuggestion } from "@/lib/matches/player-search";
import type { TournamentSuggestion } from "@/lib/matches/tournament-search";
import { cn } from "@/lib/utils";
import {
  FEED_PAGE_SIZE,
  FEED_PERIODS,
  FEED_SOURCES,
  FEED_STATUSES,
  feedQueryString,
  hasActiveFilters,
  type FeedFilters,
} from "@/lib/matches/feed";

const FIELD =
  "h-11 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] text-sm text-ink-900 outline-none transition placeholder:text-ink-400 focus:border-grass-500 focus:ring-2 focus:ring-grass-100";

function Chip({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      href={href as any}
      scroll={false}
      aria-current={active ? "true" : undefined}
      className={cn(
        "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-bold transition",
        active
          ? "bg-grass-700 text-white shadow-[0_6px_16px_-8px_rgba(28,122,70,0.7)]"
          : "border border-[rgba(20,60,30,0.1)] bg-white text-ink-700 hover:border-grass-300 hover:text-grass-800",
      )}
    >
      {children}
    </Link>
  );
}

export function MatchFeedFilters({
  filters,
  cities,
  basePath,
  total,
  selectedPlayer,
  selectedTournament,
}: {
  filters: FeedFilters;
  selectedPlayer: PlayerSuggestion | null;
  selectedTournament: TournamentSuggestion | null;
  cities: string[];
  basePath: string;
  total: number;
}) {
  const t = useTranslations("matchFeed");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [customOpen, setCustomOpen] = useState(filters.period === "custom");
  const [from, setFrom] = useState(filters.from ?? "");
  const [to, setTo] = useState(filters.to ?? "");

  const href = (overrides: Partial<FeedFilters>) =>
    `${basePath}${feedQueryString(filters, { limit: FEED_PAGE_SIZE, ...overrides })}`;
  const go = (overrides: Partial<FeedFilters>) =>
    startTransition(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      router.push(href(overrides) as any, { scroll: false });
    });

  const active = hasActiveFilters(filters);
  /** Picking a person or tournament shows all of their matches, not just the current period. */
  const allTime = { period: "all", from: null, to: null } as const;
  const showPeriodNote =
    filters.period !== "all" && (filters.player != null || filters.tournament != null);

  return (
    <section
      aria-label={t("filter.aria")}
      className="relative z-30 rounded-[22px] border border-[rgba(20,60,30,0.08)] bg-white/90 p-3 shadow-[0_1px_2px_rgba(20,60,30,0.04),0_18px_40px_-30px_rgba(20,60,30,0.35)] backdrop-blur sm:p-4"
    >
      <MatchSearchCombobox
        initialQuery={filters.q ?? ""}
        selectedPlayer={selectedPlayer}
        selectedTournament={selectedTournament}
        onQuerySubmit={(next) => go({ q: next || null })}
        onSelectPlayer={(p) => go({ player: p.key, q: null, ...allTime })}
        onSelectTournament={(x) => go({ tournament: x.key, q: null, ...allTime })}
        onClearPlayer={() => go({ player: null })}
        onClearTournament={() => go({ tournament: null })}
        submitLabel={t("filter.search_submit")}
        pending={pending}
      />

      {showPeriodNote ? (
        <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[12px] bg-ball-50 px-3 py-2 text-[12.5px] font-medium text-ink-700 ring-1 ring-ball-200">
          <Info className="h-3.5 w-3.5 shrink-0 text-ball-600" aria-hidden />
          {t("player_search.period_note", { period: t(`filter.period.${filters.period}`) })}
          <Link
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            href={href(allTime) as any}
            scroll={false}
            className="font-bold text-grass-700 underline-offset-2 hover:underline"
          >
            {t("player_search.period_note_cta")}
          </Link>
        </p>
      ) : null}

      <div className="mt-3 space-y-2.5">
        <div className="flex items-center gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <span className="label-eyebrow hidden shrink-0 sm:inline">
            {t("filter.period_label")}
          </span>
          {FEED_PERIODS.filter((p) => p !== "custom").map((p) => (
            <Chip
              key={p}
              href={href({ period: p, from: null, to: null })}
              active={filters.period === p}
            >
              {t(`filter.period.${p}`)}
            </Chip>
          ))}
          <button
            type="button"
            onClick={() => setCustomOpen((v) => !v)}
            aria-expanded={customOpen}
            className={cn(
              "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-bold transition",
              filters.period === "custom"
                ? "bg-grass-700 text-white"
                : "border border-dashed border-[rgba(20,60,30,0.2)] bg-white text-ink-700 hover:border-grass-300",
            )}
          >
            <CalendarRange className="h-3.5 w-3.5" aria-hidden />
            {t("filter.period.custom")}
          </button>
        </div>

        {customOpen ? (
          <form
            className="flex flex-wrap items-end gap-2 rounded-[16px] bg-grass-50/60 p-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!from && !to) return;
              go({ period: "custom", from: from || null, to: to || null });
            }}
          >
            <label className="block min-w-[140px] flex-1">
              <span className="mb-1 block text-[11px] font-bold text-ink-600">
                {t("filter.from")}
              </span>
              <input
                type="date"
                value={from}
                max={to || undefined}
                onChange={(e) => setFrom(e.target.value)}
                className={cn(FIELD, "h-10 px-3 tabular-nums")}
              />
            </label>
            <label className="block min-w-[140px] flex-1">
              <span className="mb-1 block text-[11px] font-bold text-ink-600">
                {t("filter.to")}
              </span>
              <input
                type="date"
                value={to}
                min={from || undefined}
                onChange={(e) => setTo(e.target.value)}
                className={cn(FIELD, "h-10 px-3 tabular-nums")}
              />
            </label>
            <button
              type="submit"
              disabled={!from && !to}
              className="inline-flex h-10 items-center rounded-[13px] bg-grass-700 px-4 text-[13px] font-bold text-white transition hover:bg-grass-800 disabled:opacity-50"
            >
              {t("filter.apply")}
            </button>
          </form>
        ) : null}

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
          <div
            className="flex items-center gap-1.5"
            role="group"
            aria-label={t("filter.source_label")}
          >
            <div className="flex rounded-full bg-[#E3ECD8] p-1">
              {FEED_SOURCES.map((s) => (
                <Link
                  key={s}
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  href={href({ source: s }) as any}
                  scroll={false}
                  aria-current={filters.source === s ? "true" : undefined}
                  className={cn(
                    "rounded-full px-3 py-1.5 text-[12.5px] font-bold leading-none transition",
                    filters.source === s
                      ? s === "liga_tennisa"
                        ? "bg-[#1C2541] text-white shadow-sm"
                        : "bg-white text-grass-700 shadow-sm"
                      : "text-ink-500 hover:text-ink-800",
                  )}
                >
                  {t(`filter.source.${s}`)}
                </Link>
              ))}
            </div>
            <HelpTooltip term="liga_tennisa" />
          </div>

          <div
            className="flex rounded-full bg-[#E3ECD8] p-1"
            role="group"
            aria-label={t("filter.status_label")}
          >
            {FEED_STATUSES.map((s) => (
              <Link
                key={s}
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                href={href({ status: s }) as any}
                scroll={false}
                aria-current={filters.status === s ? "true" : undefined}
                className={cn(
                  "rounded-full px-3 py-1.5 text-[12.5px] font-bold leading-none transition",
                  filters.status === s
                    ? "bg-white text-grass-700 shadow-sm"
                    : "text-ink-500 hover:text-ink-800",
                )}
              >
                {t(`filter.status.${s}`)}
              </Link>
            ))}
          </div>

          {cities.length > 1 || filters.city ? (
            <label className="relative inline-flex items-center">
              <span className="sr-only">{t("filter.city_label")}</span>
              <MapPin
                className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-ink-400"
                aria-hidden
              />
              <select
                value={filters.city ?? ""}
                onChange={(e) => go({ city: e.target.value || null })}
                className="h-9 rounded-full border border-[rgba(20,60,30,0.1)] bg-white pl-8 pr-8 text-[12.5px] font-bold text-ink-700 outline-none focus:border-grass-500"
              >
                <option value="">{t("filter.city_all")}</option>
                {[...new Set([...(filters.city ? [filters.city] : []), ...cities])].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <div className="ml-auto flex items-center gap-3">
            <span
              className="text-[12.5px] font-semibold tabular-nums text-ink-500"
              aria-live="polite"
            >
              {t("filter.found", { count: total })}
            </span>
            {active ? (
              <Link
                href={basePath as "/matches"}
                scroll={false}
                className="inline-flex items-center gap-1 text-[12.5px] font-bold text-clay-600 hover:text-clay-700"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                {t("filter.reset")}
              </Link>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
