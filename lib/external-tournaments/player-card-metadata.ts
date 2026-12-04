import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { buildPageMetadata } from "@/lib/seo/metadata";
import { loadLtPlayerCard } from "@/lib/external-tournaments/player-card";

/** LT player cards are always noindex and stay out of the sitemap, like LT tournament pages. */
export async function buildLtPlayerMetadata(locale: string, externalId: string): Promise<Metadata> {
  const t = await getTranslations({ locale, namespace: "ltPlayer" });
  const card = await loadLtPlayerCard(externalId);
  const name = card?.player.display_name ?? t("badge");
  return buildPageMetadata({
    locale,
    path: `/players/lt/${externalId}`,
    title: t("meta_title", { name }),
    description: t("meta_description", { name }),
    index: false,
  });
}
