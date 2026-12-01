import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { MContent, MSubHeader } from "@/components/mobile/m-ui";
import { MTabBar } from "@/components/mobile/m-tab-bar";
import { ExternalTournamentDetailView } from "@/components/domain/external-tournament-detail";
import { loadExternalTournamentDetail } from "@/lib/external-tournaments/queries";
import { buildExternalTournamentMetadata } from "@/lib/external-tournaments/metadata";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getMobilePlayLabels, getMobileTabLabels } from "@/app/[locale]/m/tab-labels";

type Props = { params: Promise<{ locale: string; externalId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, externalId } = await params;
  return buildExternalTournamentMetadata(locale, externalId);
}

export default async function MobileExternalTournamentPage({ params }: Props) {
  const { locale, externalId } = await params;
  setRequestLocale(locale);
  const detail = await loadExternalTournamentDetail(externalId);
  if (!detail) notFound();
  const t = await getTranslations("mobile");
  const tExt = await getTranslations("externalTournaments");

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <div className="flex min-h-dvh flex-col">
      <MSubHeader
        title={tExt("detail.breadcrumb")}
        backHref="/m/tournaments"
        backLabel={tExt("detail.back")}
      />
      <MContent className="flex-1 pt-4">
        <ExternalTournamentDetailView detail={detail} locale={locale} variant="mobile" />
      </MContent>
      <MTabBar labels={getMobileTabLabels(t)} playLabels={getMobilePlayLabels(t)} authed={!!user} />
    </div>
  );
}
