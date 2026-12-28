import { setRequestLocale, getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { Link } from "@/i18n/routing";
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Minus,
  Sparkles,
  Trophy,
  ArrowRight,
  User,
  Users,
} from "lucide-react";
import { HelpPanel } from "@/components/help/help-panel";
import { HelpTooltip } from "@/components/help/help-tooltip";
import { EmptyState } from "@/components/help/empty-state";
import {
  loadMyRatingTab,
  type RatingDiscipline,
  type RatingLtMatchRow,
  type RatingMatchRow,
} from "@/lib/rating/history";
import { loadMyExternalRating } from "@/lib/rating/external/actions-impl";
import { loadMyExternalRatingTimeline } from "@/lib/rating/external/history";
import { PageHeader } from "@/components/layout/page-header";
import { ExternalRatingStrip } from "@/components/profile/external-rating-strip";
import { LevelBadge } from "@/components/rating/level-badge";
import { RatingDisplay } from "@/components/rating/rating-display";
import { ExternalEloChart } from "@/components/rating/external-elo-chart";
import { EloChart } from "./elo-chart";
import { getChartPointCopy } from "@/components/rating/chart-point-copy";
import { loadPtChartPointInfo } from "@/lib/rating/chart-points-query";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ discipline?: string }>;
};

export default async function MyRatingPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const sp = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("rating");
  const tExt = await getTranslations("externalRating");

  const discipline: RatingDiscipline = sp.discipline === "doubles" ? "doubles" : "singles";
  const isDoubles = discipline === "doubles";

  const data = await loadMyRatingTab(discipline);
  if (!data) redirect(`/${locale}/login`);

  const [externalRating, externalTimeline, pointInfo, pointCopy] = await Promise.all([
    loadMyExternalRating(),
    loadMyExternalRatingTimeline(),
    loadPtChartPointInfo(data.playerId, data.history),
    getChartPointCopy(),
  ]);

  const { hero, history, recentMatches, ltMatches, needs_onboarding_quiz } = data;
  const matchList = [
    ...recentMatches.map((m) => ({ kind: "own" as const, played_at: m.played_at, m })),
    ...ltMatches.map((m) => ({ kind: "lt" as const, played_at: m.played_at, m })),
  ].sort((a, b) => Date.parse(b.played_at) - Date.parse(a.played_at));
  const deltaPositive = hero.delta_30d >= 0;
  const extDelta30d = externalTimeline?.delta_30d ?? 0;
  const extDeltaPositive = extDelta30d >= 0;

  const dateFmt = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });

  return (
    <div className="page-shell space-y-8">
      <PageHeader
        eyebrow={t("eyebrow")}
        title={t("title")}
        subtitle={t("subtitle")}
        help={
          <HelpPanel
            pageId="me-rating"
            variant="inline"
            why={t("help.why")}
            what={[t("help.what.1"), t("help.what.2"), t("help.what.3")]}
            result={[t("help.result.1"), t("help.result.2")]}
          />
        }
      />

      {needs_onboarding_quiz && (
        <section
          aria-live="polite"
          className="relative overflow-hidden rounded-2xl border-2 border-ball-400 bg-gradient-to-br from-ball-50 via-white to-grass-50 p-5 shadow-[0_18px_48px_-18px_rgba(234,179,8,0.45)] sm:p-6"
        >
          <span
            aria-hidden
            className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-ball-200/60 blur-2xl"
          />
          <div className="relative flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex gap-4">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-pt-lime text-[#123320] shadow-[0_10px_24px_-10px_rgba(169,221,63,0.9)]">
                <Sparkles className="h-6 w-6" />
              </span>
              <div className="min-w-0">
                <p className="label-eyebrow text-ball-700">{t("quiz_cta.eyebrow")}</p>
                <h2 className="mt-1 font-display text-xl font-bold text-ink-900 sm:text-2xl">
                  {t("quiz_cta.title")}
                </h2>
                <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-ink-700">
                  {t("quiz_cta.body")}
                </p>
                <ul className="mt-3 space-y-1 text-sm text-ink-600">
                  <li className="flex items-start gap-2">
                    <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-grass-600" />
                    {t("quiz_cta.bullet1")}
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-grass-600" />
                    {t("quiz_cta.bullet2")}
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-grass-600" />
                    {t("quiz_cta.bullet3")}
                  </li>
                </ul>
              </div>
            </div>

            <Link href="/onboarding/quiz" className="btn btn-primary self-stretch sm:self-auto">
              {t("quiz_cta.cta")}
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </section>
      )}

      {/* Discipline switcher: singles ↔ doubles are separate ladders. */}
      <nav className="inline-flex rounded-xl border border-ink-200 bg-white p-1 text-sm font-medium">
        <Link
          href="/me/rating"
          className={
            "inline-flex items-center gap-1.5 rounded-lg px-4 py-2 transition " +
            (!isDoubles ? "bg-grass-500 text-white shadow-card" : "text-ink-600 hover:bg-ink-50")
          }
        >
          <User className="h-4 w-4" />
          {t("discipline.singles")}
        </Link>
        <Link
          /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
          href={"/me/rating?discipline=doubles" as any}
          className={
            "inline-flex items-center gap-1.5 rounded-lg px-4 py-2 transition " +
            (isDoubles ? "bg-grass-500 text-white shadow-card" : "text-ink-600 hover:bg-ink-50")
          }
        >
          <Users className="h-4 w-4" />
          {t("discipline.doubles")}
        </Link>
      </nav>

      {/* Hero: current Elo */}
      <section className="surface-card overflow-hidden bg-gradient-to-br from-grass-50 via-white to-white">
        <div className="flex flex-col items-start gap-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="label-eyebrow">{isDoubles ? t("hero.label_doubles") : t("hero.label")}</p>
            <div className="mt-2 flex items-center gap-4">
              <Trophy className="h-12 w-12 text-ball-500 drop-shadow-[0_4px_12px_rgba(31,138,76,0.25)]" />
              <RatingDisplay
                internalElo={hero.current_elo}
                internalStatus={hero.elo_status}
                external={
                  externalRating
                    ? isDoubles
                      ? externalRating.external_elo_doubles != null
                        ? {
                            source: "liga_tennisa",
                            elo: externalRating.external_elo_doubles,
                            displayTier: externalRating.display_tier,
                            externalUrl: externalRating.external_url,
                            lastRefreshedAt: externalRating.last_refreshed_at,
                            isCalibrating: externalRating.is_calibrating_doubles,
                          }
                        : null
                      : {
                          source: "liga_tennisa",
                          elo: externalRating.external_elo,
                          displayTier: externalRating.display_tier,
                          externalUrl: externalRating.external_url,
                          lastRefreshedAt: externalRating.last_refreshed_at,
                          isCalibrating: externalRating.is_calibrating_singles,
                        }
                    : null
                }
                variant="stacked"
                size="lg"
              />
            </div>
            <div className="mt-3">
              <LevelBadge elo={hero.current_elo} size="md" />
            </div>
            <p className="mt-3 text-[15px] text-ink-600">
              {t(`hero.status.${hero.elo_status}`)} ·{" "}
              {t("hero.matches", { n: hero.rated_matches_count })}
            </p>
          </div>

          <div className="grid grid-cols-3 gap-4 text-center">
            <Stat
              label={t("hero.delta_30d")}
              value={`${deltaPositive ? "+" : ""}${hero.delta_30d}`}
              accent={hero.delta_30d === 0 ? "neutral" : deltaPositive ? "positive" : "negative"}
              icon={
                hero.delta_30d === 0 ? null : deltaPositive ? (
                  <ArrowUp className="h-3.5 w-3.5" />
                ) : (
                  <ArrowDown className="h-3.5 w-3.5" />
                )
              }
            />
            <Stat label={t("hero.best")} value={hero.best_elo.toString()} />
            <Stat label={t("hero.worst")} value={hero.worst_elo.toString()} />
          </div>
        </div>
      </section>

      {/* Liga Tennisa rating — slim refresh strip. Empty state nudges
          unlinked players toward /onboarding/import-lt without dominating
          the page. */}
      <ExternalRatingStrip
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

      {/* Two timelines side by side: our internal Elo (left) + LT Elo (right).
          On mobile they stack. The right column collapses gracefully when the
          player has not connected an external rating. */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="surface-card">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="section-title inline-flex items-center gap-1.5">
              {t("history.title")}
              <HelpTooltip term="lt_matches_in_rating" />
            </h2>
            <span className="text-xs text-ink-500">
              {t("history.last_n", { n: history.length })}
            </span>
          </div>
          <EloChart
            history={history}
            locale={locale as "ru" | "en"}
            copy={{
              empty: t("history.empty"),
              elo_axis: t("history.axis"),
              delta: t("history.delta_label"),
              reason_match: t("history.reasons.match"),
              reason_onboarding: t("history.reasons.onboarding"),
              reason_manual: t("history.reasons.manual_adjustment"),
              reason_decay: t("history.reasons.seasonal_decay"),
              reason_import: t("history.reasons.external_import"),
              source_lt: t("history.source_lt"),
            }}
            pointInfo={pointInfo}
            pointCopy={pointCopy}
          />
        </section>

        <section className="surface-card">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="section-title">{t("ext_history.title")}</h2>
              <p className="mt-0.5 text-xs text-ink-500">{t("ext_history.subtitle")}</p>
            </div>
            {externalTimeline && externalTimeline.refreshed_count > 0 && (
              <span className="text-xs text-ink-500">
                {t("ext_history.refreshes", { n: externalTimeline.refreshed_count })}
              </span>
            )}
          </div>
          <ExternalEloChart
            singles={externalTimeline?.singles ?? []}
            doubles={externalTimeline?.doubles ?? []}
            locale={locale as "ru" | "en"}
            copy={{
              empty: t("ext_history.empty"),
              not_enough_points: t("ext_history.not_enough_points"),
              elo_axis: t("ext_history.axis"),
              delta: t("history.delta_label"),
              singles_label: t("ext_history.singles"),
              doubles_label: t("ext_history.doubles"),
              calibrating_label: t("ext_history.calibrating"),
              reason_initial: t("ext_history.reasons.initial_import"),
              reason_refresh: t("ext_history.reasons.manual_refresh"),
              reason_admin: t("ext_history.reasons.admin_set"),
            }}
          />
          {externalTimeline && externalTimeline.singles.length >= 2 && (
            <div className="mt-4 grid grid-cols-3 gap-3 border-t border-ink-100 pt-3 text-center">
              <Stat
                label={t("ext_history.delta_30d")}
                value={`${extDeltaPositive ? "+" : ""}${extDelta30d}`}
                accent={extDelta30d === 0 ? "neutral" : extDeltaPositive ? "positive" : "negative"}
                icon={
                  extDelta30d === 0 ? null : extDeltaPositive ? (
                    <ArrowUp className="h-3.5 w-3.5" />
                  ) : (
                    <ArrowDown className="h-3.5 w-3.5" />
                  )
                }
              />
              <Stat label={t("ext_history.best")} value={externalTimeline.best_elo.toString()} />
              <Stat label={t("ext_history.worst")} value={externalTimeline.worst_elo.toString()} />
            </div>
          )}
        </section>
      </div>

      {/* My recent matches with Elo deltas */}
      <section className="surface-card">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="section-title">{t("matches.title")}</h2>
          <p className="text-xs text-ink-500">{t("matches.subtitle", { n: matchList.length })}</p>
        </div>

        {matchList.length === 0 ? (
          <EmptyState
            title={t("matches.empty_title")}
            description={t("matches.empty_description")}
          />
        ) : (
          <ul className="space-y-2">
            {matchList.map((row) =>
              row.kind === "lt" ? (
                <LtMatchListRow
                  key={`lt-${row.m.id}`}
                  m={row.m}
                  copy={{
                    won: t("matches.won"),
                    lost: t("matches.lost"),
                    no_change: t("matches.no_change"),
                    new_elo_label: t("matches.new_elo_label"),
                    at_match: t("point.at_match"),
                    with_partner: t.raw("matches.with_partner") as string,
                    lt_badge: t("matches.lt_badge"),
                  }}
                  dateFmt={dateFmt}
                />
              ) : (
                <MatchListRow
                  key={row.m.id}
                  m={row.m}
                  copy={{
                    won: t("matches.won"),
                    lost: t("matches.lost"),
                    cancelled: t("matches.cancelled"),
                    no_change: t("matches.no_change"),
                    new_elo_label: t("matches.new_elo_label"),
                    at_match: t("point.at_match"),
                    tournament_generic: t("matches.tournament_generic"),
                    with_partner: t.raw("matches.with_partner") as string,
                  }}
                  dateFmt={dateFmt}
                />
              ),
            )}
          </ul>
        )}
      </section>
    </div>
  );
}

// =============================================================================
// Internal components
// =============================================================================

function Stat({
  label,
  value,
  accent = "neutral",
  icon = null,
}: {
  label: string;
  value: string;
  accent?: "positive" | "negative" | "neutral";
  icon?: React.ReactNode;
}) {
  const color =
    accent === "positive"
      ? "text-grass-700"
      : accent === "negative"
        ? "text-clay-700"
        : "text-ink-800";
  return (
    <div className="rounded-lg bg-white px-3 py-2 ring-1 ring-grass-100">
      <p className="text-[10px] font-medium uppercase tracking-wide text-ink-500">{label}</p>
      <p
        className={`mt-0.5 inline-flex items-center gap-1 font-mono text-xl font-bold tabular-nums ${color}`}
      >
        {icon}
        {value}
      </p>
    </div>
  );
}

function MatchListRow({
  m,
  copy,
  dateFmt,
}: {
  m: RatingMatchRow;
  copy: {
    won: string;
    lost: string;
    cancelled: string;
    no_change: string;
    new_elo_label: string;
    at_match: string;
    tournament_generic: string;
    /** "с {partner}" line for doubles rows. */
    with_partner: string;
  };
  dateFmt: Intl.DateTimeFormat;
}) {
  const won = m.i_am_winner === true;
  const lost = m.i_am_winner === false;
  const isCancelled = m.outcome === "cancelled";

  // Per-set scores from the viewer's perspective (you – them).
  const setStrings = (m.sets ?? []).map((s) => {
    const my = m.is_p1 ? s.p1_games : s.p2_games;
    const their = m.is_p1 ? s.p2_games : s.p1_games;
    const myTb = m.is_p1 ? s.tiebreak_p1 : s.tiebreak_p2;
    const theirTb = m.is_p1 ? s.tiebreak_p2 : s.tiebreak_p1;
    const wonSet = my > their;
    return { my, their, myTb, theirTb, wonSet };
  });

  return (
    <li className="surface-row lift-on-hover relative overflow-hidden">
      <div className="flex flex-wrap items-center gap-3">
        {/* Avatar — links to the opponent's public profile (tombstoned
            opponents without a display name stay plain). */}
        {m.opponent.display_name ? (
          <Link
            /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
            href={`/players/${m.opponent.id}` as any}
            className="shrink-0"
          >
            <Avatar url={m.opponent.avatar_url} name={m.opponent.display_name} />
          </Link>
        ) : (
          <Avatar url={m.opponent.avatar_url} name="?" />
        )}

        {/* Opponent + meta */}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-display text-base font-semibold text-ink-900">
              {m.opponent.display_name ? (
                <Link
                  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
                  href={`/players/${m.opponent.id}` as any}
                  className="transition-colors hover:text-grass-800"
                >
                  {m.opponent.display_name}
                </Link>
              ) : (
                "—"
              )}
              {m.is_doubles && m.opponent_partner_name && (
                <span className="text-ink-600"> / {m.opponent_partner_name}</span>
              )}
            </p>
            {m.opponent_elo_before != null ? (
              <span title={copy.at_match} className="font-mono text-xs tabular-nums text-ink-500">
                {m.opponent_elo_before}
              </span>
            ) : null}

            {isCancelled ? (
              <span className="rounded-full bg-ink-100 px-2 py-0.5 text-[11px] font-medium text-ink-700">
                {copy.cancelled}
              </span>
            ) : won ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-grass-100 px-2 py-0.5 text-[11px] font-semibold text-grass-800">
                <Trophy className="h-3 w-3" />
                {copy.won}
              </span>
            ) : lost ? (
              <span className="rounded-full bg-clay-50 px-2 py-0.5 text-[11px] font-semibold text-clay-700">
                {copy.lost}
              </span>
            ) : null}

            {m.tournament_id && (
              <span className="inline-flex items-center gap-1 rounded-full bg-ball-50 px-2 py-0.5 text-[11px] font-medium text-ball-800 ring-1 ring-ball-200">
                <Trophy className="h-3 w-3" />
                {m.tournament_name ?? copy.tournament_generic}
              </span>
            )}
          </div>

          {m.is_doubles && m.my_partner_name && (
            <p className="mt-0.5 text-xs text-ink-600">
              {copy.with_partner.replace("{partner}", m.my_partner_name)}
            </p>
          )}
          <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-ink-500">
            <Clock className="h-3 w-3" />
            {dateFmt.format(new Date(m.played_at))}
          </p>

          {setStrings.length > 0 && (
            <p className="mt-1 inline-flex flex-wrap items-center gap-1.5 font-mono text-sm tabular-nums text-ink-800">
              {setStrings.map((s, i) => (
                <span
                  key={i}
                  className={
                    s.wonSet
                      ? won
                        ? "font-semibold text-grass-700"
                        : "font-semibold text-ink-800"
                      : "text-ink-500"
                  }
                >
                  {s.my}–{s.their}
                  {s.myTb != null && s.theirTb != null ? `(${s.myTb}\u2013${s.theirTb})` : ""}
                </span>
              ))}
            </p>
          )}
        </div>

        {/* Elo change block */}
        <EloChange
          delta={m.delta}
          newElo={m.new_elo}
          noChangeLabel={copy.no_change}
          newEloLabel={copy.new_elo_label}
          atMatch={copy.at_match}
        />
      </div>
    </li>
  );
}

/** A rated Liga Tennisa match — same layout as our rows, tagged with its source. */
function LtMatchListRow({
  m,
  copy,
  dateFmt,
}: {
  m: RatingLtMatchRow;
  copy: {
    won: string;
    lost: string;
    no_change: string;
    new_elo_label: string;
    at_match: string;
    with_partner: string;
    lt_badge: string;
  };
  dateFmt: Intl.DateTimeFormat;
}) {
  const setStrings = m.sets.map((s) => {
    const my = m.is_p1 ? s.p1_games : s.p2_games;
    const their = m.is_p1 ? s.p2_games : s.p1_games;
    return { my, their, wonSet: my > their };
  });
  const opponentName = (
    <>
      {m.opponent.name}
      {m.is_doubles && m.opponent_partner_name && (
        <span className="text-ink-600"> / {m.opponent_partner_name}</span>
      )}
    </>
  );

  return (
    <li className="surface-row lift-on-hover relative overflow-hidden">
      <div className="flex flex-wrap items-center gap-3">
        <Avatar url={null} name={m.opponent.name} />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-display text-base font-semibold text-ink-900">
              {m.opponent.profile_id ? (
                <Link
                  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
                  href={`/players/${m.opponent.profile_id}` as any}
                  className="transition-colors hover:text-grass-800"
                >
                  {opponentName}
                </Link>
              ) : (
                <Link
                  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
                  href={`/players/lt/${m.opponent.external_id}` as any}
                  rel="nofollow"
                  className="transition-colors hover:text-grass-800"
                >
                  {opponentName}
                </Link>
              )}
            </p>

            {m.i_am_winner ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-grass-100 px-2 py-0.5 text-[11px] font-semibold text-grass-800">
                <Trophy className="h-3 w-3" />
                {copy.won}
              </span>
            ) : (
              <span className="rounded-full bg-clay-50 px-2 py-0.5 text-[11px] font-semibold text-clay-700">
                {copy.lost}
              </span>
            )}

            <Link
              /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
              href={`/tournaments/lt/${m.tournament.external_id}` as any}
              className="inline-flex items-center gap-1 rounded-full bg-ball-50 px-2 py-0.5 text-[11px] font-medium text-ball-800 ring-1 ring-ball-200 transition hover:bg-ball-100"
            >
              <Trophy className="h-3 w-3" />
              {copy.lt_badge} · {m.tournament.name}
            </Link>
          </div>

          {m.is_doubles && m.my_partner_name && (
            <p className="mt-0.5 text-xs text-ink-600">
              {copy.with_partner.replace("{partner}", m.my_partner_name)}
            </p>
          )}
          <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-ink-500">
            <Clock className="h-3 w-3" />
            {dateFmt.format(new Date(m.played_at))}
          </p>

          {setStrings.length > 0 && (
            <p className="mt-1 inline-flex flex-wrap items-center gap-1.5 font-mono text-sm tabular-nums text-ink-800">
              {setStrings.map((s, i) => (
                <span
                  key={i}
                  className={
                    s.wonSet
                      ? m.i_am_winner
                        ? "font-semibold text-grass-700"
                        : "font-semibold text-ink-800"
                      : "text-ink-500"
                  }
                >
                  {s.my}–{s.their}
                </span>
              ))}
            </p>
          )}
        </div>

        <EloChange
          delta={m.delta}
          newElo={m.new_elo}
          noChangeLabel={copy.no_change}
          newEloLabel={copy.new_elo_label}
          atMatch={copy.at_match}
        />
      </div>
    </li>
  );
}

function EloChange({
  delta,
  newElo,
  noChangeLabel,
  newEloLabel,
  atMatch,
}: {
  delta: number | null;
  newElo: number | null;
  noChangeLabel: string;
  newEloLabel: string;
  atMatch: string;
}) {
  if (delta == null || newElo == null) {
    return (
      <div className="flex shrink-0 flex-col items-end">
        <span className="inline-flex items-center gap-1 rounded-full bg-ink-50 px-2 py-1 font-mono text-xs text-ink-500">
          <Minus className="h-3 w-3" />
          {noChangeLabel}
        </span>
      </div>
    );
  }

  const positive = delta > 0;
  const zero = delta === 0;
  const cls = zero
    ? "bg-ink-50 text-ink-700 ring-ink-200"
    : positive
      ? "bg-grass-50 text-grass-800 ring-grass-200"
      : "bg-clay-50 text-clay-800 ring-clay-200";

  return (
    <div className="flex shrink-0 flex-col items-end gap-0.5">
      <span
        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-mono text-sm font-bold tabular-nums ring-1 ${cls}`}
      >
        {zero ? (
          <Minus className="h-3.5 w-3.5" />
        ) : positive ? (
          <ArrowUp className="h-3.5 w-3.5" />
        ) : (
          <ArrowDown className="h-3.5 w-3.5" />
        )}
        {positive ? `+${delta}` : delta}
      </span>
      <span title={atMatch} className="font-mono text-[11px] tabular-nums text-ink-500">
        {newEloLabel} {newElo - delta} → {newElo}
      </span>
    </div>
  );
}

function Avatar({ url, name }: { url: string | null; name: string }) {
  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt=""
        className="h-10 w-10 shrink-0 rounded-full object-cover ring-1 ring-ink-100"
      />
    );
  }
  return (
    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-grass-100 font-display text-sm font-bold text-grass-700 ring-1 ring-grass-200">
      {name.trim().slice(0, 1).toUpperCase()}
    </span>
  );
}
