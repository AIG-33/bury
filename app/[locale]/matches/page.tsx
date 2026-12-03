import type { Metadata } from "next";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { AlertTriangle, ArrowRight, Info, Search } from "lucide-react";
import { Link } from "@/i18n/routing";
import { Breadcrumbs } from "@/components/seo/breadcrumbs";
import { HelpTooltip } from "@/components/help/help-tooltip";
import { TennisBall } from "@/components/icons/tennis-ball";
import { MatchFeedFilters } from "@/components/match/match-feed-filters";
import { MatchTimeline } from "@/components/match/match-timeline";
import { buildPageMetadata } from "@/lib/seo/metadata";
import { parseTimelineRequest } from "@/lib/matches/timeline";
import { feedQueryString, hasActiveFilters, parseFeedFilters } from "@/lib/matches/feed";
import {
  loadFeedPlayer,
  loadFeedTournament,
  loadMatchTimeline,
  loadMatchFeedCities,
} from "@/lib/matches/feed-query";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale } = await params;
  const sp = await searchParams;
  const t = await getTranslations({ locale, namespace: "matchFeed" });
  // Filtered permutations are thin duplicates of the canonical feed.
  const filtered = Object.keys(sp).length > 0;
  return buildPageMetadata({
    locale,
    path: "/matches",
    title: t("meta_title"),
    description: t("meta_description"),
    index: !filtered,
  });
}

export default async function MatchesPage({ params, searchParams }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const sp = await searchParams;
  const t = await getTranslations("matchFeed");
  const tCrumb = await getTranslations("breadcrumbs");

  const filters = parseFeedFilters(sp);
  const request = parseTimelineRequest(sp);
  const now = new Date();
  const [feed, cities, selectedPlayer, selectedTournament] = await Promise.all([
    loadMatchTimeline(filters, request, now),
    loadMatchFeedCities(),
    loadFeedPlayer(filters.player),
    loadFeedTournament(filters.tournament),
  ]);
  const active = hasActiveFilters(filters);

  return (
    <div className="page-shell space-y-6 pb-16">
      <Breadcrumbs
        locale={locale}
        items={[
          { name: tCrumb("home"), path: "" },
          { name: t("title"), path: "/matches" },
        ]}
      />

      <header className="relative overflow-hidden rounded-[28px] border border-[rgba(20,60,30,0.08)] bg-[linear-gradient(135deg,#F4FAEE_0%,#FFFFFF_55%,#EEF2FB_100%)] px-5 py-6 sm:px-8 sm:py-8">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-10 -top-12 h-48 w-48 rounded-full bg-ball-200/40 blur-3xl"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-16 right-24 h-40 w-40 rounded-full bg-[#7FA7FF]/20 blur-3xl"
        />
        <div className="relative flex items-start gap-4">
          <span className="hidden h-14 w-14 shrink-0 place-items-center rounded-[18px] bg-white shadow-[0_10px_24px_-14px_rgba(28,122,70,0.6)] ring-1 ring-grass-100 sm:grid">
            <TennisBall className="h-9 w-9 text-ball-500" />
          </span>
          <div className="min-w-0">
            <p className="label-eyebrow">{t("eyebrow")}</p>
            <h1 className="page-title mt-2">{t("title")}</h1>
            <p className="page-subtitle max-w-2xl">{t("subtitle")}</p>
            <div className="mt-4 flex flex-wrap items-center gap-2 text-[12px] font-bold">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-grass-50 px-2.5 py-1 text-grass-800 ring-1 ring-grass-200">
                <TennisBall className="h-3.5 w-3.5 text-ball-500" />
                {t("stats.playtennis")}
              </span>
              <span className="text-ink-300">+</span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#1C2541] px-2.5 py-1 text-white">
                <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-[#7FA7FF]" />
                {t("stats.liga_tennisa")}
              </span>
              <HelpTooltip term="liga_tennisa" />
            </div>
          </div>
        </div>
      </header>

      <MatchFeedFilters
        key={feedQueryString(filters)}
        filters={filters}
        selectedPlayer={selectedPlayer}
        selectedTournament={selectedTournament}
        cities={cities}
        basePath="/matches"
        total={feed.total}
      />

      {feed.failed ? (
        <div className="flex flex-col items-center gap-3 rounded-[22px] border border-clay-200 bg-clay-50/60 px-6 py-10 text-center">
          <AlertTriangle className="h-8 w-8 text-clay-500" aria-hidden />
          <p className="font-display text-lg font-bold text-ink-900">{t("error.title")}</p>
          <p className="max-w-md text-sm text-ink-600">{t("error.body")}</p>
          <Link
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            href={`/matches${feedQueryString(filters)}` as any}
            className="inline-flex h-10 items-center rounded-[13px] bg-pt-primary px-4 text-sm font-bold text-white"
          >
            {t("error.cta")}
          </Link>
        </div>
      ) : feed.matches.length === 0 ? (
        <div className="flex flex-col items-center gap-4 rounded-[22px] border border-dashed border-ink-200 bg-white px-6 py-12 text-center">
          {active ? (
            <Search className="h-12 w-12 text-ink-300" aria-hidden />
          ) : (
            <TennisBall className="h-14 w-14 text-ball-500 opacity-80" />
          )}
          <div className="space-y-1">
            <h2 className="font-display text-lg font-bold text-ink-900">
              {active ? t("empty.filtered_title") : t("empty.title")}
            </h2>
            <p className="max-w-md text-sm text-ink-600">
              {active ? t("empty.filtered_body") : t("empty.body")}
            </p>
          </div>
          {active ? (
            <Link
              href="/matches"
              className="inline-flex h-10 items-center rounded-[13px] bg-pt-primary px-4 text-sm font-bold text-white transition hover:-translate-y-0.5"
            >
              {t("empty.filtered_cta")}
            </Link>
          ) : (
            <div className="flex flex-wrap justify-center gap-2">
              <Link
                href="/me/matches"
                className="inline-flex h-10 items-center rounded-[13px] bg-pt-primary px-4 text-sm font-bold text-white transition hover:-translate-y-0.5"
              >
                {t("empty.cta")}
              </Link>
              <Link
                href="/tournaments"
                className="inline-flex h-10 items-center gap-1 rounded-[13px] border border-ink-200 bg-white px-4 text-sm font-bold text-ink-800 hover:border-grass-300"
              >
                {t("empty.secondary")}
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </div>
          )}
        </div>
      ) : (
        <MatchTimeline
          key={`${feedQueryString(filters)}|${request.kind}`}
          initial={feed.matches}
          hasBefore={feed.hasBefore}
          hasAfter={feed.hasAfter}
          basePath="/matches"
          filtersQs={feedQueryString(filters).slice(1)}
          nowIso={now.toISOString()}
          locale={locale}
          autoScroll={request.kind === "around"}
        />
      )}

      <p className="flex items-start gap-2 rounded-[16px] bg-ink-50/70 px-4 py-3 text-[12.5px] leading-snug text-ink-600">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-ink-400" aria-hidden />
        {t("source_note")}
      </p>
    </div>
  );
}
