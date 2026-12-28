"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ChevronDown } from "lucide-react";
import { EmptyState } from "@/components/help/empty-state";
import { LiveScoresProvider } from "@/components/match/live-score-provider";
import { LiveScoreStatus, type LiveStatusLabels } from "@/components/match/live-score-status";
import type { LiveOverlay } from "@/lib/matches/live-score";
import type { CourtBoard } from "@/lib/tournaments/run-steps";
import type { MatchRules } from "@/lib/tournaments/schema";
import type { MatchRow } from "../actions";
import { MatchCard, type BracketCopy } from "./bracket-section";
import { StepButton } from "./run-board";

export type NowBoardProps = {
  board: CourtBoard;
  matches: MatchRow[];
  /** «Группа A · раунд 2», «Полуфинал», plus the time when one is set. */
  context: Record<string, string>;
  overlays: Record<string, LiveOverlay>;
  liveLabels: LiveStatusLabels;
  nowIso: string;
  copy: BracketCopy;
  matchRules: MatchRules;
  /** Every group match is played: the playoff has to be drawn next. */
  readyForPlayoff: boolean;
  drawLabel: string;
};

/** «Счёт» step of every format except Mexicano: who plays now, who is next. */
export function NowBoard(props: NowBoardProps) {
  const { board, matches, context, overlays, liveLabels, nowIso, copy, matchRules } = props;
  const t = useTranslations("tournamentManage.now");
  const router = useRouter();
  const [pending, startT] = useTransition();
  const [editingId, setEditingId] = useState<string | null>(null);
  const byId = new Map(matches.map((m) => [m.id, m]));

  if (matches.length === 0) {
    return (
      <EmptyState
        title={t("empty_title")}
        description={t("empty_body")}
        action={<StepButton step="draw">{t("to_draw", { step: props.drawLabel })}</StepButton>}
      />
    );
  }

  const cards = (ids: string[], primary: boolean) => (
    <ul className="grid gap-2 md:grid-cols-2">
      {ids.map((id) => {
        const match = byId.get(id);
        if (!match) return null;
        return (
          <li key={id} className="min-w-0">
            <div className="mb-1 flex min-h-5 items-center justify-between gap-2 px-1">
              <span className="min-w-0 truncate text-[11px] font-semibold text-ink-600">
                {context[id]}
              </span>
              <LiveScoreStatus
                id={id}
                initial={overlays[id]}
                hasResult={match.outcome !== "pending"}
                nowIso={nowIso}
                labels={liveLabels}
                variant="text"
                size="sm"
              />
            </div>
            <MatchCard
              match={match}
              copy={copy}
              matchRules={matchRules}
              editingId={editingId}
              setEditingId={setEditingId}
              onSaved={() => router.refresh()}
              pending={pending}
              startT={startT}
              primaryScore={primary}
            />
          </li>
        );
      })}
    </ul>
  );
  const shutter = (title: string, ids: string[]) =>
    ids.length > 0 && (
      <details className="group/more rounded-xl2 border border-ink-100 bg-white p-4 shadow-card">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-ink-900 [&::-webkit-details-marker]:hidden">
          <span className="tabular-nums">{title}</span>
          <ChevronDown className="h-4 w-4 shrink-0 text-ink-400 transition-transform group-open/more:rotate-180" />
        </summary>
        <div className="mt-3">{cards(ids, false)}</div>
      </details>
    );

  const idle = board.now.length === 0 && board.next.length === 0 && board.later.length === 0;
  return (
    <LiveScoresProvider initial={overlays}>
      <div className="space-y-4">
        <section className="space-y-4 rounded-xl2 border border-ink-100 bg-white p-4 shadow-card sm:p-5">
          <h2 className="font-display text-lg font-semibold text-ink-900">{t("title")}</h2>
          {props.readyForPlayoff ? (
            <EmptyState
              title={t("groups_done_title")}
              description={t("groups_done_body")}
              action={<StepButton step="draw">{t("to_playoff")}</StepButton>}
            />
          ) : idle ? (
            <EmptyState
              title={t("all_played_title")}
              description={t("all_played_body")}
              action={<StepButton step="results">{t("to_results")}</StepButton>}
            />
          ) : (
            <>
              {board.now.length > 0 && cards(board.now, true)}
              {board.next.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold text-ink-800">
                    {board.now.length > 0 ? t("next") : t("next_only")}
                  </h3>
                  {cards(board.next, true)}
                </div>
              )}
              {board.waiting > 0 && (
                <p className="text-xs tabular-nums text-ink-500">
                  {t("waiting", { n: board.waiting })}
                </p>
              )}
            </>
          )}
        </section>
        {shutter(t("later", { n: board.later.length }), board.later)}
        {shutter(t("played", { n: board.played.length }), board.played)}
      </div>
    </LiveScoresProvider>
  );
}
