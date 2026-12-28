import { formatDateRange } from "@/lib/dates/format";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { headers } from "next/headers";
import { redirect, notFound } from "next/navigation";
import { Link } from "@/i18n/routing";
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Clock,
  Coins,
  FileText,
  MapPin,
  Trophy,
  Eye,
} from "lucide-react";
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
import { PrivacyControl } from "./privacy-control";
import { EditTournamentButton } from "./edit-tournament-button";
import { CloneTournamentLink } from "@/components/domain/CloneTournamentLink";
import { TournamentBrandingSection } from "./branding-section";
import { loadTournamentBranding } from "../branding-actions";
import { tournamentRunPath } from "@/lib/tournaments/run-path";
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
  const tm = await getTranslations("tournamentManage");
  const mobile = (await headers()).get("user-agent")?.includes("PlayTennisApp") ?? false;
  const pendingCount = tournament.status === "registration" ? tournament.pending_count : 0;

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

      {/* Old links and notifications still open this page: say where the rest went. */}
      <section className="flex flex-wrap items-center gap-3 rounded-xl2 border border-grass-200 bg-grass-50/60 p-4 shadow-card">
        <div className="min-w-0 flex-1 basis-56">
          <p className="font-display text-sm font-bold text-ink-900">{tm("panel.title")}</p>
          <p className="mt-0.5 text-xs text-ink-600">{tm("panel.body")}</p>
        </div>
        <Link
          href={tournamentRunPath(tournament.id, { mobile }) as never}
          className={
            pendingCount > 0
              ? "inline-flex h-10 items-center gap-1.5 rounded-[13px] border border-ink-200 bg-white px-4 text-sm font-semibold text-ink-700 transition hover:bg-ink-50"
              : "inline-flex h-10 items-center gap-1.5 rounded-[13px] bg-pt-primary px-4 text-sm font-semibold text-white transition hover:-translate-y-0.5"
          }
        >
          {tm("panel.open")} <ArrowRight className="h-4 w-4" />
        </Link>
        {pendingCount > 0 && (
          <Link
            href={tournamentRunPath(tournament.id, { mobile, step: "applications" }) as never}
            className="inline-flex h-10 items-center gap-1.5 rounded-[13px] bg-pt-primary px-4 text-sm font-semibold tabular-nums text-white transition hover:-translate-y-0.5"
          >
            {tm("panel.applications", { n: pendingCount })}
          </Link>
        )}
      </section>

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
            {formatDateRange(tournament.starts_on, tournament.ends_on, locale)}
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

      <PrivacyControl
        tournamentId={tournament.id}
        privacy={tournament.privacy}
        clubName={tournament.club_name ?? null}
      />

      {tournament.is_owner && adminsResult.ok && (
        <AdminsSection
          tournamentId={tournament.id}
          admins={adminsResult.admins}
          options={adminsResult.options}
          copy={adminsCopy}
        />
      )}

      <TournamentBrandingSection
        tournamentId={tournament.id}
        publicHref={`/${locale}/tournaments/${tournament.id}`}
        initial={branding}
      />
    </div>
  );
}
