import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Breadcrumbs } from "@/components/seo/breadcrumbs";
import { LtPlayerCardView } from "@/components/domain/lt-player-card";
import { loadLtPlayerCard } from "@/lib/external-tournaments/player-card";
import { buildLtPlayerMetadata } from "@/lib/external-tournaments/player-card-metadata";

type Props = { params: Promise<{ locale: string; externalId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, externalId } = await params;
  return buildLtPlayerMetadata(locale, externalId);
}

export default async function LtPlayerPage({ params }: Props) {
  const { locale, externalId } = await params;
  setRequestLocale(locale);
  const card = await loadLtPlayerCard(externalId);
  if (!card) notFound();
  if (card.ourPlayerId) redirect(`/${locale}/players/${card.ourPlayerId}`);
  const tNav = await getTranslations("nav");
  const tCrumb = await getTranslations("breadcrumbs");
  const t = await getTranslations("ltPlayer");

  return (
    <div className="page-shell space-y-6">
      <Breadcrumbs
        locale={locale}
        items={[
          { name: tCrumb("home"), path: "" },
          { name: tNav("matches"), path: "/matches" },
          { name: t("breadcrumb"), path: `/players/lt/${externalId}` },
        ]}
      />
      <LtPlayerCardView card={card} locale={locale} variant="web" />
    </div>
  );
}
