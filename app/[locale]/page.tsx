import type { Metadata } from "next";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { JsonLdScript } from "@/components/seo/json-ld-script";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { buildOrganizationJsonLd, buildWebSiteJsonLd } from "@/lib/seo/json-ld";
import { buildPageMetadata } from "@/lib/seo/metadata";
import { LandingHero } from "@/components/landing/landing-hero";
import { LandingTodayMatches } from "@/components/landing/landing-today-matches";
import { LandingOpenTournaments } from "@/components/landing/landing-open-tournaments";
import { BenefitsSection } from "@/components/landing/benefits-section";
import { HowItWorks } from "@/components/landing/how-it-works";
import { CoachCta } from "@/components/landing/coach-cta";
import { FinalCta } from "@/components/landing/final-cta";
import { loadLandingMatches, type LandingMatches } from "@/lib/matches/home-query";
import { mixLandingTournaments, pickOpenTournaments } from "@/lib/tournaments/landing";
import { loadOpenExternalTournaments } from "@/lib/external-tournaments/queries";
import {
  loadMyApplicationStatuses,
  type MyApplicationStatus,
} from "@/lib/tournaments/viewer-query";
import { loadPublicTournaments } from "./tournaments/actions";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ account_deleted?: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "seo.home" });
  return buildPageMetadata({
    locale,
    path: "/",
    title: t("title"),
    description: t("description"),
  });
}

type LandingHrefs = {
  primary: string;
  primaryLabelKey: "cta_primary" | "cta_primary_authed";
  rating: string;
  find: string;
  tournaments: string;
  coaches: string;
  coachCta: string;
  userId: string | null;
};

// Resolve all landing CTAs in one Supabase round-trip.
// The «Турниры» CTAs always lead to the public /tournaments catalogue.
// - Anonymous visitors: primary → /login (sign-up funnel). Benefit cards →
//   public catalogues so guests can browse real data.
// - Signed-in player: primary → /me/find (find a sparring partner —
//   matches the new positioning of the project: sparring/coaches/
//   tournaments first, rating later).
// - Signed-in coach/admin: primary → /coach/dashboard.
async function resolveLandingHrefs(): Promise<LandingHrefs> {
  const fallback: LandingHrefs = {
    primary: "/login",
    primaryLabelKey: "cta_primary",
    rating: "/login",
    find: "/login",
    tournaments: "/tournaments",
    coaches: "/coaches",
    coachCta: "/login",
    userId: null,
  };
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return fallback;
    const { data: profile } = (await supabase
      .from("profiles")
      .select("is_coach, is_admin")
      .eq("id", user.id)
      .maybeSingle()) as {
      data: { is_coach: boolean; is_admin: boolean } | null;
    };
    const isStaff = !!(profile?.is_coach || profile?.is_admin);
    return {
      primary: isStaff ? "/coach/dashboard" : "/me/find",
      primaryLabelKey: "cta_primary_authed",
      rating: "/me/rating",
      find: "/me/find",
      tournaments: "/me/tournaments",
      coaches: "/coaches",
      coachCta: isStaff ? "/coach/dashboard" : "/me/profile",
      userId: user.id,
    };
  } catch {
    return fallback;
  }
}

export default async function LandingPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const accountDeleted = (await searchParams)?.account_deleted === "1";
  setRequestLocale(locale);
  const t = await getTranslations("landing");
  const tDel = await getTranslations("accountDeletion");
  const now = new Date();
  const [hrefs, allPublic, leagueOpen, todayMatches] = await Promise.all([
    resolveLandingHrefs(),
    loadPublicTournaments({ status: "all" }).catch(() => []),
    loadOpenExternalTournaments().catch(() => []),
    loadLandingMatches(now).catch((): LandingMatches => ({ scope: "around", matches: [] })),
  ]);
  const openTiles = pickOpenTournaments(allPublic, now);
  const tournamentTiles = mixLandingTournaments(openTiles, leagueOpen, now);
  const applications = hrefs.userId
    ? await loadMyApplicationStatuses(
        hrefs.userId,
        openTiles.map((x) => x.tn.id),
      )
    : new Map<string, MyApplicationStatus>();
  const liveCount = allPublic.filter((tn) => tn.status === "in_progress").length;

  return (
    <>
      <JsonLdScript data={[buildOrganizationJsonLd(), buildWebSiteJsonLd(locale)]} />
      {accountDeleted && (
        <div className="page-shell !py-4">
          <p className="rounded-xl2 border border-grass-200 bg-grass-50 px-4 py-3 text-sm font-semibold text-grass-800">
            {tDel("deleted_banner")}
          </p>
        </div>
      )}
      <LandingHero
        primaryCtaHref={hrefs.primary}
        primaryCtaLabel={t(`hero.${hrefs.primaryLabelKey}`)}
        liveCount={liveCount}
      />
      <LandingTodayMatches locale={locale} data={todayMatches} now={now} />
      <LandingOpenTournaments
        locale={locale}
        tiles={tournamentTiles}
        authed={!!hrefs.userId}
        applications={applications}
      />
      <BenefitsSection
        ratingHref={hrefs.rating}
        findHref={hrefs.find}
        tournamentsHref={hrefs.tournaments}
        coachesHref={hrefs.coaches}
      />
      <HowItWorks />
      <CoachCta ctaHref={hrefs.coachCta} />
      <FinalCta
        primaryCtaHref={hrefs.primary}
        primaryCtaLabel={t(`final.${hrefs.primaryLabelKey}`)}
      />
    </>
  );
}
