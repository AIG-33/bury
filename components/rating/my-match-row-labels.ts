import { getTranslations } from "next-intl/server";
import type { MyMatchRowLabels } from "@/components/rating/my-match-row";

export async function getMyMatchRowLabels(): Promise<MyMatchRowLabels> {
  const t = await getTranslations("mobile");
  const tf = await getTranslations("matchFeed");
  return {
    win: t("common.result_w"),
    loss: t("common.result_l"),
    friendly: t("feed.friendly_match"),
    doubles: t("matches.doubles_badge"),
    ltClub: t("ratingHistory.source_lt"),
    walkover: t("ratingHistory.walkover"),
    retired: t("ratingHistory.retired"),
    noScore: t("matches.no_score"),
    deltas: {
      pt: {
        aria: (delta) => tf("card.pt_elo_delta_aria", { delta }),
        hint: tf("card.elo_delta_hint"),
      },
      lt: {
        aria: (delta) => tf("card.lt_elo_delta_aria", { delta }),
        hint: tf("card.lt_elo_delta_hint"),
      },
      ptShort: tf("card.pt_short"),
    },
  };
}
