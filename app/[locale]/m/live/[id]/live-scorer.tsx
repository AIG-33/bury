"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Check, Flag, Minus, Plus, RotateCcw, Trophy } from "lucide-react";
import { Link } from "@/i18n/routing";
import { cn } from "@/lib/utils";
import { HelpTooltip } from "@/components/help/help-tooltip";
import { MAvatar, MCtaBar, MEyebrow, MSubHeader } from "@/components/mobile/m-ui";
import { LiveBadge } from "@/components/match/live-badge";
import { useLiveOverlay, useLiveScoresPut } from "@/components/match/live-score-provider";
import { toMobilePath } from "@/lib/notifications/link";
import {
  LIVE_FORMAT_PRESETS,
  applyLiveAction,
  isLiveMatchComplete,
  isSuperTiebreakSet,
  isTiebreakGame,
  liveResultWinner,
  liveScoreText,
  overlayPhase,
  type LiveFormatPreset,
  type LiveOverlay,
} from "@/lib/matches/live-score";
import type { LivePerson, LiveResultState, LiveRole } from "@/lib/matches/live-score-query";
import type { LiveScoreAction, LiveScoreState, LiveSide } from "@/lib/validators/live-score";
import {
  cancelLiveScore,
  confirmLiveResult,
  disputeLiveResult,
  finishLiveScore,
  scoreLive,
  startLiveScore,
} from "../actions";

export type LiveScorerLabels = {
  title: string;
  close: string;
  friendly: string;
  you: string;
  yourPair: string;
  opponent: string;
  setN: string;
  tiebreakGame: string;
  superTiebreak: string;
  plusGame: string;
  plusPoint: string;
  plusAria: string;
  undo: string;
  undoAria: string;
  tbAdd: string;
  tbTitle: string;
  tbBody: string;
  tbSave: string;
  tbSkip: string;
  minus: string;
  plus: string;
  matchComplete: string;
  finish: string;
  finishTitle: string;
  finishBody: string;
  finishIncomplete: string;
  finishConfirm: string;
  winnerUnknown: string;
  cancel: string;
  reset: string;
  resetTitle: string;
  resetBody: string;
  resetConfirm: string;
  startTitle: string;
  startBody: string;
  formatEyebrow: string;
  formatRules: string;
  presets: Record<LiveFormatPreset, string>;
  formatSummary: string | null;
  startCta: string;
  restartCta: string;
  conflict: string;
  error: string;
  offline: string;
  live: string;
  finishedChip: string;
  finishedTitle: string;
  awaitingOpponent: string;
  awaitingMe: string;
  confirm: string;
  confirmed: string;
  dispute: string;
  disputeTitle: string;
  disputeBody: string;
  disputeConfirm: string;
  disputed: string;
  awaitingOrganizer: string;
  approveBody: string;
  approve: string;
  ltWaiting: string;
  resultIn: string;
  notPlayable: string;
  viewerHint: string;
  stale: string;
  toTournament: string;
  toHome: string;
  scoreAria: string;
};

type Subject = {
  id: string;
  kind: "match" | "external";
  sides: [LivePerson[], LivePerson[]];
  tournament: { id: string; name: string | null; href: string } | null;
  hasRules: boolean;
  resultState: LiveResultState;
  reportedBy: 1 | 2 | null;
  playable: boolean;
};

type Dialog = null | "finish" | "reset" | "dispute" | { tb: number };
type Note = { tone: "info" | "error"; text: string } | null;

function fill(s: string, vars: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/gu, (_, k: string) => String(vars[k] ?? ""));
}

const gamesOf = (s: { p1: number; p2: number }, side: LiveSide) => (side === 1 ? s.p1 : s.p2);

function decidedByTiebreak(set: { p1: number; p2: number }, setGames: number): boolean {
  return Math.max(set.p1, set.p2) === setGames + 1 && Math.min(set.p1, set.p2) === setGames;
}

export function LiveScorer({
  subject,
  role,
  mySide,
  initial,
  labels,
}: {
  subject: Subject;
  role: LiveRole | null;
  mySide: LiveSide | null;
  initial: LiveOverlay | null;
  labels: LiveScorerLabels;
}) {
  const server = useLiveOverlay(subject.id, initial);
  const put = useLiveScoresPut();
  const [queue, setQueue] = useState<LiveScoreAction[]>([]);
  /** Version the head of the queue was sent against (null = nothing in flight). */
  const [sentFrom, setSentFrom] = useState<number | null>(null);
  const inFlight = useRef(false);
  const [note, setNote] = useState<Note>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [preset, setPreset] = useState<LiveFormatPreset>("three_sets");
  const [resultState, setResultState] = useState(subject.resultState);
  const [confirmedNow, setConfirmedNow] = useState(false);
  const [reportedBy, setReportedBy] = useState(subject.reportedBy);
  const [pending, startTransition] = useTransition();
  const [nowIso, setNowIso] = useState<string | null>(null);

  useEffect(() => {
    const tick = () => setNowIso(new Date().toISOString());
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, []);

  const canScore = role != null;
  const top: LiveSide = mySide ?? 1;
  const bottom: LiveSide = top === 1 ? 2 : 1;
  const isLive = server?.status === "live";

  // Optimistic board: confirmed state + queued taps. Once our own write has
  // come back through Realtime (version moved past what we sent), the head
  // of the queue is already inside `server.state`.
  const display: LiveScoreState | null = useMemo(() => {
    if (!server || server.status === "abandoned") return null;
    let s = server.state;
    const pendingActions = sentFrom != null && server.version > sentFrom ? queue.slice(1) : queue;
    for (const a of pendingActions) {
      const r = applyLiveAction(s, a);
      if (r.ok) s = r.state;
    }
    return s;
  }, [server, queue, sentFrom]);

  useEffect(() => {
    if (inFlight.current || queue.length === 0 || !server || server.status !== "live") return;
    inFlight.current = true;
    const base = server.version;
    setSentFrom(base);
    scoreLive({ subject_id: subject.id, expected_version: base, action: queue[0] })
      .then((res) => {
        inFlight.current = false;
        setSentFrom(null);
        if (res.ok) {
          put?.(res.data);
          setQueue((q) => q.slice(1));
        } else {
          if (res.current) put?.(res.current);
          setQueue([]);
          setNote({
            tone: "error",
            text: res.error === "conflict" ? labels.conflict : labels.error,
          });
        }
      })
      .catch(() => {
        inFlight.current = false;
        setSentFrom(null);
        setQueue([]);
        setNote({ tone: "error", text: labels.offline });
      });
  }, [queue, server, subject.id, put, labels.conflict, labels.error, labels.offline]);

  const tap = (action: LiveScoreAction) => {
    if (!display || !isLive || !canScore) return;
    const next = applyLiveAction(display, action);
    if (!next.ok) return;
    setNote(null);
    setQueue((q) => [...q, action]);
    if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate?.(12);
    const added = next.state.sets.length > display.sets.length;
    const last = next.state.sets[next.state.sets.length - 1];
    if (
      action.type === "game" &&
      added &&
      last &&
      decidedByTiebreak(last, display.format.set_games) &&
      !isSuperTiebreakSet(display)
    ) {
      setDialog({ tb: next.state.sets.length - 1 });
    }
  };

  const run = (
    fn: () => Promise<{
      ok: boolean;
      data?: unknown;
      error?: string;
      current?: LiveOverlay | null;
    }>,
    after?: () => void,
  ) => {
    setNote(null);
    startTransition(async () => {
      try {
        const res = await fn();
        if (res.ok) {
          if (res.data && typeof res.data === "object" && "subjectId" in res.data) {
            put?.(res.data as LiveOverlay);
          }
          after?.();
        } else {
          if (res.current) put?.(res.current);
          setNote({
            tone: "error",
            text:
              res.error === "conflict"
                ? labels.conflict
                : res.error === "winner_unknown"
                  ? labels.winnerUnknown
                  : labels.error,
          });
        }
      } catch {
        setNote({ tone: "error", text: labels.offline });
      }
      setDialog(null);
    });
  };

  const backHref = subject.tournament ? toMobilePath(subject.tournament.href) : "/m";
  const phase =
    server && nowIso ? overlayPhase(server, { hasResult: false }, new Date(nowIso)) : null;
  const stale = server?.status === "live" && nowIso != null && phase == null;
  const myScoreText = display ? liveScoreText(display, top) : "";
  const winner = display ? liveResultWinner(display) : null;
  const complete = display ? isLiveMatchComplete(display) : false;
  const superTb = display ? isSuperTiebreakSet(display) : false;
  const tbGame = display ? isTiebreakGame(display) : false;
  const lastSet = display?.sets[display.sets.length - 1];
  const canAddTb =
    !!display &&
    !!lastSet &&
    lastSet.tb_p1 == null &&
    decidedByTiebreak(lastSet, display.format.set_games);

  const sideLabel = (side: LiveSide) => {
    const people = subject.sides[side - 1];
    const names = people.map((p) => p.name ?? "—").join(" / ");
    if (mySide === side) return people.length > 1 ? `${labels.yourPair} · ${names}` : labels.you;
    return names || labels.opponent;
  };

  // ---------------------------------------------------------------------------
  // Not started (or cancelled): format + start
  // ---------------------------------------------------------------------------
  const showStart =
    canScore && (!server || server.status === "abandoned") && resultState === "none";

  return (
    <div className="flex min-h-dvh flex-col">
      <MSubHeader
        title={labels.title}
        backHref={backHref}
        backLabel={labels.close}
        actions={
          isLive && !stale ? (
            <LiveBadge label={labels.live} />
          ) : server?.status === "finished" && resultState !== "final" ? (
            <span className="rounded-full bg-ink-50 px-2 py-1 text-[10.5px] font-bold text-ink-600 ring-1 ring-ink-100">
              {labels.finishedChip}
            </span>
          ) : null
        }
      >
        <p className="mt-1 flex items-center gap-1 truncate text-[12.5px] font-semibold text-ink-500">
          {subject.tournament ? (subject.tournament.name ?? labels.toTournament) : labels.friendly}
          <HelpTooltip term="live_score" />
        </p>
      </MSubHeader>

      <div
        className="mx-auto w-full max-w-[430px] flex-1 px-[18px] pt-4"
        style={{ paddingBottom: "calc(max(env(safe-area-inset-bottom), 14px) + 120px)" }}
      >
        {/* ---- Scoreboard ---- */}
        <section
          aria-label={
            display ? fill(labels.scoreAria, { score: liveScoreText(display) }) : labels.title
          }
          className="relative overflow-hidden rounded-[20px] p-4 text-white"
          style={{ background: "linear-gradient(135deg,#12331F,#1C6B40 70%,#2A9556)" }}
        >
          {[top, bottom].map((side) => (
            <div
              key={side}
              className={cn(
                "flex items-center gap-3 py-2.5",
                side === bottom && "border-t border-white/15",
              )}
            >
              <span className="flex shrink-0 -space-x-2">
                {subject.sides[side - 1].map((p, i) => (
                  <MAvatar key={`${p.name}-${i}`} name={p.name} url={p.avatarUrl} size={36} />
                ))}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14.5px] font-extrabold leading-tight">
                  {sideLabel(side)}
                </span>
                {display && winner === side && complete ? (
                  <span className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-bold text-ball-500">
                    <Trophy className="h-3 w-3" aria-hidden />
                  </span>
                ) : null}
              </span>
              <span className="flex shrink-0 items-center gap-1">
                {(display?.sets ?? []).map((s, i) => {
                  const won = gamesOf(s, side) > gamesOf(s, side === 1 ? 2 : 1);
                  const tb = side === 1 ? s.tb_p1 : s.tb_p2;
                  return (
                    <span
                      key={i}
                      className={cn(
                        "grid h-8 min-w-[26px] place-items-center rounded-md px-1 font-mono text-[15px] tabular-nums",
                        won
                          ? "bg-white font-extrabold text-grass-800"
                          : "bg-white/10 font-semibold text-white/70",
                      )}
                    >
                      <span>
                        {gamesOf(s, side)}
                        {tb != null ? <sup className="ml-px text-[8px]">{tb}</sup> : null}
                      </span>
                    </span>
                  );
                })}
                {display && !complete ? (
                  <span className="ml-1 grid h-11 min-w-[44px] place-items-center rounded-[10px] bg-ball-500 px-1.5 font-mono text-[26px] font-extrabold tabular-nums text-grass-900">
                    {gamesOf(display.current, side)}
                  </span>
                ) : null}
              </span>
            </div>
          ))}
          {display && !complete ? (
            <p className="mt-1 text-center text-[11.5px] font-bold uppercase tracking-[0.6px] text-white/70">
              {superTb ? (
                <span className="inline-flex items-center gap-1">
                  {labels.superTiebreak}
                  <HelpTooltip term="super_tiebreak" />
                </span>
              ) : tbGame ? (
                <span className="inline-flex items-center gap-1">
                  {labels.tiebreakGame}
                  <HelpTooltip term="tiebreak" />
                </span>
              ) : (
                fill(labels.setN, { n: display.sets.length + 1 })
              )}
            </p>
          ) : null}
        </section>

        {note ? (
          <p
            role="status"
            className={cn(
              "mt-3 rounded-[12px] px-3 py-2 text-[12.5px] font-bold",
              note.tone === "error" ? "bg-clay-100 text-clay-700" : "bg-ball-100 text-grass-800",
            )}
          >
            {note.text}
          </p>
        ) : null}
        {stale ? (
          <p className="mt-3 rounded-[12px] bg-ink-50 px-3 py-2 text-[12.5px] font-semibold text-ink-600">
            {labels.stale}
          </p>
        ) : null}

        {/* ---- Scoring buttons ---- */}
        {canScore && isLive && display && resultState === "none" ? (
          <>
            {complete ? (
              <p className="mt-4 rounded-[14px] bg-ball-100 px-4 py-3 text-center font-display text-[13.5px] font-extrabold text-grass-800">
                {labels.matchComplete}
              </p>
            ) : (
              <div className="mt-4 grid grid-cols-2 gap-2.5">
                {[top, bottom].map((side) => (
                  <button
                    key={side}
                    type="button"
                    onClick={() => tap({ type: "game", side })}
                    aria-label={fill(labels.plusAria, { name: sideLabel(side) })}
                    className={cn(
                      "flex min-h-[104px] flex-col items-center justify-center gap-1 rounded-[18px] px-2 py-3 font-display transition-transform active:scale-[0.97]",
                      side === top
                        ? "bg-pt-primary text-white shadow-[0_10px_22px_rgba(28,122,70,0.32)]"
                        : "border border-[rgba(20,60,30,0.1)] bg-white text-grass-900 shadow-[0_1px_2px_rgba(20,60,30,0.05)]",
                    )}
                  >
                    <span className="text-[22px] font-extrabold leading-none">
                      {superTb ? labels.plusPoint : labels.plusGame}
                    </span>
                    <span
                      className={cn(
                        "max-w-full truncate text-[12px] font-bold",
                        side === top ? "text-white/80" : "text-ink-500",
                      )}
                    >
                      {sideLabel(side)}
                    </span>
                  </button>
                ))}
              </div>
            )}
            <div className="mt-2.5 flex gap-2">
              <button
                type="button"
                onClick={() => tap({ type: "undo" })}
                disabled={display.history.length === 0}
                aria-label={labels.undoAria}
                className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-[13px] border border-[rgba(20,60,30,0.1)] bg-white text-[13.5px] font-extrabold text-ink-700 transition-opacity active:opacity-85 disabled:opacity-40"
              >
                <RotateCcw className="h-4 w-4" strokeWidth={2.2} />
                {labels.undo}
              </button>
              {canAddTb ? (
                <button
                  type="button"
                  onClick={() => setDialog({ tb: display.sets.length - 1 })}
                  className="flex h-11 flex-1 items-center justify-center gap-1 rounded-[13px] border border-[rgba(20,60,30,0.1)] bg-white text-[13px] font-extrabold text-ink-700 transition-opacity active:opacity-85"
                >
                  {labels.tbAdd}
                  <HelpTooltip term="tiebreak" />
                </button>
              ) : null}
            </div>
          </>
        ) : null}

        {/* ---- Start ---- */}
        {showStart ? (
          subject.playable ? (
            <section className="mt-4 rounded-[18px] border border-[rgba(20,60,30,0.06)] bg-white p-4 shadow-[0_1px_2px_rgba(20,60,30,0.04)]">
              <h2 className="font-display text-[17px] font-extrabold text-grass-900">
                {labels.startTitle}
              </h2>
              <p className="mt-1 text-[12.5px] leading-[1.45] text-ink-500">{labels.startBody}</p>
              <MEyebrow className="mb-2 mt-4">
                {subject.hasRules ? labels.formatRules : labels.formatEyebrow}
              </MEyebrow>
              {subject.hasRules ? (
                <p className="text-[13px] font-bold text-ink-700">{labels.formatSummary}</p>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {(Object.keys(LIVE_FORMAT_PRESETS) as LiveFormatPreset[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setPreset(key)}
                      aria-pressed={preset === key}
                      className={cn(
                        "flex min-h-[44px] items-center justify-center gap-1 rounded-[12px] px-2 text-center text-[12.5px] font-bold transition-opacity active:opacity-85",
                        preset === key ? "bg-grass-600 text-white" : "bg-[#EEF4E6] text-ink-700",
                      )}
                    >
                      {labels.presets[key]}
                    </button>
                  ))}
                </div>
              )}
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  run(() =>
                    startLiveScore({
                      subject_id: subject.id,
                      preset: subject.hasRules ? undefined : preset,
                    }),
                  )
                }
                className="mt-4 flex h-[50px] w-full items-center justify-center rounded-[15px] bg-pt-primary font-display text-[15px] font-extrabold text-white shadow-[0_10px_22px_rgba(28,122,70,0.32)] transition-opacity active:opacity-85 disabled:opacity-50"
              >
                {server?.status === "abandoned" ? labels.restartCta : labels.startCta}
              </button>
            </section>
          ) : (
            <p className="mt-4 rounded-[14px] bg-ink-50 px-4 py-3 text-[12.5px] font-semibold text-ink-600">
              {labels.notPlayable}
            </p>
          )
        ) : null}

        {/* ---- After finishing ---- */}
        <FinishedPanel
          subject={subject}
          role={role}
          mySide={mySide}
          server={server}
          resultState={resultState}
          confirmedNow={confirmedNow}
          reportedBy={reportedBy}
          pending={pending}
          labels={labels}
          scoreText={myScoreText}
          onConfirm={() =>
            run(
              () => confirmLiveResult({ subject_id: subject.id }),
              () => {
                setResultState("final");
                setConfirmedNow(true);
              },
            )
          }
          onDispute={() => setDialog("dispute")}
          onApprove={() =>
            server &&
            run(
              () => finishLiveScore({ subject_id: subject.id, expected_version: server.version }),
              () => setResultState("final"),
            )
          }
        />

        {!canScore ? (
          <p className="mt-4 text-center text-[12px] font-semibold text-ink-500">
            {labels.viewerHint}
          </p>
        ) : null}

        {canScore && isLive && resultState === "none" ? (
          <button
            type="button"
            onClick={() => setDialog("reset")}
            className="mx-auto mt-6 block text-[12.5px] font-bold text-ink-500 underline underline-offset-2"
          >
            {labels.reset}
          </button>
        ) : null}

        {subject.tournament ? (
          <Link
            href={toMobilePath(subject.tournament.href) as never}
            className="mx-auto mt-4 block w-fit text-[12.5px] font-extrabold text-grass-600"
          >
            {labels.toTournament}
          </Link>
        ) : null}
      </div>

      {canScore && isLive && display && resultState === "none" ? (
        <MCtaBar>
          <button
            type="button"
            disabled={pending || queue.length > 0}
            onClick={() =>
              winner ? setDialog("finish") : setNote({ tone: "error", text: labels.winnerUnknown })
            }
            className={cn(
              "flex h-[50px] w-full items-center justify-center gap-2 rounded-[15px] font-display text-[15px] font-extrabold transition-opacity active:opacity-85 disabled:opacity-50",
              complete
                ? "bg-pt-primary text-white shadow-[0_10px_22px_rgba(28,122,70,0.32)]"
                : "border border-[rgba(20,60,30,0.15)] bg-white text-grass-800",
            )}
          >
            <Flag className="h-4 w-4" strokeWidth={2.2} />
            {labels.finish}
          </button>
        </MCtaBar>
      ) : null}

      {dialog === "finish" && server && display ? (
        <ConfirmSheet
          title={labels.finishTitle}
          body={[
            fill(labels.finishBody, { score: myScoreText }),
            complete ? null : labels.finishIncomplete,
          ]
            .filter(Boolean)
            .join(" ")}
          confirm={labels.finishConfirm}
          cancel={labels.cancel}
          pending={pending}
          onCancel={() => setDialog(null)}
          onConfirm={() =>
            run(
              () => finishLiveScore({ subject_id: subject.id, expected_version: server.version }),
              () => {
                if (subject.kind === "match" && !subject.tournament) {
                  setResultState("awaiting_confirmation");
                  setReportedBy(mySide);
                } else if (role === "organizer" || role === "admin") {
                  if (subject.tournament) setResultState("final");
                }
              },
            )
          }
        />
      ) : null}
      {dialog === "reset" && server ? (
        <ConfirmSheet
          title={labels.resetTitle}
          body={labels.resetBody}
          confirm={labels.resetConfirm}
          cancel={labels.cancel}
          pending={pending}
          destructive
          onCancel={() => setDialog(null)}
          onConfirm={() =>
            run(() => cancelLiveScore({ subject_id: subject.id, expected_version: server.version }))
          }
        />
      ) : null}
      {dialog === "dispute" ? (
        <ConfirmSheet
          title={labels.disputeTitle}
          body={labels.disputeBody}
          confirm={labels.disputeConfirm}
          cancel={labels.cancel}
          pending={pending}
          destructive
          onCancel={() => setDialog(null)}
          onConfirm={() =>
            run(
              () => disputeLiveResult({ subject_id: subject.id }),
              () => {
                setResultState("none");
                setReportedBy(null);
                setNote({ tone: "info", text: labels.disputed });
              },
            )
          }
        />
      ) : null}
      {dialog && typeof dialog === "object" && display?.sets[dialog.tb] ? (
        <TiebreakSheet
          setIndex={dialog.tb}
          set={display.sets[dialog.tb]}
          top={top}
          sideLabel={sideLabel}
          labels={labels}
          onSkip={() => setDialog(null)}
          onSave={(p1, p2) => {
            tap({ type: "tiebreak", set_index: dialog.tb, p1, p2 });
            setDialog(null);
          }}
        />
      ) : null}
    </div>
  );
}

function FinishedPanel({
  subject,
  role,
  mySide,
  server,
  resultState,
  confirmedNow,
  reportedBy,
  pending,
  labels,
  scoreText,
  onConfirm,
  onDispute,
  onApprove,
}: {
  subject: Subject;
  role: LiveRole | null;
  mySide: LiveSide | null;
  server: LiveOverlay | null;
  resultState: LiveResultState;
  confirmedNow: boolean;
  reportedBy: 1 | 2 | null;
  pending: boolean;
  labels: LiveScorerLabels;
  scoreText: string;
  onConfirm: () => void;
  onDispute: () => void;
  onApprove: () => void;
}) {
  if (resultState === "final") {
    return <Info>{confirmedNow ? labels.confirmed : labels.resultIn}</Info>;
  }
  if (resultState === "awaiting_confirmation") {
    if (mySide && reportedBy && mySide !== reportedBy) {
      const reporter = subject.sides[reportedBy - 1].map((p) => p.name ?? "—").join(" / ");
      return (
        <section className="mt-4 rounded-[18px] border border-[rgba(204,90,79,0.25)] bg-white p-4">
          <h2 className="font-display text-[16px] font-extrabold text-grass-900">
            {labels.finishedTitle}
          </h2>
          <p className="mt-1 text-[13px] leading-[1.45] text-ink-600">
            {fill(labels.awaitingMe, { name: reporter, score: scoreText })}
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={onConfirm}
              className="flex h-12 flex-[2] items-center justify-center gap-1.5 rounded-[14px] bg-pt-primary font-display text-[14.5px] font-extrabold text-white transition-opacity active:opacity-85 disabled:opacity-50"
            >
              <Check className="h-4 w-4" strokeWidth={2.4} />
              {labels.confirm}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={onDispute}
              className="flex h-12 flex-1 items-center justify-center rounded-[14px] border border-[rgba(20,60,30,0.15)] bg-white font-display text-[14px] font-extrabold text-clay-600 transition-opacity active:opacity-85 disabled:opacity-50"
            >
              {labels.dispute}
            </button>
          </div>
        </section>
      );
    }
    return <Info>{labels.awaitingOpponent}</Info>;
  }
  if (server?.status !== "finished") return null;
  if (subject.kind === "external") return <Info>{labels.ltWaiting}</Info>;
  if (subject.tournament) {
    if (role === "organizer" || role === "admin") {
      return (
        <section className="mt-4 rounded-[18px] border border-[rgba(20,60,30,0.08)] bg-white p-4">
          <p className="text-[13px] leading-[1.45] text-ink-600">
            {fill(labels.approveBody, { score: liveScoreText(server.state) })}
          </p>
          <button
            type="button"
            disabled={pending}
            onClick={onApprove}
            className="mt-3 flex h-12 w-full items-center justify-center gap-1.5 rounded-[14px] bg-pt-primary font-display text-[14.5px] font-extrabold text-white transition-opacity active:opacity-85 disabled:opacity-50"
          >
            <Check className="h-4 w-4" strokeWidth={2.4} />
            {labels.approve}
          </button>
        </section>
      );
    }
    return <Info>{labels.awaitingOrganizer}</Info>;
  }
  return <Info>{labels.awaitingOpponent}</Info>;
}

function Info({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-4 rounded-[14px] bg-ball-100 px-4 py-3 text-[13px] font-bold leading-[1.45] text-grass-800">
      {children}
    </p>
  );
}

function Sheet({
  children,
  onClose,
  label,
}: {
  children: React.ReactNode;
  onClose: () => void;
  label: string;
}) {
  return (
    <div className="fixed inset-0 z-[70]" role="dialog" aria-modal="true" aria-label={label}>
      <button
        type="button"
        aria-label={label}
        className="absolute inset-0 bg-grass-900/45"
        onClick={onClose}
      />
      <div
        className="absolute inset-x-0 bottom-0 mx-auto w-full max-w-[430px] rounded-t-[24px] bg-white px-[18px] pt-4"
        style={{ paddingBottom: "max(env(safe-area-inset-bottom), 16px)" }}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-ink-100" aria-hidden />
        {children}
      </div>
    </div>
  );
}

function ConfirmSheet({
  title,
  body,
  confirm,
  cancel,
  pending,
  destructive = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  body: string;
  confirm: string;
  cancel: string;
  pending: boolean;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Sheet onClose={onCancel} label={title}>
      <h2 className="font-display text-[18px] font-extrabold tracking-[-0.4px] text-grass-900">
        {title}
      </h2>
      <p className="mt-2 text-[13.5px] leading-[1.5] text-ink-600">{body}</p>
      <div className="mt-4 flex gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="flex h-12 flex-1 items-center justify-center rounded-[14px] border border-[rgba(20,60,30,0.12)] bg-white font-display text-[14px] font-extrabold text-ink-700 transition-opacity active:opacity-85"
        >
          {cancel}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={onConfirm}
          className={cn(
            "flex h-12 flex-1 items-center justify-center rounded-[14px] font-display text-[14px] font-extrabold text-white transition-opacity active:opacity-85 disabled:opacity-50",
            destructive ? "bg-clay-500" : "bg-pt-primary",
          )}
        >
          {confirm}
        </button>
      </div>
    </Sheet>
  );
}

function TiebreakSheet({
  setIndex,
  set,
  top,
  sideLabel,
  labels,
  onSave,
  onSkip,
}: {
  setIndex: number;
  set: { p1: number; p2: number };
  top: LiveSide;
  sideLabel: (side: LiveSide) => string;
  labels: LiveScorerLabels;
  onSave: (p1: number, p2: number) => void;
  onSkip: () => void;
}) {
  const winner: LiveSide = set.p1 > set.p2 ? 1 : 2;
  const [pts, setPts] = useState<{ p1: number; p2: number }>(
    winner === 1 ? { p1: 7, p2: 5 } : { p1: 5, p2: 7 },
  );
  const valid = winner === 1 ? pts.p1 > pts.p2 : pts.p2 > pts.p1;
  const bump = (side: LiveSide, d: 1 | -1) =>
    setPts((p) =>
      side === 1
        ? { ...p, p1: Math.min(99, Math.max(0, p.p1 + d)) }
        : { ...p, p2: Math.min(99, Math.max(0, p.p2 + d)) },
    );
  return (
    <Sheet onClose={onSkip} label={fill(labels.tbTitle, { n: setIndex + 1 })}>
      <h2 className="font-display text-[18px] font-extrabold tracking-[-0.4px] text-grass-900">
        {fill(labels.tbTitle, { n: setIndex + 1 })}
      </h2>
      <p className="mt-1 text-[12.5px] text-ink-500">{labels.tbBody}</p>
      <div className="mt-3 space-y-2">
        {([top, top === 1 ? 2 : 1] as LiveSide[]).map((side) => (
          <div key={side} className="flex items-center gap-2 rounded-[14px] bg-[#F6FAF1] px-3 py-2">
            <span className="min-w-0 flex-1 truncate text-[13.5px] font-extrabold text-ink-900">
              {sideLabel(side)}
            </span>
            <button
              type="button"
              aria-label={`${labels.minus} — ${sideLabel(side)}`}
              onClick={() => bump(side, -1)}
              className="grid h-11 w-11 place-items-center rounded-[12px] bg-white text-ink-500"
            >
              <Minus className="h-4 w-4" strokeWidth={2.2} />
            </button>
            <span className="w-9 text-center font-mono text-[22px] font-bold tabular-nums text-ink-900">
              {side === 1 ? pts.p1 : pts.p2}
            </span>
            <button
              type="button"
              aria-label={`${labels.plus} — ${sideLabel(side)}`}
              onClick={() => bump(side, 1)}
              className="grid h-11 w-11 place-items-center rounded-[12px] bg-pt-icon text-grass-600"
            >
              <Plus className="h-4 w-4" strokeWidth={2.2} />
            </button>
          </div>
        ))}
      </div>
      <div className="mt-4 flex gap-2">
        <button
          type="button"
          onClick={onSkip}
          className="flex h-12 flex-1 items-center justify-center rounded-[14px] border border-[rgba(20,60,30,0.12)] bg-white font-display text-[14px] font-extrabold text-ink-700"
        >
          {labels.tbSkip}
        </button>
        <button
          type="button"
          disabled={!valid}
          onClick={() => onSave(pts.p1, pts.p2)}
          className="flex h-12 flex-1 items-center justify-center rounded-[14px] bg-pt-primary font-display text-[14px] font-extrabold text-white disabled:opacity-50"
        >
          {labels.tbSave}
        </button>
      </div>
    </Sheet>
  );
}
