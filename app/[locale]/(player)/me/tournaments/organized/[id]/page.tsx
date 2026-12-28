import { setRequestLocale, getTranslations } from "next-intl/server";
import { redirect, notFound } from "next/navigation";
import { Link } from "@/i18n/routing";
import { ArrowLeft, CalendarDays, Clock, Coins, FileText, MapPin, Trophy, Eye } from "lucide-react";
import { HelpPanel } from "@/components/help/help-panel";
import { PageHeader } from "@/components/layout/page-header";
import { Chip } from "@/components/ui/surface";
import {
  loadTournamentDetail,
  loadTournamentAdmins,
  loadVenueOptions,
  loadAdministrableClubs,
} from "../actions";
import { buildTournamentDialogCopy } from "../dialog-copy";
import { AdminsSection, type AdminsCopy } from "./admins-section";
import { PrivacyControl, type PrivacyControlCopy } from "./privacy-control";
import { EditTournamentButton } from "./edit-tournament-button";
import { CloneTournamentLink } from "@/components/domain/CloneTournamentLink";
import { RegistrationLink, type RegistrationLinkCopy } from "./registration-link";
import { TournamentBrandingSection } from "./branding-section";
import { loadTournamentBranding } from "../branding-actions";
import {
  TournamentParticipantsManage,
  TournamentRunManage,
  TournamentStatusManage,
  isRegistrationOpen,
} from "./manage-sections";
import {
  TOURNAMENT_FORMATS,
  TOURNAMENT_STATUSES,
  SURFACES,
  type TournamentFormat,
  type TournamentStatus,
  type Surface as CourtSurface,
} from "@/lib/tournaments/schema";

type Props = { params: Promise<{ locale: string; id: string }> };

export default async function OrganizedTournamentDetailPage({ params }: Props) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("tournamentsOrganized");

  const [result, venueOptions, clubOptions, branding, adminsResult] = await Promise.all([
    loadTournamentDetail(id),
    loadVenueOptions(),
    loadAdministrableClubs(),
    loadTournamentBranding(id),
    loadTournamentAdmins(id),
  ]);
  if (!result.ok) {
    if (result.error === "not_authenticated") {
      redirect(`/${locale}/login?next=/me/tournaments/organized/${id}`);
    }
    if (result.error === "not_found") notFound();
    if (result.error === "not_owner") redirect(`/${locale}/me/tournaments/organized`);
    redirect(`/${locale}/login`);
  }

  const { tournament } = result;

  const formatLabels = Object.fromEntries(
    TOURNAMENT_FORMATS.map((f) => [f, t(`formats.${f}`)]),
  ) as Record<TournamentFormat, string>;
  const statusLabels = Object.fromEntries(
    TOURNAMENT_STATUSES.map((s) => [s, t(`statuses.${s}`)]),
  ) as Record<TournamentStatus, string>;
  const surfaceLabels = Object.fromEntries(SURFACES.map((s) => [s, t(`surfaces.${s}`)])) as Record<
    CourtSurface,
    string
  >;
  const locked = tournament.status === "in_progress" || tournament.status === "finished";

  const adminsCopy: AdminsCopy = {
    title: t("admins.title"),
    hint: t("admins.hint"),
    add_placeholder: t("admins.add_placeholder"),
    add_button: t("admins.add_button"),
    adding: t("admins.adding"),
    empty: t("admins.empty"),
    remove: t("admins.remove"),
    remove_confirm: t("admins.remove_confirm", { name: "{name}" }),
    no_options: t("admins.no_options"),
  };

  const dialogCopy = buildTournamentDialogCopy(t);
  const registrationOpen = isRegistrationOpen(result);
  const registrationLinkCopy: RegistrationLinkCopy = {
    title: t("registration_link.title"),
    description: t("registration_link.description"),
    copy: t("registration_link.copy"),
    copied: t("registration_link.copied"),
    open: t("registration_link.open"),
    hint_draft: t("registration_link.hint_draft"),
    hint_club: t("registration_link.hint_club"),
    hint_ready: t("registration_link.hint_ready"),
    hint_closed: t("registration_link.hint_closed"),
  };

  const statusTone = (
    tournament.status === "draft"
      ? "ink"
      : tournament.status === "registration"
        ? "ball"
        : tournament.status === "in_progress"
          ? "grass"
          : tournament.status === "finished"
            ? "grass"
            : "clay"
  ) as "ink" | "ball" | "grass" | "clay";

  return (
    <div className="page-shell space-y-6">
      <Link
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        href={"/me/tournaments/organized" as any}
        className="inline-flex items-center gap-1 text-sm font-medium text-ink-500 transition hover:text-grass-800"
      >
        <ArrowLeft className="h-4 w-4" /> {t("detail.back")}
      </Link>

      <PageHeader
        title={tournament.name}
        help={
          <HelpPanel
            pageId="me-tournaments-organized-detail"
            variant="inline"
            why={t("detail.help.why")}
            what={[t("detail.help.what.1"), t("detail.help.what.2"), t("detail.help.what.3")]}
            result={[t("detail.help.result.1"), t("detail.help.result.2")]}
          />
        }
        actions={
          <>
            <EditTournamentButton
              tournament={tournament}
              venueOptions={venueOptions}
              clubOptions={clubOptions}
              dialogCopy={dialogCopy}
              label={t("detail.edit")}
              lockedHint={locked ? t("detail.edit_locked_hint") : null}
            />
            <CloneTournamentLink
              variant="pill"
              locale={locale}
              tournamentId={tournament.id}
              authenticated
              label={t("clone.cta")}
            />
            <Chip tone={statusTone}>{statusLabels[tournament.status]}</Chip>
            {!tournament.is_owner && <Chip tone="ball">{t("detail.co_organizer_badge")}</Chip>}
          </>
        }
      />

      <div className="surface-card">
        <p className="inline-flex items-center gap-1 text-sm text-ink-600">
          <Trophy className="h-3.5 w-3.5" />
          {formatLabels[tournament.format]}
          {` · ${t(`disciplines.${tournament.discipline}`)}`}
          {tournament.surface && ` · ${surfaceLabels[tournament.surface]}`}
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-600">
          <span className="inline-flex items-center gap-1">
            <CalendarDays className="h-3 w-3" />
            {tournament.starts_on}
            {tournament.ends_on && tournament.ends_on !== tournament.starts_on
              ? ` → ${tournament.ends_on}`
              : ""}
          </span>
          {tournament.start_time && (
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Clock className="h-3 w-3" />
              {tournament.start_time.slice(0, 5)}
            </span>
          )}
          <span className="inline-flex items-center gap-1 tabular-nums">
            <Coins className="h-3 w-3" />
            {tournament.entry_fee_byn == null || tournament.entry_fee_byn === 0
              ? t("detail.entry_fee_free")
              : t("detail.entry_fee_byn", { n: tournament.entry_fee_byn })}
          </span>
          <span className="inline-flex items-center gap-1">
            <Eye className="h-3 w-3" />
            {t(`privacy.${tournament.privacy}`)}
          </span>
        </div>

        {tournament.venues.length > 0 && (
          <ul className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-600">
            {tournament.venues.map((v) => (
              <li
                key={v.id}
                className="inline-flex items-center gap-1 rounded-full bg-grass-50/60 px-2 py-0.5 text-grass-800"
              >
                <MapPin className="h-3 w-3" />
                {v.name}
                {v.city && <span className="text-ink-500">· {v.city}</span>}
              </li>
            ))}
          </ul>
        )}

        {tournament.description && (
          <p className="mt-3 text-sm text-ink-700">{tournament.description}</p>
        )}

        {(tournament.regulations_text || tournament.regulations_file_url) && (
          <div className="mt-4 rounded-xl border border-ink-100 bg-grass-50/30 p-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-grass-800">
              {t("detail.regulations_title")}
            </p>
            {tournament.regulations_text && (
              <p className="mt-2 whitespace-pre-line text-sm text-ink-700">
                {tournament.regulations_text}
              </p>
            )}
            {tournament.regulations_file_url && (
              <a
                href={tournament.regulations_file_url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-flex items-center gap-1.5 text-sm font-semibold text-grass-700 hover:text-grass-800"
              >
                <FileText className="h-4 w-4" />
                {t("detail.regulations_download")}
              </a>
            )}
          </div>
        )}
      </div>

      <TournamentStatusManage detail={result} />

      <RegistrationLink
        path={`/${locale}/tournaments/${tournament.id}`}
        status={tournament.status}
        registrationOpen={registrationOpen}
        privacy={tournament.privacy}
        copy={registrationLinkCopy}
      />

      <TournamentBrandingSection
        tournamentId={tournament.id}
        publicHref={`/${locale}/tournaments/${tournament.id}`}
        initial={branding}
      />

      <PrivacyControl
        tournamentId={tournament.id}
        initialPrivacy={tournament.privacy}
        publicHref={`/${locale}/tournaments/${tournament.id}`}
        copy={
          {
            status_label: t("privacy_control.status_label"),
            club_label: t("privacy.club"),
            public_label: t("privacy.public"),
            club_hint: t("privacy_control.club_hint"),
            public_hint: t("privacy_control.public_hint"),
            publish_button: t("privacy_control.publish_button"),
            unpublish_button: t("privacy_control.unpublish_button"),
            publishing: t("privacy_control.publishing"),
            hidden_results_title: t("privacy_control.hidden_results_title"),
            hidden_results_body: t("privacy_control.hidden_results_body"),
            visible_results_title: t("privacy_control.visible_results_title"),
            visible_results_body: t("privacy_control.visible_results_body"),
            view_public: t("privacy_control.view_public"),
            error_prefix: t("bracket.error"),
          } satisfies PrivacyControlCopy
        }
      />

      {tournament.is_owner && adminsResult.ok && (
        <AdminsSection
          tournamentId={tournament.id}
          admins={adminsResult.admins}
          options={adminsResult.options}
          copy={adminsCopy}
        />
      )}

      <TournamentParticipantsManage detail={result} />

      <TournamentRunManage detail={result} />
    </div>
  );
}
