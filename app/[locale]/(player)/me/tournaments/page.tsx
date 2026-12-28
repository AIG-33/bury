import { setRequestLocale, getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { HelpPanel } from "@/components/help/help-panel";
import { PageHeader } from "@/components/layout/page-header";
import { loadOpenTournaments, loadMyTournaments } from "./actions";
import { loadOrganizedTournaments } from "./organized/actions";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { myLtRecordLabel } from "@/lib/external-tournaments/my-tournaments";
import { loadPlayerLtTournaments } from "@/lib/external-tournaments/my-tournaments-query";
import {
  PlayerTournamentsClient,
  type MyLtTournamentEntry,
  type PlayerTournamentsCopy,
} from "./tournaments-client";
import {
  TOURNAMENT_FORMATS,
  TOURNAMENT_STATUSES,
  SURFACES,
  type TournamentFormat,
  type TournamentStatus,
  type Surface,
} from "@/lib/tournaments/schema";

type Props = { params: Promise<{ locale: string }> };

export default async function PlayerTournamentsPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("tournamentsPlayer");

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const [openRes, mineRes, organizedRes, ltTournaments, tLt] = await Promise.all([
    loadOpenTournaments(),
    loadMyTournaments(),
    loadOrganizedTournaments(),
    user ? loadPlayerLtTournaments(user.id) : Promise.resolve([]),
    getTranslations("ltPlayer"),
  ]);
  if (!openRes.ok) {
    if (openRes.error === "not_authenticated") {
      redirect(`/${locale}/login?next=/me/tournaments`);
    }
    redirect(`/${locale}/login`);
  }
  if (!mineRes.ok) {
    redirect(`/${locale}/login`);
  }

  const formatLabels = Object.fromEntries(
    TOURNAMENT_FORMATS.map((f) => [f, t(`formats.${f}`)]),
  ) as Record<TournamentFormat, string>;
  const statusLabels = Object.fromEntries(
    TOURNAMENT_STATUSES.map((s) => [s, t(`statuses.${s}`)]),
  ) as Record<TournamentStatus, string>;
  const surfaceLabels = Object.fromEntries(SURFACES.map((s) => [s, t(`surfaces.${s}`)])) as Record<
    Surface,
    string
  >;

  const dateFmt = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Europe/Minsk",
  });
  const day = (iso: string) => dateFmt.format(new Date(`${iso}T12:00:00Z`));
  const ltMine: MyLtTournamentEntry[] = ltTournaments.map((lt) => ({
    t: lt,
    labels: {
      club: tLt("club_label"),
      status: statusLabels[lt.status],
      date:
        lt.endsOn && lt.endsOn !== lt.startsOn
          ? `${day(lt.startsOn)} – ${day(lt.endsOn)}`
          : day(lt.startsOn),
      record: myLtRecordLabel(lt, (key, values) => tLt(key, values)),
    },
  }));

  const copy: PlayerTournamentsCopy = {
    tab_open: t("tab_open"),
    tab_mine: t("tab_mine"),
    tab_organized: t("tab_organized"),
    create_cta: t("create_cta"),
    open_empty_title: t("open_empty_title"),
    open_empty_description: t("open_empty_description"),
    mine_empty_title: t("mine_empty_title"),
    mine_empty_description: t("mine_empty_description"),
    organized_empty_title: t("organized_empty_title"),
    organized_empty_description: t("organized_empty_description"),
    apply: t("apply"),
    applying: t("applying"),
    application_pending: t("application_pending"),
    application_approved: t("application_approved"),
    application_rejected: t("application_rejected"),
    cancel_application: t("cancel_application"),
    withdraw: t("withdraw"),
    withdrawing: t("withdrawing"),
    withdraw_confirm: t("withdraw_confirm"),
    cancel_application_confirm: t("cancel_application_confirm"),
    next_match: t("next_match"),
    no_next_match: t("no_next_match"),
    vs: t("vs"),
    by_organizer: t("by_organizer"),
    pending_badge: t.raw("pending_badge") as string,
    open_organizer: t("open_organizer"),
    format_labels: formatLabels,
    status_labels: statusLabels,
    surface_labels: surfaceLabels,
    error: t("error"),
  };

  return (
    <div className="page-shell space-y-6">
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        help={
          <HelpPanel
            pageId="me-tournaments"
            variant="inline"
            why={t("help.why")}
            what={[t("help.what.1"), t("help.what.2"), t("help.what.3"), t("help.what.4")]}
            result={[t("help.result.1"), t("help.result.2")]}
          />
        }
      />

      <PlayerTournamentsClient
        locale={locale}
        open={openRes.tournaments}
        mine={mineRes.tournaments}
        ltMine={ltMine}
        organized={organizedRes.ok ? organizedRes.tournaments : []}
        copy={copy}
      />
    </div>
  );
}
