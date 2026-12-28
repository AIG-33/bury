import { getCountryOptions } from "@/lib/geo/countries";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { Link } from "@/i18n/routing";
import { Award, ArrowRight, MapPin, TrendingUp, UserRound } from "lucide-react";
import { HelpPanel } from "@/components/help/help-panel";
import { ChangePasswordCard } from "@/components/profile/change-password-card";
import { DeleteAccountSection } from "@/components/account/delete-account";
import { ExternalRatingCard } from "@/components/profile/external-rating-card";
import { ProfileForm } from "./profile-form";
import { ProfileOverview } from "./profile-overview";
import { TelegramLinkCard } from "./telegram-link-card";
import { loadMyProfile, loadMyProfileHeaderStats, loadTelegramLinkState } from "./actions";
import { loadMyCoachApplications } from "../become-coach/actions";
import { loadMyExternalRating } from "@/lib/rating/external/actions-impl";
import { loadMyRatingTab } from "@/lib/rating/history";
import { ltEloTiles, mergeMyMatches, myMatchFromPt } from "@/lib/rating/my-matches";
import { loadPlayerLtMatches } from "@/lib/rating/my-matches-query";
import { getMyMatchRowLabels } from "@/components/rating/my-match-row-labels";
import { withMyMatchRatings } from "@/lib/rating/at-match-query";
import { WEEKDAYS, TIME_SLOTS } from "@/lib/profile/schema";
import { AttentionSummary } from "@/components/domain/attention-summary";
import { loadMyAttention } from "@/lib/notifications/attention-server";

type Props = { params: Promise<{ locale: string }> };

export default async function ProfilePage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("profile");
  const tSec = await getTranslations("accountSecurity");
  const tDel = await getTranslations("accountDeletion");
  const tBecome = await getTranslations("becomeCoach");
  const tExt = await getTranslations("externalRating");

  const result = await loadMyProfile();
  if (!result.ok) redirect(`/${locale}/login`);

  const { profile } = result;
  const [
    externalRating,
    telegramState,
    headerStats,
    ratingTab,
    ratingTabDoubles,
    ltMatches,
    rowLabels,
    attention,
  ] = await Promise.all([
    loadMyExternalRating(),
    loadTelegramLinkState(),
    loadMyProfileHeaderStats(),
    loadMyRatingTab(),
    loadMyRatingTab("doubles", { historyLimit: 1, matchesLimit: 10 }),
    loadPlayerLtMatches(profile.id, { surface: "web", limit: 10 }),
    getMyMatchRowLabels(),
    loadMyAttention(),
  ]);
  const ltTiles = ltMatches ? ltEloTiles(ltMatches.card) : null;
  const recentMatches = await withMyMatchRatings(
    mergeMyMatches(
      [...(ratingTab?.recentMatches ?? []), ...(ratingTabDoubles?.recentMatches ?? [])].flatMap(
        (m) => {
          const row = myMatchFromPt(m, "web");
          return row ? [row] : [];
        },
      ),
      ltMatches?.matches ?? [],
    ),
    { ourId: profile.id, ltId: ltMatches?.card.player.external_id },
  );
  const tTg = await getTranslations("telegramLink");

  // Surface the "become a coach" entry point right inside the player profile.
  // We piggyback on the same loader so we know whether the player is already
  // a coach, has a pending application, or can submit one.
  const applicationsResult = await loadMyCoachApplications();
  const becomeCoachState =
    applicationsResult.ok && applicationsResult.is_already_coach
      ? "is_coach"
      : applicationsResult.ok && applicationsResult.applications[0]?.status === "pending"
        ? "pending"
        : applicationsResult.ok && applicationsResult.applications[0]?.status === "rejected"
          ? "rejected"
          : "none";

  // Build copy for the client form
  const fields: Record<string, string> = Object.fromEntries(
    [
      "first_name",
      "last_name",
      "date_of_birth",
      "gender",
      "favorite_player",
      "motto",
      "phone",
      "whatsapp",
      "telegram_username",
      "primary_badge",
      "social_instagram",
      "social_facebook",
      "social_x",
      "social_tiktok",
      "social_youtube",
      "social_website",
      "city",
      "country",
      "dominant_hand",
      "backhand_style",
      "favorite_surface",
      "visible_in_find_player",
      "visible_in_leaderboard",
      "notification_email",
      "notification_whatsapp",
      "notification_telegram",
      "locale",
      "health_notes",
      "emergency_contact",
    ].map((k) => [k, t(`form.fields.${k}`)]),
  );

  const hints: Record<string, string> = Object.fromEntries(
    [
      "date_of_birth",
      "motto",
      "phone",
      "whatsapp",
      "telegram_username",
      "country",
      "backhand_style",
      "availability",
      "visible_in_find_player",
      "visible_in_leaderboard",
      "notification_email",
      "notification_whatsapp",
      "notification_telegram",
      "health_notes",
    ].map((k) => [k, t(`form.hints.${k}`)]),
  );

  const copy = {
    save: t("form.save"),
    saving: t("form.saving"),
    saved: t("form.saved"),
    error: t("form.error"),
    errors: {
      invalid_payload: t("form.errors.invalid_payload"),
      invalid_fields_prefix: t("form.errors.invalid_fields_prefix"),
      not_authenticated: t("form.errors.not_authenticated"),
      unknown: t("form.errors.unknown"),
    },
    field_errors: {
      invalid_url: t("form.field_errors.invalid_url"),
      invalid_phone: t("form.field_errors.invalid_phone"),
      invalid_telegram: t("form.field_errors.invalid_telegram"),
      invalid_date: t("form.field_errors.invalid_date"),
      too_long: t("form.field_errors.too_long"),
      required: t("form.field_errors.required"),
      invalid: t("form.field_errors.invalid"),
    },
    none: t("form.none"),
    matches_count: t("form_matches", { n: profile.rated_matches_count }),
    sections: {
      personal: t("form.sections.personal"),
      contacts: t("form.sections.contacts"),
      socials: t("form.sections.socials"),
      location: t("form.sections.location"),
      sport: t("form.sections.sport"),
      availability: t("form.sections.availability"),
      privacy: t("form.sections.privacy"),
      notifications: t("form.sections.notifications"),
      health: t("form.sections.health"),
    },
    fields,
    hints,
    enums: {
      gender: {
        m: t("form.enums.gender.m"),
        f: t("form.enums.gender.f"),
        other: t("form.enums.gender.other"),
      },
      hand: {
        R: t("form.enums.hand.R"),
        L: t("form.enums.hand.L"),
      },
      backhand: {
        one_handed: t("form.enums.backhand.one_handed"),
        two_handed: t("form.enums.backhand.two_handed"),
      },
      surface: {
        hard: t("form.enums.surface.hard"),
        clay: t("form.enums.surface.clay"),
        grass: t("form.enums.surface.grass"),
        carpet: t("form.enums.surface.carpet"),
      },
      locale: {
        ru: t("form.enums.locale.ru"),
        en: t("form.enums.locale.en"),
      },
      weekday: Object.fromEntries(WEEKDAYS.map((d) => [d, t(`form.enums.weekday.${d}`)])) as Record<
        (typeof WEEKDAYS)[number],
        string
      >,
      daypart: Object.fromEntries(
        TIME_SLOTS.map((s) => [s, t(`form.enums.daypart.${s}`)]),
      ) as Record<(typeof TIME_SLOTS)[number], string>,
    },
    avatar: {
      upload: t("form.avatar.upload"),
      uploading: t("form.avatar.uploading"),
      remove: t("form.avatar.remove"),
      too_large: t("form.avatar.too_large"),
      bad_mime: t("form.avatar.bad_mime"),
      requirements: t("form.avatar.requirements"),
    },
  };

  return (
    <div className="page-shell space-y-6">
      {/* Dark profile header (spec §4.6): avatar in a gradient ring, name,
          city, 4 stat tiles (ELO / matches / wins / winrate). */}
      <section className="hero-dark p-5 md:p-8">
        <div className="relative flex flex-wrap items-start gap-4 md:gap-6">
          <span className="grid h-20 w-20 shrink-0 place-items-center rounded-full bg-pt-lime p-[3px] md:h-24 md:w-24">
            {profile.avatar_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={profile.avatar_url}
                alt=""
                className="h-full w-full rounded-full object-cover"
              />
            ) : (
              <span className="grid h-full w-full place-items-center rounded-full bg-grass-900 text-ball-400">
                <UserRound className="h-8 w-8" />
              </span>
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h1
                className="font-display font-extrabold text-white"
                style={{ fontSize: "clamp(22px, 3.4vw, 32px)", letterSpacing: "-0.5px" }}
              >
                {profile.display_name ?? t("title")}
              </h1>
              <HelpPanel
                pageId="me-profile"
                variant="inline"
                why={t("help.why")}
                what={[t("help.what.1"), t("help.what.2"), t("help.what.3")]}
                result={[t("help.result.1"), t("help.result.2")]}
              />
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-white/70">
              {profile.city && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5" />
                  {profile.city}
                </span>
              )}
              <span>{t("hello", { name: profile.display_name ?? profile.email ?? "player" })}</span>
            </p>
            <Link
              href="/me/rating"
              className="glass-on-dark mt-3 inline-flex h-10 items-center gap-1.5 rounded-[13px] px-4 text-[13px] font-bold transition-colors hover:bg-white/15"
            >
              <TrendingUp className="h-4 w-4 text-ball-400" />
              {t("header.rating_cta")}
            </Link>
          </div>
        </div>

        <dl className="relative mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {[
            { label: t("header.stats.elo_singles"), value: String(profile.current_elo) },
            {
              label: t("header.stats.elo_doubles"),
              value: String(profile.current_elo_doubles),
            },
            ...(ltTiles
              ? [
                  {
                    label: t("header.stats.elo_lt_singles"),
                    value: ltTiles.singles.elo != null ? String(ltTiles.singles.elo) : "—",
                  },
                  {
                    label: t("header.stats.elo_lt_doubles"),
                    value: ltTiles.doubles.elo != null ? String(ltTiles.doubles.elo) : "—",
                  },
                ]
              : []),
            { label: t("header.stats.matches"), value: String(headerStats.matches_total) },
            { label: t("header.stats.wins"), value: String(headerStats.wins) },
            {
              label: t("header.stats.winrate"),
              value: headerStats.winrate == null ? "—" : `${headerStats.winrate}%`,
            },
          ].map((s) => (
            <div key={s.label} className="rounded-[16px] bg-white/10 p-3.5 backdrop-blur-sm">
              <dt className="label-eyebrow-dark">{s.label}</dt>
              <dd className="mt-1 font-mono text-2xl font-bold tabular-nums leading-none text-white">
                {s.value}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {attention ? <AttentionSummary counts={attention} /> : null}

      {/* Spec §4.6: recent matches + achievements + ELO mini-chart. */}
      <ProfileOverview
        locale={locale}
        matches={recentMatches}
        rowLabels={rowLabels}
        history={ratingTab?.history ?? []}
        stats={{ matches_total: headerStats.matches_total, wins: headerStats.wins }}
        eloStatus={profile.elo_status}
        copy={{
          recent: {
            title: t("overview.recent.title"),
            all: t("overview.recent.all"),
            empty_title: t("overview.recent.empty_title"),
            empty_body: t("overview.recent.empty_body"),
            empty_cta: t("overview.recent.empty_cta"),
            won: t("overview.recent.won"),
            lost: t("overview.recent.lost"),
            cancelled: t("overview.recent.cancelled"),
          },
          achievements: {
            title: t("overview.achievements.title"),
            first_match: t("overview.achievements.first_match"),
            ten_matches: t("overview.achievements.ten_matches"),
            five_wins: t("overview.achievements.five_wins"),
            established: t("overview.achievements.established"),
            locked_hint: t("overview.achievements.locked_hint"),
          },
          chart: {
            title: t("overview.chart.title"),
            empty: t("overview.chart.empty"),
          },
        }}
      />

      {becomeCoachState !== "is_coach" && (
        <Link
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          href={"/me/become-coach" as any}
          className="lift-on-hover group flex items-start gap-3 rounded-xl2 border border-grass-200 bg-grass-50/60 p-4 shadow-card transition hover:border-grass-300 hover:bg-grass-50"
        >
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-grass-100 text-grass-700">
            <Award className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-display text-base font-semibold text-grass-900">
              {tBecome("profile_card.title")}
            </p>
            <p className="mt-1 text-sm text-grass-800">
              {becomeCoachState === "pending"
                ? tBecome("profile_card.body_pending")
                : becomeCoachState === "rejected"
                  ? tBecome("profile_card.body_rejected")
                  : tBecome("profile_card.body_none")}
            </p>
          </div>
          <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-grass-700 transition group-hover:translate-x-0.5" />
        </Link>
      )}

      <ExternalRatingCard
        locale={locale as "ru" | "en"}
        initial={externalRating}
        copy={{
          title: tExt("card.title"),
          subtitle: tExt("card.subtitle"),
          source_label: tExt("source_label"),
          not_connected_title: tExt("not_connected.title"),
          not_connected_body: tExt("not_connected.body"),
          not_connected_cta: tExt("not_connected.cta"),
          refresh: tExt("refresh"),
          refreshing: tExt("refreshing"),
          refreshed_now: tExt("refreshed_now"),
          refreshed_ago: tExt.raw("refreshed_ago") as string,
          disconnect: tExt("disconnect"),
          disconnecting: tExt("disconnecting"),
          confirm_disconnect: tExt("confirm_disconnect"),
          imported_at_label: tExt("imported_at_label"),
          last_refreshed_label: tExt("last_refreshed_label"),
          last_refresh_error_label: tExt("last_refresh_error_label"),
          open_on_lt: tExt("open_on_lt"),
          errors: {
            not_authenticated: tExt("errors.not_authenticated"),
            no_external_rating: tExt("errors.no_external_rating"),
            rate_limited: tExt("errors.rate_limited"),
            upstream_unreachable: tExt("errors.upstream_unreachable"),
            upstream_error: tExt("errors.upstream_error"),
            player_not_found: tExt("errors.player_not_found"),
            db_error: tExt("errors.db_error"),
            unknown: tExt("errors.unknown"),
          },
        }}
      />

      <TelegramLinkCard
        linked={telegramState.linked}
        botUsername={telegramState.botUsername}
        startUrl={telegramState.startUrl}
        copy={{
          title: tTg("title"),
          body_linked: tTg("body_linked"),
          body_unlinked: tTg("body_unlinked"),
          cta_open_bot: tTg("cta_open_bot"),
          cta_copy_link: tTg("cta_copy_link"),
          cta_copied: tTg("cta_copied"),
          not_configured: tTg("not_configured"),
        }}
      />

      <ProfileForm
        locale={locale as "ru" | "en"}
        profile={profile}
        copy={copy}
        countryOptions={getCountryOptions(locale)}
      />

      {profile.email && (
        <ChangePasswordCard
          email={profile.email}
          copy={{
            title: tSec("title"),
            subtitle: tSec("subtitle"),
            email_label: tSec("email_label"),
            current_password: tSec("current_password"),
            new_password: tSec("new_password"),
            confirm_password: tSec("confirm_password"),
            cta_change: tSec("cta_change"),
            cta_send_link: tSec("cta_send_link"),
            link_mode_hint: tSec("link_mode_hint"),
            toggle_to_link: tSec("toggle_to_link"),
            toggle_to_direct: tSec("toggle_to_direct"),
            sending: tSec("sending"),
            saving: tSec("saving"),
            success_changed: tSec("success_changed"),
            success_link_sent: tSec("success_link_sent"),
            error: tSec("error"),
            mismatch: tSec("mismatch"),
            min_hint: tSec("min_hint"),
            wrong_current: tSec("wrong_current"),
          }}
        />
      )}

      <DeleteAccountSection
        variant="card"
        redirectTo={`/${locale}?account_deleted=1`}
        copy={{
          trigger: tDel("trigger"),
          card_title: tDel("card_title"),
          card_body: tDel("card_body"),
          dialog_title: tDel("dialog_title"),
          dialog_warning: tDel("dialog_warning"),
          consequences: [
            tDel("consequence_login"),
            tDel("consequence_profile"),
            tDel("consequence_personal"),
            tDel("consequence_history"),
          ],
          confirm_hint: tDel("confirm_hint", { word: tDel("confirm_word") }),
          confirm_word: tDel("confirm_word"),
          cancel: tDel("cancel"),
          confirm_cta: tDel("confirm_cta"),
          deleting: tDel("deleting"),
          blocked_title: tDel("blocked_title"),
          blocked_body: tDel("blocked_body"),
          blocked_clubs_label: tDel("blocked_clubs_label"),
          blocked_tournaments_label: tDel("blocked_tournaments_label"),
          error_generic: tDel("error_generic"),
        }}
      />
    </div>
  );
}
