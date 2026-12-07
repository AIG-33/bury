import type { Metadata } from "next";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { MContent, MEmptyState, MSubHeader } from "@/components/mobile/m-ui";
import { MTabBar } from "@/components/mobile/m-tab-bar";
import { MyRatingHistory } from "@/components/rating/my-rating-history";
import { EloChart } from "@/app/[locale]/(player)/me/rating/elo-chart";
import { loadMyRatingTab } from "@/lib/rating/history";
import { getChartPointCopy } from "@/components/rating/chart-point-copy";
import { loadPtChartPointInfo } from "@/lib/rating/chart-points-query";
import { withHistoryRatings } from "@/lib/rating/at-match-query";
import { ptHistoryMatches } from "@/lib/rating/history-matches";
import { lastEloMove } from "@/lib/rating/last-move";
import { getMobilePlayLabels, getMobileTabLabels } from "../../tab-labels";

// «Эло PlayTennis» — the viewer's PlayTennis ladder: chart of rating_history
// and every match counted in it (ours + Liga Tennisa), with the PT change.

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ d?: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "mobile" });
  return { title: t("ratingHistory.pt_title"), robots: { index: false, follow: false } };
}

export default async function MobilePtRatingPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const { d } = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("mobile");
  const tr = await getTranslations("rating");
  const discipline = d === "doubles" ? "doubles" : "singles";
  const data = await loadMyRatingTab(discipline, { historyLimit: 200, matchesLimit: 100 });
  const [pointInfo, pointCopy, matches] = data
    ? await Promise.all([
        loadPtChartPointInfo(data.playerId, data.history),
        getChartPointCopy(),
        withHistoryRatings(
          ptHistoryMatches(data.recentMatches, data.ltMatches),
          { ourId: data.playerId },
          "pt",
        ),
      ])
    : [undefined, undefined, []];

  return (
    <div className="flex min-h-dvh flex-col">
      <MSubHeader title={t("ratingHistory.pt_title")} backHref="/m" backLabel={t("common.back")} />
      <MContent className="flex-1 pt-4">
        {!data ? (
          <MEmptyState
            title={t("common.login_required_title")}
            body={t("common.login_required_body")}
            cta={t("common.login")}
            href="/login"
          />
        ) : (
          <>
            <p className="mb-3 text-[12.5px] text-ink-500">{t("ratingHistory.pt_subtitle")}</p>
            <MyRatingHistory
              ladder="pt"
              locale={locale}
              discipline={discipline}
              elo={data.hero.current_elo}
              move={lastEloMove(
                data.history.map((h) => ({
                  delta: h.delta,
                  at: h.created_at,
                  fromMatch: h.reason === "match",
                })),
              )}
              matches={matches}
              chart={
                <EloChart
                  history={data.history}
                  locale={locale === "en" ? "en" : "ru"}
                  copy={{
                    empty: tr("history.empty"),
                    elo_axis: tr("history.axis"),
                    delta: tr("history.delta_label"),
                    reason_match: tr("history.reasons.match"),
                    reason_onboarding: tr("history.reasons.onboarding"),
                    reason_manual: tr("history.reasons.manual_adjustment"),
                    reason_decay: tr("history.reasons.seasonal_decay"),
                    reason_import: tr("history.reasons.external_import"),
                    source_lt: tr("history.source_lt"),
                  }}
                  pointInfo={pointInfo}
                  pointCopy={pointCopy}
                />
              }
            />
          </>
        )}
      </MContent>
      <MTabBar labels={getMobileTabLabels(t)} playLabels={getMobilePlayLabels(t)} authed={!!data} />
    </div>
  );
}
