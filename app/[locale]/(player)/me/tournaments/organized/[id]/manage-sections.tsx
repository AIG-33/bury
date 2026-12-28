import { getLocale, getTranslations } from "next-intl/server";
import { Settings2, SlidersHorizontal } from "lucide-react";
import { Link } from "@/i18n/routing";
import { EmptyState } from "@/components/help/empty-state";
import { HelpPanel } from "@/components/help/help-panel";
import { CloneTournamentLink } from "@/components/domain/CloneTournamentLink";
import { LiveScoresProvider } from "@/components/match/live-score-provider";
import type { LiveStatusLabels } from "@/components/match/live-score-status";
import { formatDateRange } from "@/lib/dates/format";
import { overlayPhase } from "@/lib/matches/live-score";
import { loadLiveOverlays } from "@/lib/matches/live-score-query";
import { computePodium } from "@/lib/tournaments/podium";
import { playoffStageTitle } from "@/lib/tournaments/round-names";
import {
  courtBoard,
  currentRunStep,
  drawStepKind,
  parseRunStep,
  readyForPlayoff,
  runPhaseKey,
  type RunState,
} from "@/lib/tournaments/run-steps";
import {
  loadAdministrableClubs,
  loadGroupStandings,
  loadRoundRobinStandings,
  loadVenueOptions,
  type loadTournamentDetail,
} from "../actions";
import { buildTournamentDialogCopy } from "../dialog-copy";
import { EditTournamentButton } from "./edit-tournament-button";
import { ParticipantsSection, type ParticipantsCopy } from "./participants-section";
import { BracketSection, type BracketCopy } from "./bracket-section";
import { GroupsSection, type GroupsCopy } from "./groups-section";
import { ThirdPlaceControl, type ThirdPlaceControlCopy } from "./third-place-control";
import { StandingsSection, type StandingsCopy } from "./standings-section";
import { StatusControl, type StatusControlCopy } from "./status-control";
import { LadderSection, LadderStandings } from "./ladder-section";
import { NowBoard } from "./now-board";
import { RegistrationLink } from "./registration-link";
import { RunBoard, StepButton } from "./run-board";
import type { LadderSeedPreviewData } from "./ladder-seed-preview";
import {
  buildLadderView,
  ladderPodium,
  type LadderView,
} from "@/lib/tournaments/court-ladder-view";
import { buildLadderRound, ladderRngSeed } from "@/lib/tournaments/court-ladder";
import { computeLadderSeeding } from "@/lib/tournaments/court-ladder-seeding-data";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  DEFAULT_COURT_LADDER_SETTINGS,
  type CourtLadderSettings,
} from "@/lib/validators/court-ladder";
import { hasCapacity, registrationAcceptsEntries } from "@/lib/tournaments/applications";
import {
  SEEDING_METHODS,
  MatchOutcomeInputs,
  type SeedingMethod,
  type MatchOutcomeInput,
} from "@/lib/tournaments/schema";

// Running a tournament: the board on the public tournament pages (web and /m)
// for its owner, co-organizers and site admins.

export type ManageDetail = Extract<Awaited<ReturnType<typeof loadTournamentDetail>>, { ok: true }>;

type OrganizedT = Awaited<ReturnType<typeof getTranslations<"tournamentsOrganized">>>;

function isRegistrationOpen(detail: ManageDetail): boolean {
  const { tournament } = detail;
  return registrationAcceptsEntries({
    status: tournament.status,
    registrationDeadline: tournament.registration_deadline,
    approvedCount: tournament.participants_count,
    maxParticipants: tournament.max_participants,
    now: new Date(),
  });
}

/** Who the viewer is on this tournament page, plus the help panel. */
export async function TournamentManageHeader({
  detail,
  compact = false,
}: {
  detail: ManageDetail;
  /** Mobile layout: the help panel collapses into a button. */
  compact?: boolean;
}) {
  const tm = await getTranslations("tournamentManage");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-grass-700 text-white">
        <Settings2 className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1 basis-48">
        <p className="font-display text-sm font-bold text-ink-900">{tm("title")}</p>
        <p className="text-xs text-ink-600">
          {detail.tournament.is_owner ? tm("role_owner") : tm("role_manager")}
        </p>
      </div>
      <HelpPanel
        pageId="tournament-public-manage"
        variant={compact ? "button" : "inline"}
        why={tm("help.why")}
        what={[tm("help.what.1"), tm("help.what.2"), tm("help.what.3"), tm("help.what.4")]}
        result={[tm("help.result.1"), tm("help.result.2")]}
      />
    </div>
  );
}

function runStateOf(detail: ManageDetail): RunState {
  const { tournament, matches } = detail;
  return {
    format: tournament.format,
    status: tournament.status,
    registrationOpen: isRegistrationOpen(detail),
    approved: tournament.participants_count,
    pending: tournament.pending_count,
    matches,
  };
}

/**
 * Running a tournament on its own page (docs/TZ.md §5.5a): five steps, the
 * current one derived from the tournament's state. Same server actions and
 * permission checks as before; the organizer panel keeps the settings.
 */
export async function TournamentRunBoard({
  detail,
  step,
}: {
  detail: ManageDetail;
  /** `?step=` of the page: a notification opens the applications, for example. */
  step: unknown;
}) {
  const locale = await getLocale();
  const tm = await getTranslations("tournamentManage");
  const { tournament } = detail;
  const state = runStateOf(detail);
  const current = currentRunStep(state);
  const kind = drawStepKind(tournament.format);
  const started = tournament.status === "in_progress" || tournament.status === "finished";
  const drawn = detail.matches.length > 0;
  const overlays = await loadLiveOverlays(
    detail.matches.filter((m) => m.outcome === "pending").map((m) => m.id),
    "viewer",
  );
  const live = await liveView(overlays);
  const unplayed = detail.matches.filter((m) => m.outcome === "pending").length;

  return (
    <RunBoard
      current={current}
      phase={runPhaseKey(state)}
      initialStep={parseRunStep(step)}
      labels={{
        settings: tm("steps.settings"),
        applications: tm("steps.applications"),
        draw: tm(`steps.${kind}`),
        score: tm("steps.score"),
        results: tm("steps.results"),
      }}
      hints={{
        settings: started
          ? tm("hints.settings_started")
          : tournament.status === "draft"
            ? tm("hints.settings_draft")
            : tm("hints.settings"),
        applications: started
          ? tm("hints.applications_started")
          : tournament.status === "draft"
            ? tm("hints.applications_draft")
            : state.registrationOpen
              ? tm("hints.applications_open")
              : tm("hints.applications_closed"),
        draw: readyForPlayoff(state)
          ? tm("hints.playoff")
          : drawn
            ? tm(`hints.${kind}_drawn`)
            : tm(`hints.${kind}`),
        score: drawn ? tm("hints.score") : tm("hints.score_empty"),
        results:
          tournament.status === "finished"
            ? tm("hints.results")
            : tournament.status === "cancelled"
              ? tm("hints.cancelled")
              : tm("hints.results_pending"),
      }}
      badges={{
        applications: tournament.status === "registration" ? tournament.pending_count : 0,
      }}
      panels={{
        settings: <SettingsStep detail={detail} locale={locale} />,
        applications: <ApplicationsStep detail={detail} locale={locale} />,
        draw: <TournamentDrawManage detail={detail} live={live} />,
        score: <ScoreStep detail={detail} live={live} locale={locale} />,
        results: <ResultsStep detail={detail} unplayed={unplayed} locale={locale} />,
      }}
    />
  );
}

type LiveView = {
  overlays: Awaited<ReturnType<typeof loadLiveOverlays>>;
  labels: LiveStatusLabels;
  nowIso: string;
};

async function liveView(overlays: LiveView["overlays"]): Promise<LiveView> {
  const tFeed = await getTranslations("matchFeed");
  return {
    overlays,
    labels: {
      live: tFeed("badge.live"),
      finished: tFeed("live_score.finished_tournament"),
      scoreAria: tFeed.raw("live_score.aria") as string,
    },
    nowIso: new Date().toISOString(),
  };
}

async function SettingsStep({ detail, locale }: { detail: ManageDetail; locale: string }) {
  const t = await getTranslations("tournamentsOrganized");
  const tm = await getTranslations("tournamentManage");
  const [venueOptions, clubOptions] = await Promise.all([
    loadVenueOptions(),
    loadAdministrableClubs(),
  ]);
  const { tournament } = detail;
  const locked = tournament.status === "in_progress" || tournament.status === "finished";
  const rows: Array<[string, string]> = [
    [
      tm("summary.format"),
      `${t(`formats.${tournament.format}`)} · ${t(`disciplines.${tournament.discipline}`)}`,
    ],
    [
      tm("summary.when"),
      [
        formatDateRange(tournament.starts_on, tournament.ends_on, locale),
        tournament.start_time?.slice(0, 5),
      ]
        .filter(Boolean)
        .join(" · "),
    ],
    [tm("summary.where"), tournament.venues.map((v) => v.name).join(", ") || tm("summary.not_set")],
    [
      tm("summary.players"),
      tournament.max_participants
        ? tm("summary.players_of", {
            n: tournament.participants_count,
            max: tournament.max_participants,
          })
        : String(tournament.participants_count),
    ],
    [
      tm("summary.privacy"),
      tournament.privacy === "club_members" && tournament.club_name
        ? `${t("privacy.club_members")} · ${tournament.club_name}`
        : t(`privacy.${tournament.privacy}`),
    ],
  ];
  return (
    <>
      {tournament.status === "draft" && <TournamentStatusManage detail={detail} />}
      <section className="space-y-4 rounded-xl2 border border-ink-100 bg-white p-4 shadow-card sm:p-5">
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          {rows.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-ink-500">{label}</dt>
              <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink-900 [overflow-wrap:anywhere]">
                {value}
              </dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap items-center gap-2 border-t border-ink-100 pt-4">
          <EditTournamentButton
            tournament={tournament}
            venueOptions={venueOptions}
            clubOptions={clubOptions}
            dialogCopy={buildTournamentDialogCopy(t)}
            label={tm("edit")}
            lockedHint={locked ? t("detail.edit_locked_hint") : null}
          />
          <Link
            href={`/me/tournaments/organized/${tournament.id}` as never}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-ink-200 bg-white px-3 py-1.5 text-[12px] font-medium text-ink-700 transition hover:bg-ink-50"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
            {tm("open_settings")}
          </Link>
        </div>
      </section>
    </>
  );
}

async function ApplicationsStep({ detail, locale }: { detail: ManageDetail; locale: string }) {
  const t = await getTranslations("tournamentsOrganized");
  const { tournament } = detail;
  const link = (tournament.status === "draft" || tournament.status === "registration") && (
    <RegistrationLink
      path={`/${locale}/tournaments/${tournament.id}`}
      status={tournament.status}
      registrationOpen={isRegistrationOpen(detail)}
      privacy={tournament.privacy}
      copy={{
        title: t("registration_link.title"),
        description: t("registration_link.description"),
        copy: t("registration_link.copy"),
        copied: t("registration_link.copied"),
        open: t("registration_link.open"),
        hint_draft: t("registration_link.hint_draft"),
        hint_club: t("registration_link.hint_club"),
        hint_club_members: t("registration_link.hint_club_members"),
        hint_ready: t("registration_link.hint_ready"),
        hint_closed: t("registration_link.hint_closed"),
      }}
    />
  );
  // Applications waiting for a decision come before anything else.
  const inboxFirst = tournament.pending_count > 0;
  return (
    <>
      {inboxFirst && <TournamentParticipantsManage detail={detail} />}
      <TournamentStatusManage detail={detail} />
      {link}
      {!inboxFirst && <TournamentParticipantsManage detail={detail} />}
    </>
  );
}

/** «Группа A · Раунд 2», «Полуфинал»: where a match belongs, plus its time. */
async function matchContext(detail: ManageDetail, locale: string): Promise<Record<string, string>> {
  const t = await getTranslations("tournamentsOrganized.bracket");
  const tm = await getTranslations("tournamentManage");
  const { tournament, matches, groups } = detail;
  const groupName = new Map(groups.map((g) => [g.id, g.name]));
  const elimination = matches.filter((m) =>
    tournament.format === "group_playoff" ? m.stage === "playoff" : m.stage == null,
  );
  const maxRound = Math.max(0, ...elimination.map((m) => m.round ?? 0));
  const time = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Minsk",
  });
  const stage = (m: ManageDetail["matches"][number]): string => {
    const round = m.round ?? 1;
    if (m.stage === "third_place") return t("third_place_label");
    if (m.stage === "group") {
      const name = (m.group_id && groupName.get(m.group_id)) ?? "";
      return tm("now.group_round", { name, n: round });
    }
    if (tournament.format === "round_robin") return tm("now.round", { n: round });
    return playoffStageTitle(round, maxRound, {
      stage_final: t("stage_final"),
      stage_semifinal: t("stage_semifinal"),
      stage_quarterfinal: t("stage_quarterfinal"),
      stage_round_of_16: t("stage_round_of_16"),
      stage_round_of_32: t("stage_round_of_32"),
      stage_round: (n) => tm("now.round", { n }),
    });
  };
  return Object.fromEntries(
    matches.map((m) => [
      m.id,
      [stage(m), m.scheduled_at && time.format(new Date(m.scheduled_at))]
        .filter(Boolean)
        .join(" · "),
    ]),
  );
}

async function ScoreStep({
  detail,
  live,
  locale,
}: {
  detail: ManageDetail;
  live: LiveView;
  locale: string;
}) {
  const t = await getTranslations("tournamentsOrganized");
  const tm = await getTranslations("tournamentManage");
  const { tournament, matches } = detail;
  if (tournament.format === "court_ladder") {
    return <LadderManage detail={detail} mode="score" live={live} seedPreview={null} />;
  }
  const now = new Date(live.nowIso);
  const liveIds = new Set(
    matches
      .filter((m) => overlayPhase(live.overlays[m.id], { hasResult: m.outcome !== "pending" }, now))
      .map((m) => m.id),
  );
  return (
    <NowBoard
      board={courtBoard(matches, liveIds)}
      matches={matches}
      context={await matchContext(detail, locale)}
      overlays={live.overlays}
      liveLabels={live.labels}
      nowIso={live.nowIso}
      copy={bracketCopy(t)}
      matchRules={tournament.match_rules}
      readyForPlayoff={readyForPlayoff(runStateOf(detail))}
      drawLabel={tm(`steps.${drawStepKind(tournament.format)}`)}
    />
  );
}

async function ResultsStep({
  detail,
  unplayed,
  locale,
}: {
  detail: ManageDetail;
  unplayed: number;
  locale: string;
}) {
  const t = await getTranslations("tournamentsOrganized");
  const tm = await getTranslations("tournamentManage");
  const { tournament, participants, matches } = detail;
  const finished = tournament.status === "finished";
  const ladder = tournament.format === "court_ladder" ? ladderViewOf(detail) : null;
  const names = Object.fromEntries(participants.map((p) => [p.player_id, p.display_name]));
  const podium = !finished
    ? null
    : ladder
      ? ladderPodium(ladder.standings)
      : computePodium(
          tournament.format,
          matches.map((m) => ({
            ...m,
            winner_id: m.winner_side === "p1" ? m.p1_id : m.winner_side === "p2" ? m.p2_id : null,
          })),
          participants
            .filter((p) => p.status === "approved" && !p.withdrawn)
            .map((p) => p.player_id),
        );
  const nameOf = (id: string): string => {
    const p = participants.find((x) => x.player_id === id);
    if (!p) return "—";
    return p.partner_name
      ? `${p.display_name ?? "—"} / ${p.partner_name}`
      : (p.display_name ?? "—");
  };
  const places: Array<[string, string | null]> = podium
    ? [
        [tm("results.first"), podium.winner_id],
        [tm("results.second"), podium.runner_up_id],
        [tm("results.third"), podium.third_id],
      ]
    : [];
  return (
    <>
      {podium ? (
        <section className="space-y-4 rounded-xl2 border border-ink-100 bg-white p-4 shadow-card sm:p-5">
          <h2 className="font-display text-lg font-semibold text-ink-900">{tm("results.title")}</h2>
          <dl className="space-y-2">
            {places.map(
              ([label, id]) =>
                id && (
                  <div key={label} className="flex items-baseline gap-3 text-sm">
                    <dt className="w-24 shrink-0 text-ink-500">{label}</dt>
                    <dd className="min-w-0 font-semibold text-ink-900 [overflow-wrap:anywhere]">
                      {nameOf(id)}
                    </dd>
                  </div>
                ),
            )}
          </dl>
          <CloneTournamentLink
            variant="pill"
            locale={locale}
            tournamentId={tournament.id}
            authenticated
            label={t("clone.cta")}
          />
        </section>
      ) : (
        <EmptyState
          title={
            tournament.status === "cancelled"
              ? tm("results.cancelled_title")
              : tm("results.pending_title")
          }
          description={
            tournament.status === "cancelled"
              ? tm("results.cancelled_body")
              : matches.length > 0
                ? unplayed > 0
                  ? tm("results.pending_left", { n: unplayed })
                  : tm("results.pending_next")
                : tm("results.pending_body")
          }
          action={
            tournament.status === "cancelled" ? undefined : matches.length > 0 ? (
              <StepButton step="score">{tm("steps.score")}</StepButton>
            ) : (
              <StepButton step="draw">{tm(`steps.${drawStepKind(tournament.format)}`)}</StepButton>
            )
          }
        />
      )}
      {ladder && matches.length > 0 && <LadderStandings view={ladder} names={names} />}
      {tournament.format === "round_robin" && matches.length > 0 && (
        <StandingsSection
          rows={await loadRoundRobinStandings(tournament.id)}
          copy={
            {
              title: t("standings.title"),
              empty: t("standings.empty"),
              col_pos: t("standings.col_pos"),
              col_player: t("standings.col_player"),
              col_played: t("standings.col_played"),
              col_wins: t("standings.col_wins"),
              col_losses: t("standings.col_losses"),
              col_sets: t("standings.col_sets"),
              col_games: t("standings.col_games"),
              col_elo: t("standings.col_elo"),
            } satisfies StandingsCopy
          }
        />
      )}
    </>
  );
}

function ladderViewOf(detail: ManageDetail): LadderView {
  const { tournament, participants, matches } = detail;
  return buildLadderView({
    settings: tournament.format_settings ?? DEFAULT_COURT_LADDER_SETTINGS,
    startTime: tournament.start_time ? tournament.start_time.slice(0, 5) : null,
    participants,
    rows: matches,
  });
}

function LadderManage({
  detail,
  mode,
  live,
  seedPreview,
}: {
  detail: ManageDetail;
  mode: "rounds" | "score";
  live: LiveView;
  seedPreview: LadderSeedPreviewData | null;
}) {
  const { tournament, participants } = detail;
  return (
    <LiveScoresProvider initial={live.overlays}>
      <LadderSection
        mode={mode}
        live={live}
        tournamentId={tournament.id}
        view={ladderViewOf(detail)}
        names={Object.fromEntries(participants.map((p) => [p.player_id, p.display_name]))}
        settings={tournament.format_settings ?? DEFAULT_COURT_LADDER_SETTINGS}
        status={tournament.status}
        isRated={tournament.is_rated}
        seedPreview={seedPreview}
      />
    </LiveScoresProvider>
  );
}

async function TournamentStatusManage({ detail }: { detail: ManageDetail }) {
  const t = await getTranslations("tournamentsOrganized");
  const { tournament } = detail;
  const registrationOpen = isRegistrationOpen(detail);
  return (
    <StatusControl
      tournamentId={tournament.id}
      status={tournament.status}
      registrationOpen={registrationOpen}
      rosterFull={!hasCapacity(tournament.participants_count, tournament.max_participants)}
      copy={
        {
          draft_title: t("status_control.draft_title"),
          draft_body: t("status_control.draft_body"),
          open_registration: t("status_control.open_registration"),
          opening: t("status_control.opening"),
          registration_title: registrationOpen
            ? t("status_control.registration_title")
            : t("status_control.registration_closed_title"),
          registration_body: registrationOpen
            ? t("status_control.registration_body")
            : t("status_control.registration_closed_body"),
          revert_to_draft: t("status_control.revert_to_draft"),
          reverting: t("status_control.reverting"),
          revert_confirm: t("status_control.revert_confirm"),
          close_registration: t("status_control.close_registration"),
          close_confirm: t("status_control.close_confirm"),
          reopen_registration: t("status_control.reopen_registration"),
          reopen_confirm: t("status_control.reopen_confirm"),
          reopen_full_hint: t("status_control.reopen_full_hint"),
        } satisfies StatusControlCopy
      }
    />
  );
}

function participantsCopy(t: OrganizedT): ParticipantsCopy {
  return {
    title: t("participants.title"),
    add_placeholder: t("participants.add_placeholder"),
    add_button: t("participants.add_button"),
    adding: t("participants.adding"),
    select_button: t("participants.select_button"),
    add_pair_button: t("participants.add_pair_button"),
    pair_first_hint: t("participants.pair_first_hint"),
    pair_second_hint: t("participants.pair_second_hint"),
    cancel_pair: t("participants.cancel_pair"),
    empty: t("participants.empty"),
    remove: t("participants.remove"),
    remove_confirm: t("participants.remove_confirm"),
    seed_label: t("participants.seed_label"),
    no_seed: t("participants.no_seed"),
    withdrawn: t("participants.withdrawn"),
    no_options: t("participants.no_options"),
    pending_section: t("participants.pending_section"),
    approved_section: t("participants.approved_section"),
    rejected_section: t("participants.rejected_section"),
    pending_empty: t("participants.pending_empty"),
    rejected_empty: t("participants.rejected_empty"),
    approve: t("participants.approve"),
    reject: t("participants.reject"),
    reject_confirm: t("participants.reject_confirm"),
    approving: t("participants.approving"),
    rejecting: t("participants.rejecting"),
    reapprove: t("participants.reapprove"),
    add_directly_hint: t("participants.add_directly_hint"),
    mode_hint_auto: t("participants.mode_hint_auto"),
    mode_hint_manual: t("participants.mode_hint_manual"),
    add_to_group_label: t("participants.add_to_group_label"),
    add_to_group_hint: t("participants.add_to_group_hint"),
    group_option: t("participants.group_option", { name: "{name}" }),
    withdraw_button: t("participants.withdraw_button"),
    withdrawing: t("participants.withdrawing"),
    withdraw_confirm_group: t("participants.withdraw_confirm_group", {
      name: "{name}",
      n: "{n}",
    }),
    withdraw_confirm_bracket: t("participants.withdraw_confirm_bracket", { name: "{name}" }),
  };
}

function bracketCopy(t: OrganizedT): BracketCopy {
  const drawMethodLabels = Object.fromEntries(
    SEEDING_METHODS.map((m) => [m, t(`draw_methods.${m}`)]),
  ) as Record<SeedingMethod, string>;
  const outcomeLabels = Object.fromEntries(
    MatchOutcomeInputs.map((o) => [o, t(`bracket.outcomes.${o}`)]),
  ) as Record<MatchOutcomeInput, string>;
  return {
    title: t("bracket.title"),
    playoff_title: t("bracket.playoff_title"),
    playoff_pending: t("bracket.playoff_pending"),
    third_place_label: t("bracket.third_place_label"),
    generate: t("bracket.generate"),
    generating: t("bracket.generating"),
    regenerate_warning: t("bracket.regenerate_warning"),
    no_matches: t("bracket.no_matches"),
    not_supported: t("bracket.not_supported"),
    draw_method: t("bracket.draw_method"),
    draw_method_labels: drawMethodLabels,
    round: t("bracket.round"),
    bye: t("bracket.bye"),
    tbd: t("bracket.tbd"),
    edit_score: t("bracket.edit_score"),
    live_score: t("bracket.live_score"),
    change_score: t("bracket.change_score"),
    reset_score: t("bracket.reset_score"),
    reset_confirm: t("bracket.reset_confirm"),
    resetting: t("bracket.resetting"),
    exact_score: t("bracket.exact_score"),
    save: t("bracket.save"),
    saving: t("bracket.saving"),
    cancel: t("bracket.cancel"),
    outcome_label: t("bracket.outcome_label"),
    outcome_labels: outcomeLabels,
    add_set: t("bracket.add_set"),
    remove_set: t("bracket.remove_set"),
    set: t("bracket.set"),
    quick_scores: t("bracket.quick_scores"),
    special_result: t("bracket.special_result"),
    error: t("bracket.error"),
    insufficient_players: t("bracket.insufficient_players"),
    edit_players: t("bracket.edit_players"),
    edit_players_hint: t("bracket.edit_players_hint"),
    slot_empty: t("bracket.slot_empty"),
  };
}

function groupsCopy(t: OrganizedT): GroupsCopy {
  const drawMethodLabels = Object.fromEntries(
    SEEDING_METHODS.map((m) => [m, t(`draw_methods.${m}`)]),
  ) as Record<SeedingMethod, string>;
  return {
    title: t("groups.title"),
    setup_help: t("groups.setup_help"),
    groups_count_label: t("groups.groups_count_label"),
    method_label: t("groups.method_label"),
    method_labels: drawMethodLabels,
    manual_title: t("groups.manual_title"),
    manual_help: t("groups.manual_help"),
    manual_progress: t("groups.manual_progress", { done: "{done}", total: "{total}" }),
    manual_confirm: t("groups.manual_confirm"),
    manual_too_small: t("groups.manual_too_small"),
    generate: t("groups.generate"),
    generating: t("groups.generating"),
    regenerate: t("groups.regenerate"),
    regenerate_warning: t("groups.regenerate_warning"),
    regenerate_cancel: t("groups.regenerate_cancel"),
    not_enough_players: t("groups.not_enough_players"),
    empty: t("groups.empty"),
    unassigned_title: t("groups.unassigned_title", { n: "{n}" }),
    unassigned_hint: t("groups.unassigned_hint"),
    assign_placeholder: t("groups.assign_placeholder"),
    too_small_warning: t("groups.too_small_warning"),
    group_label: t("groups.group_label", { name: "{name}" }),
    move_to: t("groups.move_to"),
    cannot_move_after_start: t("groups.cannot_move_after_start"),
    member_count: t("groups.member_count", { n: "{n}" }),
    roster: t("groups.roster"),
    matches: t("groups.matches"),
    no_matches: t("groups.no_matches"),
    standings: t("groups.standings"),
    col_pos: t("standings.col_pos"),
    col_player: t("standings.col_player"),
    col_played: t("standings.col_played"),
    col_wins: t("standings.col_wins"),
    col_losses: t("standings.col_losses"),
    col_sets: t("standings.col_sets"),
    col_games: t("standings.col_games"),
    close_groups_title: t("groups.close_groups_title"),
    close_groups_help: t("groups.close_groups_help"),
    advance_per_group_label: t("groups.advance_per_group_label"),
    extra_qualifiers_label: t("groups.extra_qualifiers_label"),
    extra_qualifiers_help: t("groups.extra_qualifiers_help"),
    playoff_size_label: t("groups.playoff_size_label"),
    close_groups_cta: t("groups.close_groups_cta"),
    closing: t("groups.closing"),
    qualifiers_summary: t("groups.qualifiers_summary", {
      groups: "{groups}",
      n: "{n}",
      size: "{size}",
    }),
    qualifiers_summary_extra: t("groups.qualifiers_summary_extra", {
      groups: "{groups}",
      n: "{n}",
      k: "{k}",
      size: "{size}",
    }),
    playoff_too_small: t("groups.playoff_too_small"),
    groups_pending: t("groups.groups_pending"),
    reclose_playoff: t("groups.reclose_playoff"),
    reclose_playoff_warning: t("groups.reclose_playoff_warning"),
    error: t("bracket.error"),
  };
}

async function TournamentParticipantsManage({ detail }: { detail: ManageDetail }) {
  const t = await getTranslations("tournamentsOrganized");
  const { tournament, participants, matches, playerOptions, groups } = detail;
  const locked = tournament.status === "in_progress" || tournament.status === "finished";

  // Roster stays editable while the tournament runs. During the group stage
  // of a hybrid the organizer can add players straight into a group; once the
  // playoff (or a plain bracket) runs, only withdrawal remains.
  const playoffStarted = matches.some((m) => m.stage === "playoff" || m.stage === "third_place");
  const groupStageEditable =
    tournament.format === "group_playoff" && !playoffStarted && groups.length > 0;
  const canAddToGroup = tournament.status === "in_progress" && groupStageEditable;
  const canWithdraw = tournament.status === "in_progress";
  const withdrawMode: "group" | "bracket" =
    groupStageEditable || tournament.format === "round_robin" ? "group" : "bracket";
  // Per-player pending matches that a group-stage withdrawal would delete.
  const pendingByPlayer: Record<string, number> = {};
  for (const m of matches) {
    if (m.outcome !== "pending") continue;
    if (tournament.format === "group_playoff" && m.stage !== "group") continue;
    if (tournament.format === "round_robin" && m.stage != null) continue;
    for (const pid of [m.p1_id, m.p2_id]) {
      if (pid) pendingByPlayer[pid] = (pendingByPlayer[pid] ?? 0) + 1;
    }
  }

  return (
    <ParticipantsSection
      tournamentId={tournament.id}
      participants={participants}
      options={playerOptions}
      copy={
        tournament.format === "court_ladder"
          ? {
              ...participantsCopy(t),
              withdraw_confirm_bracket: t("participants.withdraw_confirm_ladder", {
                name: "{name}",
              }),
            }
          : participantsCopy(t)
      }
      locked={locked}
      applicationMode={tournament.application_mode}
      isDoubles={tournament.discipline === "doubles"}
      groups={groups}
      canAddToGroup={canAddToGroup}
      canLateAdd={tournament.format === "court_ladder" && tournament.status === "in_progress"}
      canWithdraw={canWithdraw}
      withdrawMode={withdrawMode}
      pendingByPlayer={pendingByPlayer}
    />
  );
}

/** Round-1 seeding and projected courts — exactly what «generate round 1» would create. */
async function ladderSeedPreview(
  detail: ManageDetail,
  settings: CourtLadderSettings,
): Promise<LadderSeedPreviewData | null> {
  const { tournament, participants, matches } = detail;
  if (tournament.format !== "court_ladder" || matches.length > 0) return null;
  const method = tournament.draw_method ?? "rating";
  const entries = await computeLadderSeeding(await createSupabaseServerClient(), {
    tournamentId: tournament.id,
    method,
    rating: settings.seeding_rating,
    participants,
  });
  const built = buildLadderRound({
    round: 1,
    order: entries.map((e) => e.player_id),
    previous: [],
    courts: settings.courts,
    rngSeed: ladderRngSeed(tournament.id, 1),
  });
  return { entries, draw: built.ok ? built.draw : null, method, rating: settings.seeding_rating };
}

/** Third step: the bracket, schedule, groups or rounds, with every correction. */
async function TournamentDrawManage({ detail, live }: { detail: ManageDetail; live: LiveView }) {
  const t = await getTranslations("tournamentsOrganized");
  const tm = await getTranslations("tournamentManage");
  const { tournament, participants, matches, groups } = detail;
  const bracket =
    tournament.format === "round_robin"
      ? {
          ...bracketCopy(t),
          title: tm("schedule.title"),
          generate: tm("schedule.generate"),
          no_matches: tm("schedule.no_matches"),
          regenerate_warning: tm("schedule.regenerate_warning"),
          insufficient_players: tm("schedule.insufficient_players"),
        }
      : bracketCopy(t);
  if (tournament.format === "court_ladder") {
    const settings = tournament.format_settings ?? DEFAULT_COURT_LADDER_SETTINGS;
    return (
      <LadderManage
        detail={detail}
        mode="rounds"
        live={live}
        seedPreview={await ladderSeedPreview(detail, settings)}
      />
    );
  }

  return (
    <>
      {tournament.format === "group_playoff" && (
        <GroupsSection
          tournamentId={tournament.id}
          format={tournament.format}
          advancePerGroup={tournament.advance_per_group}
          playoffSize={tournament.playoff_size}
          thirdPlaceMatch={tournament.third_place_match}
          participants={participants}
          groups={groups}
          matches={matches}
          standings={await loadGroupStandings(tournament.id)}
          copy={groupsCopy(t)}
          bracketCopy={bracket}
          matchRules={tournament.match_rules}
        />
      )}

      {tournament.format === "group_playoff" && tournament.status === "in_progress" && (
        <ThirdPlaceControl
          tournamentId={tournament.id}
          enabled={tournament.third_place_match}
          matchExists={matches.some((m) => m.stage === "third_place")}
          matchPlayed={matches.some(
            (m) => m.stage === "third_place" && (m.outcome !== "pending" || m.winner_side != null),
          )}
          copy={
            {
              title: t("third_place_control.title"),
              status_on: t("third_place_control.status_on"),
              status_off: t("third_place_control.status_off"),
              hint_on_created: t("third_place_control.hint_on_created"),
              hint_on_no_bracket: t("third_place_control.hint_on_no_bracket"),
              hint_off: t("third_place_control.hint_off"),
              enable: t("third_place_control.enable"),
              disable: t("third_place_control.disable"),
              saving: t("third_place_control.saving"),
              disable_confirm_created: t("third_place_control.disable_confirm_created"),
              played_note: t("third_place_control.played_note"),
            } satisfies ThirdPlaceControlCopy
          }
        />
      )}

      {/* The playoff has nothing to say before there are groups. */}
      {(tournament.format !== "group_playoff" || groups.length > 0) && (
        <BracketSection
          tournamentId={tournament.id}
          matches={matches}
          copy={bracket}
          started={tournament.status === "in_progress" || tournament.status === "finished"}
          participantsCount={tournament.participants_count}
          initialMethod={tournament.draw_method ?? "rating"}
          format={tournament.format}
          matchRules={tournament.match_rules}
          participants={participants}
        />
      )}
    </>
  );
}
