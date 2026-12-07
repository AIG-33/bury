import { getTranslations } from "next-intl/server";
import type { ChartPointCopy } from "@/components/rating/chart-point-matches";

/** Strings of the chart point tooltip (rating.point.*). */
export async function getChartPointCopy(): Promise<ChartPointCopy> {
  const t = await getTranslations("rating.point");
  return {
    won: t("won"),
    lost: t("lost"),
    vs: t("vs"),
    with_partner: t("with_partner"),
    friendly: t("friendly"),
    lt_club: t("lt_club"),
    walkover: t("walkover"),
    at_match: t("at_match"),
    period: t("period"),
    notes: {
      no_match: t("notes.no_match"),
      deleted: t("notes.deleted"),
      baseline: t("notes.baseline"),
      unattributed: t("notes.unattributed"),
      not_found: t("notes.not_found"),
    },
  };
}
