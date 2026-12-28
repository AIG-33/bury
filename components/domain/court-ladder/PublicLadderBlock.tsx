import { getTranslations } from "next-intl/server";
import { HelpTooltip } from "@/components/help/help-tooltip";
import { loadLiveOverlays } from "@/lib/matches/live-score-query";
import type { PublicLadder } from "@/app/[locale]/tournaments/actions";
import { LadderRounds } from "./LadderRounds";
import { LadderStandingsTable } from "./LadderStandingsTable";

/**
 * Public court-ladder block (web + /m): standings first, then the rounds by
 * court with live scores. Needs a <LiveScoresProvider> ancestor.
 */
export async function PublicLadderBlock({
  ladder,
  compact = false,
}: {
  ladder: PublicLadder;
  compact?: boolean;
}) {
  const t = await getTranslations("tournamentsPublic.ladder");
  const tFeed = await getTranslations("matchFeed");
  const { view, names, settings } = ladder;
  const pendingIds = view.rounds.flatMap((r) =>
    r.matches.filter((m) => m.sa == null).map((m) => m.id),
  );
  const liveOverlays = await loadLiveOverlays(pendingIds, "viewer");
  const hasRests = view.rounds.some((r) => r.rest.length > 0);
  const generated = view.rounds.at(-1)?.round ?? 0;

  return (
    <div className="space-y-5">
      <p className="flex flex-wrap items-center gap-1 text-xs text-ink-600">
        <span className="font-semibold text-ink-800">{t("format_line")}</span>
        <HelpTooltip term="court_ladder" />
        <span className="tabular-nums">
          ·{" "}
          {t("progress", {
            done: generated,
            total: view.roundsTotal,
            minutes: settings.match_minutes,
            courts: settings.courts,
          })}
        </span>
        <span className="inline-flex items-center gap-1">
          · {t(`scoring.${settings.scoring}`)}
          {settings.scoring === "points" && <HelpTooltip term="open_tiebreak" />}
        </span>
      </p>

      <section>
        <h3 className="mb-2 flex items-center gap-1 font-display text-[15px] font-bold text-ink-900">
          {t("standings_title")}
          {hasRests && <HelpTooltip term="ladder_rest_points" />}
        </h3>
        <LadderStandingsTable
          rows={view.standings}
          names={names}
          showRests={hasRests}
          compact={compact}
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
        <p className="mt-1 text-[11px] text-ink-500">{t("tiebreak_note")}</p>
      </section>

      <section>
        <h3 className="mb-2 font-display text-[15px] font-bold text-ink-900">
          {t("rounds_title")}
        </h3>
        <LadderRounds
          rounds={view.rounds}
          names={names}
          liveOverlays={liveOverlays}
          nowIso={new Date().toISOString()}
          showMovement={!hasRests}
          labels={{
            round: (n) => t("round", { n }),
            court: (n) => t("court", { n }),
            rest: t("rest"),
            up: t("up"),
            down: t("down"),
            pending: t("pending"),
            live: {
              live: tFeed("badge.live"),
              finished: tFeed("live_score.finished_tournament"),
              scoreAria: tFeed.raw("live_score.aria") as string,
            },
          }}
        />
      </section>
    </div>
  );
}
