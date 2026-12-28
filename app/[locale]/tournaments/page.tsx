import type { Metadata } from "next";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { buildPageMetadata } from "@/lib/seo/metadata";
import Link from "next/link";
import { HelpPanel } from "@/components/help/help-panel";
import { EmptyState } from "@/components/help/empty-state";
import { GuestNextStepBanner } from "@/components/landing/guest-next-step-banner";
import { PageHeader } from "@/components/layout/page-header";
import { Breadcrumbs } from "@/components/seo/breadcrumbs";
import { ArrowLeft, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TournamentCard } from "@/components/domain/tournament-card";
import {
  ExternalFinishedCard,
  ExternalTournamentCard,
} from "@/components/domain/external-tournaments-section";
import { FilterBar } from "@/components/timeline/filter-bar";
import { TournamentTimeline } from "@/components/timeline/tournament-timeline";
import {
  ClubSections,
  type ClubBadge,
  type TournamentListEntry,
} from "@/components/timeline/club-sections";
import { ListViewToggle } from "@/components/timeline/list-view-toggle";
import {
  loadExternalCatalog,
  loadLtClubBadge,
  type ExternalCatalog,
} from "@/lib/external-tournaments/queries";
import { sortPublicTournaments, todayInMinsk } from "@/lib/tournaments/public-order";
import {
  LT_CLUB_KEY,
  NO_CLUB_KEY,
  parseClubKey,
  parseListView,
} from "@/lib/tournaments/club-groups";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  loadPublicTournaments,
  loadVenueCities,
  type PublicTournamentStatusFilter,
} from "./actions";
import type { Surface as CourtSurface, TournamentFormat } from "@/lib/tournaments/schema";

const TOURNAMENT_FORMATS: TournamentFormat[] = [
  "single_elimination",
  "double_elimination",
  "round_robin",
  "group_playoff",
  "swiss",
  "compass",
  "court_ladder",
];
const SURFACES: CourtSurface[] = ["hard", "clay", "grass", "carpet"];

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    status?: string;
    format?: string;
    surface?: string;
    fee?: string;
    city?: string;
    view?: string;
    club?: string;
  }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "tournamentsPublic" });
  return buildPageMetadata({
    locale,
    path: "/tournaments",
    title: t("title"),
    description: t("subtitle"),
  });
}

export default async function PublicTournamentsPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const sp = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("tournamentsPublic");
  const tNav = await getTranslations("nav");
  const tCrumb = await getTranslations("breadcrumbs");
  const tExt = await getTranslations("externalTournaments");

  const filter: PublicTournamentStatusFilter = (
    ["all", "registration", "upcoming", "in_progress", "finished"] as const
  ).includes(sp.status as PublicTournamentStatusFilter)
    ? (sp.status as PublicTournamentStatusFilter)
    : "all";
  const format = TOURNAMENT_FORMATS.includes(sp.format as TournamentFormat)
    ? (sp.format as TournamentFormat)
    : null;
  const surface = SURFACES.includes(sp.surface as CourtSurface)
    ? (sp.surface as CourtSurface)
    : null;
  const fee = sp.fee === "free" || sp.fee === "paid" ? sp.fee : null;
  const city = sp.city && sp.city.trim().length > 0 ? sp.city.trim() : null;
  const view = parseListView(sp.view);
  const clubKey = parseClubKey(sp.club);

  const hasFilter = Boolean(format || surface || fee || city);
  // Partner tournaments carry no format/surface/fee — hide them under those filters.
  const showExternal = filter !== "upcoming" && !(format || surface || fee);
  const emptyCatalog: ExternalCatalog = { registration: [], in_progress: [], finished: [] };

  const [tournaments, cities, externalCatalog, sessionUser, ltBadge] = await Promise.all([
    loadPublicTournaments({ status: filter, format, surface, fee, city }),
    loadVenueCities(),
    showExternal ? loadExternalCatalog() : Promise.resolve(emptyCatalog),
    (async () => {
      const supabase = await createSupabaseServerClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      return user;
    })(),
    loadLtClubBadge(),
  ]);
  const isGuest = !sessionUser;
  const byCity = <T extends { city: string | null }>(rows: T[]) =>
    city ? rows.filter((r) => r.city === city) : rows;
  const show = (s: "registration" | "in_progress" | "finished") => filter === "all" || filter === s;
  const ext = {
    registration: show("registration") ? byCity(externalCatalog.registration) : [],
    in_progress: show("in_progress") ? byCity(externalCatalog.in_progress) : [],
    finished: show("finished") ? byCity(externalCatalog.finished) : [],
  };
  const hasExternal = ext.registration.length + ext.in_progress.length + ext.finished.length > 0;

  const tClubs = await getTranslations("tournamentClubs");
  const clubs: Record<string, ClubBadge> = {
    [LT_CLUB_KEY]: { name: tClubs("lt_name"), logoUrl: ltBadge?.logo_url ?? null },
    [NO_CLUB_KEY]: { name: tClubs("other_name"), logoUrl: null },
  };
  for (const tn of tournaments) {
    if (tn.club) clubs[tn.club.slug] = { name: tn.club.name, logoUrl: tn.club.logo_url };
  }
  const lt = (row: { id: string; name: string; external_id: string }) => ({
    clubKey: LT_CLUB_KEY,
    name: row.name,
    href: `/tournaments/lt/${row.external_id}`,
    external: true,
    key: `lt-${row.id}`,
  });

  const today = todayInMinsk();
  const allEntries: TournamentListEntry[] = sortPublicTournaments(
    [
      ...tournaments.map((tn) => ({
        status: tn.status,
        starts_on: tn.starts_on,
        start_time: tn.start_time,
        ends_on: tn.ends_on,
        key: tn.id,
        clubKey: tn.club?.slug ?? NO_CLUB_KEY,
        name: tn.name,
        href: `/tournaments/${tn.id}`,
        external: false,
        node: <TournamentCard tn={tn} locale={locale} />,
      })),
      ...ext.registration.map((row) => ({
        ...lt(row),
        status: "registration" as const,
        starts_on: row.starts_on,
        start_time: null,
        ends_on: row.ends_on,
        node: (
          <li className="list-none">
            <ExternalTournamentCard row={row} locale={locale} variant="web" mode="registration" />
          </li>
        ),
      })),
      ...ext.in_progress.map((row) => ({
        ...lt(row),
        status: "in_progress" as const,
        starts_on: row.starts_on,
        start_time: null,
        ends_on: row.ends_on,
        node: (
          <li className="list-none">
            <ExternalTournamentCard row={row} locale={locale} variant="web" mode="in_progress" />
          </li>
        ),
      })),
      ...ext.finished.map((row) => ({
        ...lt(row),
        status: "finished" as const,
        starts_on: row.starts_on,
        start_time: null,
        ends_on: row.ends_on,
        node: (
          <li className="list-none">
            <ExternalFinishedCard row={row} locale={locale} variant="web" />
          </li>
        ),
      })),
    ],
    today,
  );
  const clubView = clubKey !== null && clubs[clubKey] ? clubKey : null;
  const entries = clubView ? allEntries.filter((e) => e.clubKey === clubView) : allEntries;

  type HrefOver = Partial<
    Record<"status" | "format" | "surface" | "fee" | "city" | "view" | "club", string | null>
  >;
  const pathWith = (over: HrefOver) => {
    const params = new URLSearchParams();
    const cur = { status: filter, format, surface, fee, city, view, club: clubView, ...over };
    for (const [k, v] of Object.entries(cur)) {
      if (v && !(k === "status" && v === "all") && !(k === "view" && v === "clubs")) {
        params.set(k, v);
      }
    }
    const qs = params.toString();
    return `/tournaments${qs ? `?${qs}` : ""}`;
  };
  const hrefWith = (over: HrefOver) => `/${locale}${pathWith(over)}`;
  const chips = [
    city ? { key: "city", label: city } : null,
    format ? { key: "format", label: t(`format.${format}`) } : null,
    surface ? { key: "surface", label: t(`surfaces.${surface}`) } : null,
    fee ? { key: "fee", label: t(`filters.fee_options.${fee}`) } : null,
  ].filter((c): c is { key: "city" | "format" | "surface" | "fee"; label: string } => c !== null);
  const selectCls =
    "w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 py-2.5 text-sm focus:border-grass-500 focus:outline-none focus:ring-1 focus:ring-grass-500";

  return (
    <div className="page-shell space-y-6">
      <Breadcrumbs
        locale={locale}
        items={[
          { name: tCrumb("home"), path: "" },
          { name: tNav("tournaments"), path: "/tournaments" },
        ]}
      />
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        help={
          <HelpPanel
            pageId="public-tournaments"
            variant="inline"
            why={t("help.why")}
            what={[t("help.what.1"), t("help.what.2"), t("help.what.3")]}
            result={[t("help.result.1"), t("help.result.2")]}
          />
        }
      />

      <GuestNextStepBanner isGuest={isGuest} current="tournaments" />

      <FilterBar
        activeCount={chips.length}
        labels={{
          open: t("filters.open"),
          title: t("filters.title"),
          close: t("filters.close"),
        }}
        leading={
          <nav
            className="-mx-1 flex gap-1.5 overflow-x-auto px-1 [&::-webkit-scrollbar]:hidden"
            style={{ scrollbarWidth: "none" }}
          >
            {(["all", "registration", "upcoming", "in_progress", "finished"] as const).map((s) => (
              <Link
                key={s}
                href={hrefWith({ status: s })}
                className={`inline-flex h-10 shrink-0 items-center whitespace-nowrap rounded-full px-4 text-[13px] font-bold transition-colors duration-200 ${
                  filter === s
                    ? "bg-pt-primary text-white shadow-glow"
                    : "border border-[rgba(20,60,30,0.12)] bg-white text-[#3A5445] hover:border-grass-300 hover:text-grass-700"
                }`}
              >
                {t(`tabs.${s}`)}
              </Link>
            ))}
          </nav>
        }
        chips={
          chips.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {chips.map((c) => (
                <Link
                  key={c.key}
                  href={hrefWith({ [c.key]: null })}
                  aria-label={t("filters.remove", { label: c.label })}
                  className="inline-flex h-8 items-center gap-1 rounded-full bg-grass-50 pl-3 pr-2 text-[12.5px] font-bold text-grass-800 ring-1 ring-grass-200 hover:bg-grass-100"
                >
                  {c.label}
                  <X className="h-3.5 w-3.5" aria-hidden />
                </Link>
              ))}
              <span className="ml-1 text-xs tabular-nums text-ink-500">
                {t("filters.results_count", { count: tournaments.length })}
              </span>
              <Link
                href={hrefWith({ city: null, format: null, surface: null, fee: null })}
                className="ml-auto text-xs font-bold text-grass-700 hover:underline"
              >
                {t("filters.reset")}
              </Link>
            </div>
          ) : null
        }
        sheet={
          <form
            id="tournament-filters"
            action={`/${locale}/tournaments`}
            method="get"
            className="grid gap-3"
          >
            {filter !== "all" ? <input type="hidden" name="status" value={filter} /> : null}
            {view !== "clubs" ? <input type="hidden" name="view" value={view} /> : null}
            {clubView ? <input type="hidden" name="club" value={clubView} /> : null}
            <label className="text-xs font-medium text-ink-700">
              <span className="label-eyebrow mb-1 block">{t("filters.city")}</span>
              <select name="city" defaultValue={city ?? ""} className={selectCls}>
                <option value="">{t("filters.any_city")}</option>
                {cities.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium text-ink-700">
              <span className="label-eyebrow mb-1 block">{t("filters.format_label")}</span>
              <select name="format" defaultValue={format ?? ""} className={selectCls}>
                <option value="">{t("filters.any_format")}</option>
                {TOURNAMENT_FORMATS.map((f) => (
                  <option key={f} value={f}>
                    {t(`format.${f}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium text-ink-700">
              <span className="label-eyebrow mb-1 block">{t("filters.surface")}</span>
              <select name="surface" defaultValue={surface ?? ""} className={selectCls}>
                <option value="">{t("filters.any_surface")}</option>
                {SURFACES.map((s) => (
                  <option key={s} value={s}>
                    {t(`surfaces.${s}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium text-ink-700">
              <span className="label-eyebrow mb-1 block">{t("filters.fee")}</span>
              <select name="fee" defaultValue={fee ?? ""} className={selectCls}>
                <option value="">{t("filters.fee_options.any")}</option>
                <option value="free">{t("filters.fee_options.free")}</option>
                <option value="paid">{t("filters.fee_options.paid")}</option>
              </select>
            </label>
          </form>
        }
        footer={
          <div className="flex items-center gap-2">
            <Button asChild variant="secondary" size="sm">
              <Link href={hrefWith({ city: null, format: null, surface: null, fee: null })}>
                {t("filters.reset")}
              </Link>
            </Button>
            <Button
              type="submit"
              form="tournament-filters"
              variant="primary"
              size="sm"
              className="flex-1"
            >
              {t("filters.apply")}
            </Button>
          </div>
        }
      />

      {tournaments.length === 0 && !hasExternal ? (
        hasFilter ? (
          <EmptyState
            title={t("filters.empty_filtered_title")}
            description={t("filters.empty_filtered_body")}
            ctaLabel={t("filters.reset")}
            ctaHref={hrefWith({ city: null, format: null, surface: null, fee: null })}
          />
        ) : (
          <EmptyState
            title={t("empty.title")}
            description={t("empty.description")}
            ctaLabel={t("empty.cta")}
            ctaHref="/me/tournaments"
          />
        )
      ) : (
        <>
          {clubView ? (
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={hrefWith({ club: null })}
                className="inline-flex h-9 items-center gap-1 rounded-full border border-[rgba(20,60,30,0.12)] bg-white px-3.5 text-[13px] font-bold text-grass-800 hover:border-grass-300"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden />
                {tClubs("back_to_clubs")}
              </Link>
              <h2 className="font-display text-[18px] font-extrabold tracking-tight text-ink-900">
                {clubs[clubView].name}
              </h2>
            </div>
          ) : (
            <ListViewToggle
              label={tClubs("view_label")}
              items={[
                {
                  href: pathWith({ view: null }),
                  label: tClubs("view_clubs"),
                  active: view === "clubs",
                },
                {
                  href: pathWith({ view: "date" }),
                  label: tClubs("view_date"),
                  active: view === "date",
                },
              ]}
            />
          )}
          {clubView && entries.length === 0 ? (
            <EmptyState
              title={tClubs("club_empty_title")}
              description={tClubs("club_empty_body")}
              ctaLabel={tClubs("back_to_clubs")}
              ctaHref={hrefWith({ club: null })}
            />
          ) : view === "clubs" && !clubView ? (
            <ClubSections
              entries={entries}
              clubs={clubs}
              today={today}
              locale={locale}
              clubHref={(key) => pathWith({ club: key })}
            />
          ) : (
            <TournamentTimeline
              entries={entries}
              today={today}
              locale={locale}
              labels={{
                now: t("timeline.now"),
                toNow: t("timeline.to_now"),
                current: t("sections.in_progress"),
                count: (n) => String(n),
              }}
            />
          )}
          {hasExternal ? <p className="text-xs text-ink-500">{tExt("disclaimer")}</p> : null}
        </>
      )}
    </div>
  );
}
