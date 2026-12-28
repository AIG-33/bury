"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Coffee,
  Loader2,
  Radio,
  Repeat2,
  RotateCcw,
  Shuffle,
  Trash2,
} from "lucide-react";
import { Link } from "@/i18n/routing";
import { HelpPanel } from "@/components/help/help-panel";
import { HelpTooltip } from "@/components/help/help-tooltip";
import { EmptyState } from "@/components/help/empty-state";
import { LadderStandingsTable } from "@/components/domain/court-ladder/LadderStandingsTable";
import { LiveScoreStatus, type LiveStatusLabels } from "@/components/match/live-score-status";
import type { LiveOverlay } from "@/lib/matches/live-score";
import { cn } from "@/lib/utils";
import { localizeActionError } from "@/lib/tournaments/action-errors";
import type { LadderPair } from "@/lib/tournaments/court-ladder";
import type { LadderView, LadderViewMatch } from "@/lib/tournaments/court-ladder-view";
import type { CourtLadderSettings } from "@/lib/validators/court-ladder";
import type { TournamentStatus } from "@/lib/tournaments/schema";
import { resetMatchScore, setMatchScore } from "../actions";
import {
  deleteLastLadderRound,
  generateLadderRound,
  previewLadderFirstRound,
  swapLadderPlayer,
} from "../ladder-actions";
import { StepButton } from "./run-board";
import { LadderSeedPreview, type LadderSeedPreviewData } from "./ladder-seed-preview";

const LADDER_OUTCOMES = [
  "completed",
  "retired_p1",
  "retired_p2",
  "walkover_p1",
  "walkover_p2",
] as const;
type LadderOutcome = (typeof LADDER_OUTCOMES)[number];

const btnPrimary =
  "inline-flex h-10 items-center gap-1.5 rounded-[13px] bg-pt-primary px-4 text-sm font-semibold text-white transition hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-50";
const btnGhost =
  "inline-flex h-9 items-center gap-1 rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-xs font-semibold text-ink-700 transition hover:bg-ink-50 disabled:cursor-not-allowed disabled:opacity-50";

export function LadderSection({
  tournamentId,
  view,
  names,
  settings,
  status,
  isRated,
  seedPreview,
  mode,
  live,
}: {
  /**
   * rounds — «Раунды»: draw, correct or delete a round, every round so far;
   * score — «Счёт»: the courts of the current round and the next round.
   */
  mode: "rounds" | "score";
  live: { overlays: Record<string, LiveOverlay>; labels: LiveStatusLabels; nowIso: string };
  tournamentId: string;
  view: LadderView;
  names: Record<string, string | null>;
  settings: CourtLadderSettings;
  status: TournamentStatus;
  isRated: boolean;
  /** Round-1 seeding + projected courts; null once round 1 exists. */
  seedPreview: LadderSeedPreviewData | null;
}) {
  const t = useTranslations("tournamentsOrganized.ladderRun");
  const tNow = useTranslations("tournamentManage.now");
  const tErrors = useTranslations("tournamentsOrganized.errors");
  const router = useRouter();
  const [pending, startT] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const generated = view.rounds.at(-1)?.round ?? 0;
  const last = view.rounds.at(-1) ?? null;
  const hasRests = view.rounds.some((r) => r.rest.length > 0);
  const closed = status === "finished" || status === "cancelled";
  const canGenerate =
    !closed && view.nextRound != null && view.lastRoundComplete && view.activePlayers >= 4;
  const scoring = mode === "score";
  const shownRounds = scoring ? view.rounds.slice(-1) : [...view.rounds].reverse();
  const playing = Math.min(settings.courts, Math.floor(view.activePlayers / 4)) * 4;
  // Swap / replace candidates for the current round: every active player,
  // labelled with where they stand now (court N or resting).
  const courtOf = new Map<string, number>();
  for (const m of last?.matches ?? []) for (const id of [...m.a, ...m.b]) courtOf.set(id, m.court);
  const candidates = [...new Set([...view.activeIds, ...courtOf.keys()])]
    .map((id) => ({
      id,
      label: `${names[id] ?? "—"} · ${
        courtOf.has(id) ? t("court", { n: courtOf.get(id)! }) : t("swap.resting")
      }`,
    }))
    .sort((x, y) => x.label.localeCompare(y.label));

  function run(fn: () => Promise<{ ok: true } | { ok: false; error: string }>) {
    setError(null);
    startT(async () => {
      const r = await fn();
      if (!r.ok) setError(localizeActionError(tErrors, r.error));
      router.refresh();
    });
  }

  function onGenerate() {
    const round = view.nextRound ?? 1;
    if (round > 1) {
      if (!confirm(t("confirm_next", { n: round }))) return;
      run(() => generateLadderRound({ tournament_id: tournamentId }));
      return;
    }
    // Fresh numbers: the page may be older than the last approval.
    setError(null);
    startT(async () => {
      const p = await previewLadderFirstRound({ tournament_id: tournamentId });
      if (!p.ok) {
        setError(localizeActionError(tErrors, p.error));
        router.refresh();
        return;
      }
      const { players, courts, rest, notified, guests } = p.data;
      if (!confirm(t("confirm_round1", { players, courts, rest, accounts: notified, guests }))) {
        return;
      }
      const r = await generateLadderRound({ tournament_id: tournamentId });
      if (!r.ok) setError(localizeActionError(tErrors, r.error));
      router.refresh();
    });
  }

  function onDeleteLast() {
    if (!last) return;
    const scored = last.matches.filter((m) => m.sa != null).length;
    const msg = t("confirm_delete", {
      n: last.round,
      matches: last.matches.length,
      scored,
    });
    if (!confirm(`${msg}\n${isRated ? t("confirm_delete_rated") : t("confirm_delete_unrated")}`)) {
      return;
    }
    run(() => deleteLastLadderRound({ tournament_id: tournamentId, round: last.round }));
  }

  return (
    <section className="surface-card space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-1 font-display text-lg font-semibold text-ink-900">
          {scoring ? tNow("title") : t("title")}
          <HelpTooltip term="court_ladder" />
        </h2>
        {!scoring && (
          <HelpPanel
            pageId="me-tournaments-organized-ladder"
            variant="inline"
            why={t("help.why")}
            what={[t("help.what.1"), t("help.what.2"), t("help.what.3"), t("help.what.4")]}
            result={[t("help.result.1"), t("help.result.2"), t("help.result.3")]}
          />
        )}
      </div>

      <p className="text-xs tabular-nums text-ink-600">
        {t("summary", {
          done: generated,
          total: view.roundsTotal,
          courts: settings.courts,
          minutes: settings.match_minutes,
          players: view.activePlayers,
        })}
        {!isRated && <span className="ml-1 font-semibold text-ink-800">· {t("unrated")}</span>}
      </p>

      {error && (
        <p className="rounded-lg border border-clay-200 bg-clay-50 px-3 py-2 text-sm text-clay-800">
          {error}
        </p>
      )}

      {!scoring && generated === 0 && seedPreview && seedPreview.entries.length > 0 && (
        <LadderSeedPreview tournamentId={tournamentId} data={seedPreview} names={names} />
      )}

      {generated === 0 && scoring ? (
        <EmptyState
          title={tNow("empty_title")}
          description={tNow("empty_body")}
          action={<StepButton step="draw">{t("generate_first")}</StepButton>}
        />
      ) : generated === 0 ? (
        <EmptyState
          title={view.activePlayers >= 4 ? t("empty.ready_title") : t("empty.wait_title")}
          description={
            view.activePlayers >= 4
              ? t("empty.ready_body", {
                  players: view.activePlayers,
                  courts: playing / 4,
                  rest: view.activePlayers - playing,
                })
              : t("empty.wait_body", { players: view.activePlayers })
          }
          action={
            view.activePlayers >= 4 ? (
              <button type="button" className={btnPrimary} disabled={pending} onClick={onGenerate}>
                {pending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Shuffle className="h-4 w-4" />
                )}
                {t("generate_first")}
              </button>
            ) : (
              <StepButton step="applications">{t("empty.add_players")}</StepButton>
            )
          }
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {view.nextRound != null && !closed && (
              <button
                type="button"
                className={btnPrimary}
                disabled={pending || !canGenerate}
                onClick={onGenerate}
              >
                {pending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Shuffle className="h-4 w-4" />
                )}
                {t("generate_next", { n: view.nextRound })}
              </button>
            )}
            {!scoring && last && !closed && (
              <button type="button" className={btnGhost} disabled={pending} onClick={onDeleteLast}>
                <Trash2 className="h-3.5 w-3.5" />
                {t("delete_last", { n: last.round })}
              </button>
            )}
            {!view.lastRoundComplete && (
              <span className="text-xs text-ink-500">{t("score_all_first")}</span>
            )}
            {view.finished && (
              <span className="text-xs font-semibold text-grass-700">{t("finished")}</span>
            )}
            {scoring && view.finished && (
              <StepButton step="results">{tNow("to_results")}</StepButton>
            )}
          </div>

          <div className="space-y-3">
            {shownRounds.map((r) => (
              <div key={r.round} className="rounded-xl border border-ink-100 p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="font-display text-sm font-bold text-ink-900">
                    {t("round", { n: r.round })}
                  </p>
                  {r.start && (
                    <span className="font-mono text-xs tabular-nums text-ink-600">
                      {r.start}–{r.end}
                    </span>
                  )}
                </div>
                <ul className="grid gap-2 md:grid-cols-2">
                  {r.matches.map((m) => (
                    <CourtCard
                      key={`${m.id}:${m.sa}:${m.sb}:${m.outcome}`}
                      live={live}
                      match={m}
                      names={names}
                      courts={r.matches.length}
                      showMovement={!hasRests}
                      editable={status !== "cancelled"}
                      resettable={r.round === generated}
                      swappable={!closed && r.round === generated && m.sa == null}
                      candidates={candidates}
                      tournamentId={tournamentId}
                      onError={(code) => setError(localizeActionError(tErrors, code))}
                    />
                  ))}
                </ul>
                {r.rest.length > 0 && (
                  <p className="mt-2 flex items-start gap-1.5 text-xs text-ink-600">
                    <Coffee className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-400" />
                    <span>
                      <span className="font-semibold">{t("rest")}:</span>{" "}
                      {r.rest.map((id) => names[id] ?? "—").join(", ")}
                    </span>
                  </p>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

/** Personal points table: «Итоги» step, live while the rounds go on. */
export function LadderStandings({
  view,
  names,
}: {
  view: LadderView;
  names: Record<string, string | null>;
}) {
  const t = useTranslations("tournamentsOrganized.ladderRun");
  const rests = view.rounds.some((r) => r.rest.length > 0);
  return (
    <section className="surface-card">
      <h3 className="mb-2 flex items-center gap-1 text-sm font-semibold text-ink-900">
        {t("standings_title")}
        {rests && <HelpTooltip term="ladder_rest_points" />}
      </h3>
      {view.standings.length === 0 ? (
        <p className="text-sm text-ink-500">{t("standings_empty")}</p>
      ) : (
        <LadderStandingsTable
          rows={view.standings}
          names={names}
          showRests={rests}
          labels={{
            pos: t("col.pos"),
            player: t("col.player"),
            points: t("col.points"),
            diff: t("col.diff"),
            played: t("col.played"),
            wins: t("col.wins"),
            rests: t("col.rests"),
            court: t("col.court"),
          }}
        />
      )}
      <p className="mt-1 text-[11px] text-ink-500">{t("tiebreak_note")}</p>
    </section>
  );
}

function CourtCard({
  live,
  match,
  names,
  courts,
  showMovement,
  editable,
  resettable,
  swappable,
  candidates,
  tournamentId,
  onError,
}: {
  live: { overlays: Record<string, LiveOverlay>; labels: LiveStatusLabels; nowIso: string };
  match: LadderViewMatch;
  names: Record<string, string | null>;
  courts: number;
  showMovement: boolean;
  editable: boolean;
  resettable: boolean;
  swappable: boolean;
  candidates: Array<{ id: string; label: string }>;
  tournamentId: string;
  onError: (code: string) => void;
}) {
  const t = useTranslations("tournamentsOrganized.ladderRun");
  const router = useRouter();
  const [pending, startT] = useTransition();
  const [a, setA] = useState(match.sa != null ? String(match.sa) : "");
  const [b, setB] = useState(match.sb != null ? String(match.sb) : "");
  const storedOutcome = (
    LADDER_OUTCOMES.includes(match.outcome as LadderOutcome) ? match.outcome : "completed"
  ) as LadderOutcome;
  const [outcome, setOutcome] = useState<LadderOutcome>(storedOutcome);
  const [swapOpen, setSwapOpen] = useState(false);
  const [swapOut, setSwapOut] = useState("");
  const [swapIn, setSwapIn] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const played = match.sa != null && match.sb != null;
  const aWon = played && (match.winner_side ? match.winner_side === "p1" : match.sa! > match.sb!);
  const special = outcome !== "completed";
  const dirty =
    a !== (match.sa != null ? String(match.sa) : "") ||
    b !== (match.sb != null ? String(match.sb) : "") ||
    outcome !== storedOutcome;

  const pairName = (p: LadderPair) => p.map((id) => names[id] ?? "—").join(" / ");
  const move = (won: boolean): "up" | "down" | null =>
    !played || !showMovement
      ? null
      : won
        ? match.court > 1
          ? "up"
          : null
        : match.court < courts
          ? "down"
          : null;

  function save() {
    const ra = special && a === "" ? "0" : a;
    const rb = special && b === "" ? "0" : b;
    const pa = Number(ra);
    const pb = Number(rb);
    if (
      ra === "" ||
      rb === "" ||
      !Number.isInteger(pa) ||
      !Number.isInteger(pb) ||
      pa < 0 ||
      pb < 0
    ) {
      onError("ladder_score_invalid");
      return;
    }
    if (pa === pb && !special) {
      onError("ladder_tied_score");
      return;
    }
    startT(async () => {
      const r = await setMatchScore({
        match_id: match.id,
        outcome,
        sets: [{ p1: pa, p2: pb }],
      });
      if (!r.ok) onError(r.error);
      else router.refresh();
    });
  }

  function swap() {
    if (!swapOut || !swapIn) return;
    setNotice(null);
    startT(async () => {
      const r = await swapLadderPlayer({
        tournament_id: tournamentId,
        match_id: match.id,
        player_id: swapOut,
        replacement_id: swapIn,
      });
      if (!r.ok) {
        onError(r.error);
        router.refresh();
        return;
      }
      setSwapOpen(false);
      setSwapOut("");
      setSwapIn("");
      if (r.data.repeat) setNotice(t("swap.repeat_warning"));
      router.refresh();
    });
  }

  function reset() {
    if (!confirm(t("confirm_reset", { court: match.court }))) return;
    startT(async () => {
      const r = await resetMatchScore({ match_id: match.id });
      if (!r.ok) onError(r.error);
      else {
        setA("");
        setB("");
        router.refresh();
      }
    });
  }

  const row = (pair: LadderPair, value: string, set: (v: string) => void, won: boolean) => {
    const mv = move(won);
    return (
      <div className="flex items-center justify-between gap-2">
        <span
          className={cn(
            "min-w-0 text-sm leading-snug [overflow-wrap:anywhere]",
            played && won ? "font-bold text-ink-900" : "text-ink-700",
          )}
        >
          {pairName(pair)}
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {mv === "up" && <ArrowUp className="h-3.5 w-3.5 text-grass-600" aria-label={t("up")} />}
          {mv === "down" && (
            <ArrowDown className="h-3.5 w-3.5 text-clay-600" aria-label={t("down")} />
          )}
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={99}
            value={value}
            disabled={!editable || pending}
            onChange={(e) => set(e.target.value)}
            aria-label={t("points_for", { pair: pairName(pair) })}
            className="h-9 w-14 rounded-[10px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] text-center font-mono text-base font-bold tabular-nums outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200"
          />
        </span>
      </div>
    );
  };

  return (
    <li className="min-w-0 rounded-xl border border-ink-100/80 bg-white px-3 py-2">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-1">
        <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500">
          {t("court", { n: match.court })}
        </p>
        {played && special && (
          <span className="rounded-full bg-clay-50 px-2 py-0.5 text-[10px] font-semibold text-clay-700">
            {t(`outcome_badge.${storedOutcome}`)}
          </span>
        )}
        <LiveScoreStatus
          id={match.id}
          initial={live.overlays[match.id]}
          hasResult={played}
          nowIso={live.nowIso}
          labels={live.labels}
          variant="text"
          size="sm"
        />
        {match.repeat && (
          <span
            className="inline-flex items-center gap-1 rounded-full bg-sun-50 px-2 py-0.5 text-[10px] font-semibold text-sun-700"
            title={t("repeat_hint")}
          >
            <Repeat2 className="h-3 w-3" />
            {t("repeat_badge")}
          </span>
        )}
      </div>
      <div className="space-y-1.5">
        {row(match.a, a, setA, aWon)}
        {row(match.b, b, setB, played && !aWon)}
      </div>
      {notice && <p className="mt-1 text-[11px] font-semibold text-sun-700">{notice}</p>}
      {editable && (
        <label className="mt-2 flex items-center gap-1.5 text-[11px] text-ink-600">
          <span className="shrink-0">{t("outcome_label")}</span>
          <HelpTooltip term="ladder_outcomes" />
          <select
            value={outcome}
            disabled={pending}
            onChange={(e) => setOutcome(e.target.value as LadderOutcome)}
            className="h-8 min-w-0 flex-1 rounded-[10px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-1 text-[12px] text-ink-800"
          >
            {LADDER_OUTCOMES.map((o) => (
              <option key={o} value={o}>
                {t(`outcome.${o}`)}
              </option>
            ))}
          </select>
        </label>
      )}
      {swappable && swapOpen && (
        <div className="mt-2 space-y-1.5 rounded-lg border border-ink-100 bg-ink-50/40 p-2">
          <select
            value={swapOut}
            disabled={pending}
            onChange={(e) => setSwapOut(e.target.value)}
            aria-label={t("swap.out_label")}
            className="h-9 w-full rounded-[10px] border border-[rgba(20,60,30,0.12)] bg-white px-1 text-[13px]"
          >
            <option value="">{t("swap.out_label")}</option>
            {[...match.a, ...match.b].map((id) => (
              <option key={id} value={id}>
                {names[id] ?? "—"}
              </option>
            ))}
          </select>
          <select
            value={swapIn}
            disabled={pending}
            onChange={(e) => setSwapIn(e.target.value)}
            aria-label={t("swap.in_label")}
            className="h-9 w-full rounded-[10px] border border-[rgba(20,60,30,0.12)] bg-white px-1 text-[13px]"
          >
            <option value="">{t("swap.in_label")}</option>
            {candidates
              .filter((c) => c.id !== swapOut)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
          </select>
          <p className="text-[11px] text-ink-500">{t("swap.hint")}</p>
          <div className="flex justify-end gap-2">
            <button type="button" className={btnGhost} onClick={() => setSwapOpen(false)}>
              {t("swap.cancel")}
            </button>
            <button
              type="button"
              className={btnGhost}
              disabled={pending || !swapOut || !swapIn}
              onClick={swap}
            >
              {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {t("swap.apply")}
            </button>
          </div>
        </div>
      )}
      {editable && (
        <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
          {swappable && !swapOpen && (
            <button type="button" className={btnGhost} onClick={() => setSwapOpen(true)}>
              <ArrowLeftRight className="h-3.5 w-3.5" />
              {t("swap.open")}
            </button>
          )}
          {!played && (
            <Link href={`/m/live/${match.id}` as never} className={cn(btnGhost, "mr-auto")}>
              <Radio className="h-3.5 w-3.5" />
              {t("live")}
            </Link>
          )}
          {played && resettable && (
            <button type="button" className={btnGhost} disabled={pending} onClick={reset}>
              <RotateCcw className="h-3.5 w-3.5" />
              {t("reset")}
            </button>
          )}
          {(dirty || !played) && (
            <button
              type="button"
              className={btnGhost}
              disabled={pending || (!special && (a === "" || b === ""))}
              onClick={save}
            >
              {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {t("save")}
            </button>
          )}
        </div>
      )}
    </li>
  );
}
