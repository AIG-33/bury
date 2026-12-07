import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  loadLiveOverlays,
  loadLiveRole,
  loadLiveRow,
  loadLiveSubject,
} from "@/lib/matches/live-score-query";
import { overlayFromRow } from "@/lib/matches/live-score";
import { LiveScoresProvider } from "@/components/match/live-score-provider";
import { LiveScorer, type LiveScorerLabels } from "./live-scorer";

// =============================================================================
// Live scoring screen (/m/live/<match id | Liga Tennisa match id>). Players
// of the match (and organizers of its tournament) tap games for each side;
// everyone else who can see the match gets a read-only scoreboard that
// updates through Realtime. Mobile-first, 360–430 px.
// =============================================================================

type Props = { params: Promise<{ locale: string; id: string }> };

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function LiveScorePage({ params }: Props) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const [t, tf, subject] = await Promise.all([
    getTranslations("liveScore"),
    getTranslations("matchFeed"),
    loadLiveSubject(id),
  ]);
  if (!subject) notFound();

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const role = user ? await loadLiveRole(supabase, subject) : null;

  // Scorers see any state (incl. a cancelled score to restart); viewers only
  // what RLS lets a guest read — no live score there, no page.
  let overlay;
  if (role) {
    const row = await loadLiveRow(subject.id);
    overlay = row ? overlayFromRow(row) : null;
  } else {
    overlay = (await loadLiveOverlays([subject.id]))[subject.id] ?? null;
    if (!overlay) notFound();
  }

  const mySide = role === "side1" ? 1 : role === "side2" ? 2 : null;
  const labels: LiveScorerLabels = {
    title: t("title"),
    close: t("close"),
    friendly: t("friendly"),
    you: t("you"),
    yourPair: t("your_pair"),
    opponent: t("opponent"),
    setN: t.raw("set_n") as string,
    tiebreakGame: t("tiebreak_game"),
    superTiebreak: t("super_tiebreak"),
    plusGame: t("plus_game"),
    plusPoint: t("plus_point"),
    plusAria: t.raw("plus_aria") as string,
    undo: t("undo"),
    undoAria: t("undo_aria"),
    tbAdd: t("tb_add"),
    tbTitle: t.raw("tb_title") as string,
    tbBody: t("tb_body"),
    tbSave: t("tb_save"),
    tbSkip: t("tb_skip"),
    minus: t("minus"),
    plus: t("plus"),
    matchComplete: t("match_complete"),
    finish: t("finish"),
    finishTitle: t("finish_title"),
    finishBody: t.raw(
      subject.kind === "external"
        ? "finish_body_lt"
        : subject.tournament
          ? role === "organizer" || role === "admin"
            ? "finish_body_organizer"
            : "finish_body_tournament"
          : "finish_body_friendly",
    ) as string,
    finishIncomplete: t("finish_incomplete"),
    finishConfirm: t("finish_confirm"),
    winnerUnknown: t("winner_unknown"),
    cancel: t("cancel"),
    reset: t("reset"),
    resetTitle: t("reset_title"),
    resetBody: t("reset_body"),
    resetConfirm: t("reset_confirm"),
    startTitle: t("start_title"),
    startBody: t("start_body"),
    formatEyebrow: t("format_eyebrow"),
    formatRules: t("format_rules"),
    presets: {
      three_sets: t("preset_three_sets"),
      two_sets_stb: t("preset_two_sets_stb"),
      one_set: t("preset_one_set"),
      pro_set: t("preset_pro_set"),
    },
    formatSummary: subject.format
      ? [
          t("format_summary", {
            sets: subject.format.best_of,
            games: subject.format.set_games,
          }),
          subject.format.tiebreak
            ? t("format_tb", { games: subject.format.set_games })
            : null,
          subject.format.super_tiebreak ? t("format_stb") : null,
        ]
          .filter(Boolean)
          .join(", ")
      : null,
    startCta: t("start_cta"),
    restartCta: t("restart_cta"),
    conflict: t("conflict"),
    error: t("error"),
    offline: t("offline"),
    live: tf("badge.live"),
    finishedChip: t(
      subject.kind === "external"
        ? "status_finished_lt"
        : subject.tournament
          ? "status_finished_tournament"
          : "status_finished_friendly",
    ),
    finishedTitle: t("finished_title"),
    awaitingOpponent: t("awaiting_opponent"),
    awaitingMe: t.raw("awaiting_me") as string,
    confirm: t("confirm"),
    confirmed: t("confirmed"),
    dispute: t("dispute"),
    disputeTitle: t("dispute_title"),
    disputeBody: t("dispute_body"),
    disputeConfirm: t("dispute_confirm"),
    disputed: t("disputed"),
    awaitingOrganizer: t("awaiting_organizer"),
    approveBody: t.raw("approve_body") as string,
    approve: t("approve"),
    ltWaiting: t("lt_waiting"),
    resultIn: t("result_in"),
    notPlayable: t("not_playable"),
    viewerHint: t("viewer_hint"),
    stale: t("stale"),
    toTournament: t("to_tournament"),
    toHome: t("to_home"),
    scoreAria: t.raw("score_aria") as string,
  };

  return (
    <LiveScoresProvider initial={overlay ? { [subject.id]: overlay } : {}}>
      <LiveScorer
        subject={{
          id: subject.id,
          kind: subject.kind,
          sides: subject.sides,
          tournament: subject.tournament,
          hasRules: subject.format != null,
          resultState: subject.resultState,
          reportedBy: subject.reportedBy,
          playable: subject.playable,
        }}
        role={role}
        mySide={mySide}
        initial={overlay}
        labels={labels}
      />
    </LiveScoresProvider>
  );
}
