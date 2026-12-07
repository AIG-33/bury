import type { Metadata } from "next";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { MContent, MEmptyState, MSubHeader } from "@/components/mobile/m-ui";
import { MTabBar } from "@/components/mobile/m-tab-bar";
import { LtEloChartBlock } from "@/components/domain/lt-player-card";
import { MyRatingHistory } from "@/components/rating/my-rating-history";
import { loadLtCardForProfile } from "@/lib/external-tournaments/player-card";
import { ltHistoryMatches } from "@/lib/rating/history-matches";
import { withHistoryRatings } from "@/lib/rating/at-match-query";
import { ltLastMove } from "@/lib/rating/last-move";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getMobilePlayLabels, getMobileTabLabels } from "../../tab-labels";

// «Эло Лиги тенниса» — the viewer's league ladder from our archive
// (external_player_elo_history) and their played league matches with the
// league delta. Same layout as /m/rating/pt.

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ d?: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "mobile" });
  return { title: t("ratingHistory.lt_title"), robots: { index: false, follow: false } };
}

export default async function MobileLtRatingPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const { d } = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("mobile");
  const discipline = d === "doubles" ? "doubles" : "singles";
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const card = user ? await loadLtCardForProfile(user.id) : null;

  let body: React.ReactNode;
  if (!user) {
    body = (
      <MEmptyState
        title={t("common.login_required_title")}
        body={t("common.login_required_body")}
        cta={t("common.login")}
        href="/login"
      />
    );
  } else if (!card) {
    body = (
      <MEmptyState
        title={t("ratingHistory.lt_not_linked_title")}
        body={t("ratingHistory.lt_not_linked_body")}
        cta={t("ratingHistory.lt_not_linked_cta")}
        href="/onboarding/import-lt"
      />
    );
  } else {
    const series = card.series[discipline];
    const matches = await withHistoryRatings(
      ltHistoryMatches(card.matches, discipline),
      { ltId: card.player.external_id, ourId: user.id },
      "lt",
    );
    body = (
      <>
        <p className="mb-3 text-[12.5px] text-ink-500">{t("ratingHistory.lt_subtitle")}</p>
        <MyRatingHistory
          ladder="lt"
          locale={locale}
          discipline={discipline}
          elo={discipline === "singles" ? card.player.lt_elo : card.player.lt_doubles_elo}
          move={ltLastMove(
            discipline === "singles" ? card.player.lt_elo_diff : card.player.lt_doubles_elo_diff,
            card.player.lt_elo_checked_at,
            series.map((p) => ({ delta: p.delta, observed_at: p.at, source: p.source })),
          )}
          matches={matches}
          chart={<LtEloChartBlock card={card} locale={locale} />}
        />
      </>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <MSubHeader title={t("ratingHistory.lt_title")} backHref="/m" backLabel={t("common.back")} />
      <MContent className="flex-1 pt-4">{body}</MContent>
      <MTabBar labels={getMobileTabLabels(t)} playLabels={getMobilePlayLabels(t)} authed={!!user} />
    </div>
  );
}
