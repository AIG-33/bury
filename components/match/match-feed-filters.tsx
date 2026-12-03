"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { CalendarRange, Info, MapPin, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { Link, useRouter } from "@/i18n/routing";
import { HelpTooltip } from "@/components/help/help-tooltip";
import { MatchSearchCombobox } from "@/components/match/match-search-combobox";
import { FilterSheet } from "@/components/timeline/filter-sheet";
import type { PlayerSuggestion } from "@/lib/matches/player-search";
import type { TournamentSuggestion } from "@/lib/matches/tournament-search";
import { cn } from "@/lib/utils";
import {
  FEED_PERIODS,
  FEED_SOURCES,
  FEED_STATUSES,
  feedQueryString,
  hasActiveFilters,
  type FeedFilters,
} from "@/lib/matches/feed";

const FIELD =
  "h-11 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] text-sm text-ink-900 outline-none transition placeholder:text-ink-400 focus:border-grass-500 focus:ring-2 focus:ring-grass-100";

function Pill({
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

function ActiveChip({
  label,
  href,
  removeLabel,
}: {
  label: string;
  href: string;
  removeLabel: string;
}) {
  return (
    <Link
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      href={href as any}
      scroll={false}
      aria-label={`${removeLabel}: ${label}`}
      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-grass-50 pl-3 pr-1.5 text-[12.5px] font-bold text-grass-800 ring-1 ring-grass-200 transition hover:bg-grass-100"
    >
      {label}
      <X className="h-3.5 w-3.5 text-grass-700" aria-hidden />
    </Link>
  );
}

/**
 * Sticky filter bar of /matches: «Игрок или турнир» search, a «Фильтры»
 * button (count of active filters) and removable chips for them. The filters
 * themselves open in FilterSheet — a bottom sheet on phones, a panel under
 * the bar on wider screens — so they are always in view, wherever the
 * timeline is scrolled.
 */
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
  const [sheetOpen, setSheetOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(filters.period === "custom");
  const [from, setFrom] = useState(filters.from ?? "");
  const [to, setTo] = useState(filters.to ?? "");

  const href = (overrides: Partial<FeedFilters>) =>
    `${basePath}${feedQueryString(filters, overrides)}`;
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

  const periodLabel =
    filters.period === "custom"
      ? [filters.from, filters.to].map((d) => d ?? "…").join(" – ")
      : t(`filter.period.${filters.period}`);
  const chips = [
    filters.period !== "all" ? { key: "period", label: periodLabel, href: href(allTime) } : null,
    filters.source !== "all"
      ? {
          key: "source",
          label: t(`filter.source.${filters.source}`),
          href: href({ source: "all" }),
        }
      : null,
    filters.status !== "all"
      ? {
          key: "status",
          label: t(`filter.status.${filters.status}`),
          href: href({ status: "all" }),
        }
      : null,
    filters.city ? { key: "city", label: filters.city, href: href({ city: null }) } : null,
  ].filter((c): c is { key: string; label: string; href: string } => c != null);

  return (
    <section
      aria-label={t("filter.aria")}
      data-timeline-sticky
      className="sticky top-16 z-30 -mx-[14px] border-b border-[rgba(20,60,30,0.08)] bg-[rgba(246,249,242,0.98)] px-[14px] pb-2.5 pt-2.5 sm:mx-0 sm:rounded-[20px] sm:border sm:bg-white sm:px-3 sm:shadow-[0_1px_2px_rgba(20,60,30,0.04),0_18px_40px_-30px_rgba(20,60,30,0.35)]"
    >
      <div className="relative flex items-start gap-2">
        <div className="min-w-0 flex-1">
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
        </div>
        <button
          type="button"
          onClick={() => setSheetOpen((v) => !v)}
          aria-label={t("filter.open")}
          aria-expanded={sheetOpen}
          aria-haspopup="dialog"
          className={cn(
            "relative inline-flex h-11 shrink-0 items-center gap-1.5 self-end rounded-[13px] border px-3 font-display text-[13.5px] font-bold transition sm:px-4",
            chips.length > 0
              ? "border-grass-300 bg-grass-50 text-grass-800"
              : "border-[rgba(20,60,30,0.12)] bg-white text-ink-800 hover:border-grass-300",
          )}
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden />
          <span className="hidden min-[420px]:inline">{t("filter.open")}</span>
          {chips.length > 0 ? (
            <span className="grid h-5 min-w-5 place-items-center rounded-full bg-grass-700 px-1 text-[11px] font-extrabold tabular-nums text-white">
              {chips.length}
            </span>
          ) : null}
        </button>

        <FilterSheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          title={t("filter.title")}
          closeLabel={t("filter.close")}
          footer={
            <div className="flex items-center gap-2">
              {active ? (
                <Link
                  href={basePath as "/matches"}
                  scroll={false}
                  onClick={() => setSheetOpen(false)}
                  className="inline-flex h-11 items-center gap-1 rounded-[13px] px-3 text-[13px] font-bold text-clay-600 hover:bg-clay-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                  {t("filter.reset")}
                </Link>
              ) : null}
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                className="ml-auto inline-flex h-11 flex-1 items-center justify-center rounded-[13px] bg-pt-primary px-5 font-display text-[14px] font-extrabold tabular-nums text-white shadow-glow sm:flex-none"
              >
                {t("filter.show", { count: total })}
              </button>
            </div>
          }
        >
          <div>
            <p className="label-eyebrow mb-2">{t("filter.period_label")}</p>
            <div className="flex flex-wrap gap-1.5">
              {FEED_PERIODS.filter((p) => p !== "custom").map((p) => (
                <Pill
                  key={p}
                  href={href({ period: p, from: null, to: null })}
                  active={filters.period === p}
                >
                  {t(`filter.period.${p}`)}
                </Pill>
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
                className="mt-2 flex flex-wrap items-end gap-2 rounded-[16px] bg-grass-50/60 p-2.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!from && !to) return;
                  go({ period: "custom", from: from || null, to: to || null });
                }}
              >
                <label className="block min-w-[130px] flex-1">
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
                <label className="block min-w-[130px] flex-1">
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
          </div>

          <div>
            <p className="label-eyebrow mb-2 flex items-center gap-1">
              {t("filter.source_label")}
              <HelpTooltip term="liga_tennisa" />
            </p>
            <div className="flex flex-wrap gap-1.5">
              {FEED_SOURCES.map((s) => (
                <Pill key={s} href={href({ source: s })} active={filters.source === s}>
                  {t(`filter.source.${s}`)}
                </Pill>
              ))}
            </div>
          </div>

          <div>
            <p className="label-eyebrow mb-2">{t("filter.status_label")}</p>
            <div className="flex flex-wrap gap-1.5">
              {FEED_STATUSES.map((s) => (
                <Pill key={s} href={href({ status: s })} active={filters.status === s}>
                  {t(`filter.status.${s}`)}
                </Pill>
              ))}
            </div>
          </div>

          {cities.length > 1 || filters.city ? (
            <label className="block">
              <span className="label-eyebrow mb-2 block">{t("filter.city_label")}</span>
              <span className="relative flex items-center">
                <MapPin
                  className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-ink-400"
                  aria-hidden
                />
                <select
                  value={filters.city ?? ""}
                  onChange={(e) => go({ city: e.target.value || null })}
                  className="h-10 w-full rounded-[13px] border border-[rgba(20,60,30,0.1)] bg-white pl-8 pr-8 text-[13px] font-bold text-ink-700 outline-none focus:border-grass-500"
                >
                  <option value="">{t("filter.city_all")}</option>
                  {[...new Set([...(filters.city ? [filters.city] : []), ...cities])].map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </span>
            </label>
          ) : null}
        </FilterSheet>
      </div>

      <div className="mt-2 flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {chips.map((c) => (
          <ActiveChip key={c.key} label={c.label} href={c.href} removeLabel={t("filter.remove")} />
        ))}
        <span
          className="ml-auto shrink-0 pl-2 text-[12px] font-semibold tabular-nums text-ink-500"
          aria-live="polite"
        >
          {t("filter.found", { count: total })}
        </span>
        {active ? (
          <Link
            href={basePath as "/matches"}
            scroll={false}
            className="inline-flex shrink-0 items-center gap-1 pl-1 text-[12px] font-bold text-clay-600 hover:text-clay-700"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden />
            {t("filter.reset")}
          </Link>
        ) : null}
      </div>

      {showPeriodNote ? (
        <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[12px] bg-ball-50 px-3 py-2 text-[12.5px] font-medium text-ink-700 ring-1 ring-ball-200">
          <Info className="h-3.5 w-3.5 shrink-0 text-ball-600" aria-hidden />
          {t("player_search.period_note", { period: periodLabel })}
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
    </section>
  );
}
