import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { MContent, MSubHeader } from "@/components/mobile/m-ui";
import { MTabBar } from "@/components/mobile/m-tab-bar";
import { LtPlayerCardView } from "@/components/domain/lt-player-card";
import { loadLtPlayerCard } from "@/lib/external-tournaments/player-card";
import { buildLtPlayerMetadata } from "@/lib/external-tournaments/player-card-metadata";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getMobilePlayLabels, getMobileTabLabels } from "@/app/[locale]/m/tab-labels";

type Props = { params: Promise<{ locale: string; externalId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, externalId } = await params;
  return buildLtPlayerMetadata(locale, externalId);
}

// 404 and the redirect of linked players happen in proxy.ts (this route streams).
export default async function MobileLtPlayerPage({ params }: Props) {
  const { locale, externalId } = await params;
  setRequestLocale(locale);
  const card = await loadLtPlayerCard(externalId);
  if (!card) notFound();
  const t = await getTranslations("mobile");
  const tLt = await getTranslations("ltPlayer");

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <div className="flex min-h-dvh flex-col">
      <MSubHeader title={tLt("breadcrumb")} backHref="/m/matches" backLabel={tLt("back")} />
      <MContent className="flex-1 pt-4">
        <LtPlayerCardView card={card} locale={locale} variant="mobile" />
      </MContent>
      <MTabBar labels={getMobileTabLabels(t)} playLabels={getMobilePlayLabels(t)} authed={!!user} />
    </div>
  );
}
