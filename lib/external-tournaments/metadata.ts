import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { buildPageMetadata } from "@/lib/seo/metadata";
import { loadExternalTournamentDetail } from "@/lib/external-tournaments/queries";

/**
 * Metadata for mirrored partner-league tournament pages. Always noindex:
 * the content belongs to Liga Tennisa and must not compete with it in search.
 */
export async function buildExternalTournamentMetadata(
  locale: string,
  externalId: string,
): Promise<Metadata> {
  const t = await getTranslations({ locale, namespace: "externalTournaments" });
  const detail = await loadExternalTournamentDetail(externalId);
  const name = detail?.tournament.name ?? t("badge");
  const dates = detail
    ? [detail.tournament.starts_on, detail.tournament.ends_on].filter(Boolean).join(" — ")
    : "";
  return buildPageMetadata({
    locale,
    path: `/tournaments/lt/${externalId}`,
    title: t("detail.meta_title", { name }),
    description: t("detail.meta_description", { name, dates }),
    index: false,
  });
}
