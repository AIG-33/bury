import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Breadcrumbs } from "@/components/seo/breadcrumbs";
import { ExternalTournamentDetailView } from "@/components/domain/external-tournament-detail";
import { loadExternalTournamentDetail } from "@/lib/external-tournaments/queries";
import { buildExternalTournamentMetadata } from "@/lib/external-tournaments/metadata";

type Props = { params: Promise<{ locale: string; externalId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, externalId } = await params;
  return buildExternalTournamentMetadata(locale, externalId);
}

export default async function ExternalTournamentPage({ params }: Props) {
  const { locale, externalId } = await params;
  setRequestLocale(locale);
  const detail = await loadExternalTournamentDetail(externalId);
  if (!detail) notFound();
  const tNav = await getTranslations("nav");
  const tCrumb = await getTranslations("breadcrumbs");

  return (
    <div className="page-shell space-y-6">
      <Breadcrumbs
        locale={locale}
        items={[
          { name: tCrumb("home"), path: "" },
          { name: tNav("tournaments"), path: "/tournaments" },
          { name: detail.tournament.name, path: `/tournaments/lt/${externalId}` },
        ]}
      />
      <ExternalTournamentDetailView detail={detail} locale={locale} variant="web" />
    </div>
  );
}
