import { getTranslations } from "next-intl/server";
import {
  CalendarDays,
  ChevronDown,
  ExternalLink,
  MapPin,
  Trophy,
  UserRound,
  Users,
} from "lucide-react";
import { Link } from "@/i18n/routing";
import { HelpTooltip } from "@/components/help/help-tooltip";
import { MatchScoreTiles } from "@/components/domain/match-score";
import { LiveBadge } from "@/components/match/live-badge";
import { LiveScoresProvider } from "@/components/match/live-score-provider";
import { LiveScoreStatus, type LiveStatusLabels } from "@/components/match/live-score-status";
import { PlayerEloDeltas, type PlayerEloDeltaLabels } from "@/components/match/elo-delta-badge";
import {
  lookupEloBefore,
  lookupEloDelta,
  ratedExternalMatchIds,
  type EloDeltaMap,
} from "@/lib/matches/elo-delta";
import { loadEloDeltas, loadLtEloDeltas } from "@/lib/matches/elo-delta-query";
import { isLiveAt } from "@/lib/matches/live";
import { loadLiveOverlays } from "@/lib/matches/live-score-query";
import type { LiveOverlay } from "@/lib/validators/live-score";
import { BracketBoard } from "@/components/domain/bracket-board";
import { getBracketBoardLabels } from "@/components/domain/bracket-board-labels";
import { groupExternalMatchesByRound, roundOfSize } from "@/lib/external-tournaments/rounds";
import { buildLtBracket } from "@/lib/external-tournaments/bracket";
import {
  fillPendingSlots,
  type BoardColumn,
  type BoardData,
  type BoardEntrant,
  type BoardMatch,
} from "@/lib/brackets/board";
import type {
  ExternalTournamentDetail,
  ExternalTournamentPlayer,
} from "@/lib/external-tournaments/queries";
import type { ExternalMatchRow } from "@/lib/validators/external-tournaments";

const LT_GRADIENT = "linear-gradient(150deg,#0B132B 0%,#1C2541 55%,#3A506B 100%)";
const LT_HOME = "https://www.ligatennisa.com";

type Variant = "web" | "mobile";
type T = Awaited<ReturnType<typeof getTranslations<"externalTournaments">>>;

/** The league's Elo change (any player) and ours (linked players) in one LT match. */
type MatchDeltas = {
  matchId: string;
  league: EloDeltaMap;
  ours: EloDeltaMap;
  labels: PlayerEloDeltaLabels;
};

/** Linked players open their PlayTennis profile, the rest our mirror card of the LT player. */
export function ltPlayerHref(p: Pick<ExternalTournamentPlayer, "external_id" | "our_player_id">) {
  return p.our_player_id ? `/players/${p.our_player_id}` : `/players/lt/${p.external_id}`;
}

function PlayerLinks({
  ids,
  players,
  t,
  deltas,
  className,
}: {
  ids: Array<string | null>;
  players: Record<string, ExternalTournamentPlayer>;
  t: T;
  deltas?: MatchDeltas;
  className?: string;
}) {
  const list = ids
    .map((id) => (id ? players[id] : undefined))
    .filter((p): p is ExternalTournamentPlayer => Boolean(p));
  if (list.length === 0) return <span className="text-ink-400">—</span>;
  return (
    <span className={`inline-flex min-w-0 flex-wrap items-center gap-x-1 ${className ?? ""}`}>
      {list.map((p, i) => (
        <span key={p.id} className="inline-flex min-w-0 items-center gap-1">
          {i > 0 ? <span className="text-ink-300">/</span> : null}
          <Link
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            href={ltPlayerHref(p) as any}
            title={t("detail.player_card", { name: p.display_name })}
            className="truncate underline-offset-2 hover:text-[#3B5BDB] hover:underline"
          >
            {p.display_name}
          </Link>
          {deltas ? (
            <PlayerEloDeltas
              league={lookupEloDelta(deltas.league, deltas.matchId, p.external_id)}
              leagueBefore={lookupEloBefore(deltas.league, deltas.matchId, p.external_id)}
              ours={lookupEloDelta(deltas.ours, deltas.matchId, p.our_player_id)}
              oursBefore={lookupEloBefore(deltas.ours, deltas.matchId, p.our_player_id)}
              isLt
              labels={deltas.labels}
            />
          ) : null}
          {p.our_player_id ? (
            <Link
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              href={`/players/${p.our_player_id}` as any}
              aria-label={t("detail.our_profile")}
              title={t("detail.our_profile")}
              className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full bg-grass-100 text-grass-700 hover:bg-grass-200"
            >
              <UserRound className="h-[11px] w-[11px]" strokeWidth={2.4} />
            </Link>
          ) : null}
        </span>
      ))}
    </span>
  );
}

function MatchCard({
  match,
  players,
  t,
  timeFmt,
  mobile,
  eloDeltas,
  now,
  liveLabel,
  liveScore,
}: {
  match: ExternalMatchRow;
  players: Record<string, ExternalTournamentPlayer>;
  t: T;
  timeFmt: Intl.DateTimeFormat;
  mobile: boolean;
  eloDeltas: Omit<MatchDeltas, "matchId">;
  now: Date;
  liveLabel: string;
  liveScore: { labels: LiveStatusLabels; overlays: Record<string, LiveOverlay> };
}) {
  const deltas: MatchDeltas = { matchId: match.id, ...eloDeltas };
  const sides = [
    { n: 1 as const, ids: [match.side1_player1_id, match.side1_player2_id] },
    { n: 2 as const, ids: [match.side2_player1_id, match.side2_player2_id] },
  ];
  const score = match.score;
  const live = isLtMatchLive(match, now);
  return (
    <li
      className={`list-none rounded-[14px] border bg-white shadow-[0_1px_2px_rgba(20,60,30,0.05)] ${
        live ? "border-clay-200" : "border-[rgba(20,60,30,0.08)]"
      } ${mobile ? "px-3 py-2.5" : "px-4 py-3"}`}
    >
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          {sides.map((side) => {
            const won = match.winner_side === side.n;
            const lost = match.winner_side != null && !won;
            return (
              <div
                key={side.n}
                className={`flex min-w-0 items-center gap-1.5 ${mobile ? "text-[13px]" : "text-[14px]"} ${
                  won ? "font-extrabold text-ink-900" : lost ? "text-ink-500" : "text-ink-800"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${won ? "bg-grass-600" : "bg-transparent"}`}
                  aria-hidden
                />
                <PlayerLinks ids={side.ids} players={players} t={t} deltas={deltas} />
              </div>
            );
          })}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {score && score.sets.length > 0 ? (
            <MatchScoreTiles sets={score.sets} size={mobile ? "sm" : "md"} />
          ) : null}
          {score?.walkover ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-ink-100 px-2 py-0.5 text-[10.5px] font-bold text-ink-600">
              {t("detail.walkover")}
              <HelpTooltip term="walkover" />
            </span>
          ) : null}
          {score?.retired ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-ink-100 px-2 py-0.5 text-[10.5px] font-bold text-ink-600">
              {t("detail.retired")}
              <HelpTooltip term="retired" />
            </span>
          ) : null}
          {ltHasResult(match) ? (
            !score ? (
              <span className="text-[11px] font-semibold text-ink-400">
                {match.score_text ?? t("detail.no_score")}
              </span>
            ) : null
          ) : (
            <LiveScoreStatus
              id={match.id}
              initial={liveScore.overlays[match.id]}
              hasResult={false}
              nowIso={now.toISOString()}
              labels={liveScore.labels}
              size={mobile ? "sm" : "md"}
              fallback={
                live ? (
                  <LiveBadge label={liveLabel} />
                ) : (
                  <span className="text-[11px] font-semibold text-ink-400">
                    {match.score_text ?? t("detail.no_score")}
                  </span>
                )
              }
            />
          )}
        </div>
      </div>
      {match.played_at ? (
        <p
          className={`mt-1.5 pl-3 text-[11px] font-semibold tabular-nums ${live ? "text-clay-600" : "text-ink-400"}`}
        >
          {timeFmt.format(new Date(match.played_at))}
        </p>
      ) : null}
    </li>
  );
}

/** League Elo at match time for bracket names (attributed matches only). */
type BoardRatings = { league: EloDeltaMap; title: string };

function toBoardEntrants(
  ids: Array<string | null>,
  players: Record<string, ExternalTournamentPlayer>,
  matchId?: string,
  ratings?: BoardRatings,
): BoardEntrant[] {
  return ids
    .map((id) => (id ? players[id] : undefined))
    .filter((p): p is ExternalTournamentPlayer => Boolean(p))
    .map((p) => ({
      name: p.display_name,
      href: ltPlayerHref(p),
      external: false,
      badgeHref: p.our_player_id ? `/players/${p.our_player_id}` : null,
      elo: ratings && matchId ? lookupEloBefore(ratings.league, matchId, p.external_id) : null,
      eloTitle: ratings?.title,
    }));
}

function ltHasResult(m: ExternalMatchRow): boolean {
  return (
    m.winner_side != null ||
    (m.score != null && (m.score.sets.length > 0 || m.score.walkover || m.score.retired))
  );
}

/** «Играют»: the slot time has passed and the league has no result yet. */
function isLtMatchLive(m: ExternalMatchRow, now: Date): boolean {
  return isLiveAt(m.played_at, { hasResult: ltHasResult(m) }, now);
}

function toBoardMatch(
  m: ExternalMatchRow,
  players: Record<string, ExternalTournamentPlayer>,
  now: Date,
  ratings: BoardRatings,
  liveScores: Record<string, LiveOverlay>,
): BoardMatch {
  const side = (n: 1 | 2) => ({
    entrants: toBoardEntrants(
      n === 1 ? [m.side1_player1_id, m.side1_player2_id] : [m.side2_player1_id, m.side2_player2_id],
      players,
      m.id,
      ratings,
    ),
    placeholder: "tbd" as const,
    winner: m.winner_side === n,
  });
  return {
    id: m.id,
    sides: [side(1), side(2)],
    sets: m.score?.sets ?? [],
    decided: m.winner_side != null,
    walkover: m.score?.walkover ?? false,
    retired: m.score?.retired ?? false,
    note: m.score ? null : m.score_text,
    pending: false,
    live: isLtMatchLive(m, now),
    liveScore: liveScores[m.id] ?? null,
  };
}

/**
 * Results page of a Liga Tennisa tournament (/tournaments/lt/[externalId]
 * and the /m twin). The tournament title links to ligatennisa.com; player
 * names open our LT player card (/players/lt/[id]) or, for players who
 * connected their LT account (external_ratings), their PlayTennis profile.
 */
export async function ExternalTournamentDetailView({
  detail,
  locale,
  variant,
}: {
  detail: ExternalTournamentDetail;
  locale: string;
  variant: Variant;
}) {
  const t = await getTranslations("externalTournaments");
  const tFeed = await getTranslations("matchFeed");
  const mobile = variant === "mobile";
  const { tournament: row, matches, players } = detail;
  const ratedIds = ratedExternalMatchIds(matches);
  const [ours, league, liveOverlays] = await Promise.all([
    loadEloDeltas([], ratedIds),
    loadLtEloDeltas(ratedIds),
    loadLiveOverlays(matches.filter((m) => !ltHasResult(m)).map((m) => m.id)),
  ]);
  const eloDeltas: Omit<MatchDeltas, "matchId"> = {
    ours,
    league,
    labels: {
      pt: {
        aria: (delta) => tFeed("card.pt_elo_delta_aria", { delta }),
        hint: tFeed("card.elo_delta_hint"),
        atMatch: (before, after) => tFeed("card.elo_at_match", { before, after }),
      },
      lt: {
        aria: (delta) => tFeed("card.lt_elo_delta_aria", { delta }),
        hint: tFeed("card.lt_elo_delta_hint"),
        atMatch: (before, after) => tFeed("card.lt_elo_at_match", { before, after }),
      },
      ptShort: tFeed("card.pt_short"),
    },
  };
  const boardRatings: BoardRatings = { league, title: tFeed("card.lt_at_match_short") };
  const lt = row.registration_url;
  const now = new Date();
  const liveLabel = tFeed("badge.live");
  const liveScore = {
    labels: {
      live: liveLabel,
      finished: tFeed("live_score.finished_lt"),
      scoreAria: tFeed.raw("live_score.aria") as string,
    },
    overlays: liveOverlays,
  };

  const dayFmt = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Europe/Minsk",
  });
  const timeFmt = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Minsk",
  });
  const toDate = (iso: string) => new Date(`${iso}T12:00:00Z`);
  const dates =
    row.ends_on && row.ends_on !== row.starts_on
      ? dayFmt.formatRange(toDate(row.starts_on), toDate(row.ends_on))
      : dayFmt.format(toDate(row.starts_on));
  const place = [row.venue, row.city].filter(Boolean).join(" · ") || t("place_tba");

  const statusLabel =
    row.status === "registration"
      ? t("status_open")
      : row.status === "in_progress"
        ? t("status_live")
        : t("status_finished");
  const statusCls =
    row.status === "registration"
      ? "bg-grass-500 text-white"
      : row.status === "in_progress"
        ? "bg-ball-500 text-[#0B132B]"
        : "bg-white/15 text-white";

  const final = matches.find((m) => m.round === "final" && m.winner_side != null);
  const winnerIds = final
    ? final.winner_side === 1
      ? [final.side1_player1_id, final.side1_player2_id]
      : [final.side2_player1_id, final.side2_player2_id]
    : null;
  const finalistIds = final
    ? final.winner_side === 1
      ? [final.side2_player1_id, final.side2_player2_id]
      : [final.side1_player1_id, final.side1_player2_id]
    : null;

  const rounds = groupExternalMatchesByRound(matches);
  const roundLabel = (round: string) => {
    const size = roundOfSize(round);
    if (size) return t("detail.rounds.round_of", { n: size / 2, size });
    return t(`detail.rounds.${round}` as "detail.rounds.final");
  };

  const bracket = buildLtBracket(matches);
  const boardCopy = await getBracketBoardLabels();
  let board: BoardData | null = null;
  if (bracket) {
    const columns: BoardColumn[] = [];
    if (bracket.qualification) {
      columns.push({
        key: "qualification",
        title: roundLabel("qualification"),
        short: boardCopy.shortQualification,
        kind: "qualification",
        slots: bracket.qualification.map((m) =>
          m ? toBoardMatch(m, players, now, boardRatings, liveOverlays) : null,
        ),
      });
    }
    for (const r of bracket.rounds) {
      const size = roundOfSize(r.round);
      columns.push({
        key: r.round,
        title: roundLabel(r.round),
        short: size
          ? boardCopy.shortRoundOf(size)
          : boardCopy.short[r.round as "final" | "semifinal" | "quarterfinal"],
        kind: "main",
        slots: r.slots.map((m) =>
          m ? toBoardMatch(m, players, now, boardRatings, liveOverlays) : null,
        ),
      });
    }
    board = {
      columns: fillPendingSlots(columns),
      thirdPlace: bracket.thirdPlace
        ? toBoardMatch(bracket.thirdPlace, players, now, boardRatings, liveOverlays)
        : null,
      champion: winnerIds ? toBoardEntrants(winnerIds, players) : null,
      nowIso: now.toISOString(),
    };
  }
  const hasWalkover = matches.some((m) => m.score?.walkover);
  const hasRetired = matches.some((m) => m.score?.retired);

  const cardRadius = mobile ? "rounded-[20px]" : "rounded-xl2";

  const roundList = (
    <LiveScoresProvider initial={liveOverlays}>
      <section className={mobile ? "space-y-4" : "space-y-6"}>
        {rounds.map(({ round, matches: list }) => (
          <div key={round}>
            <h2
              className={`mb-2.5 flex items-baseline gap-2 font-display font-extrabold text-grass-900 ${
                mobile ? "text-[14px]" : "text-[17px]"
              }`}
            >
              {roundLabel(round)}
              <span className="font-mono text-xs font-bold tabular-nums text-ink-400">
                ·&nbsp;{list.length}
              </span>
            </h2>
            <ul className={mobile ? "space-y-2" : "grid grid-cols-1 gap-2.5 lg:grid-cols-2"}>
              {list.map((m) => (
                <MatchCard
                  key={m.id}
                  match={m}
                  players={players}
                  t={t}
                  timeFmt={timeFmt}
                  mobile={mobile}
                  eloDeltas={eloDeltas}
                  now={now}
                  liveLabel={liveLabel}
                  liveScore={liveScore}
                />
              ))}
            </ul>
          </div>
        ))}
      </section>
    </LiveScoresProvider>
  );

  return (
    <div className={mobile ? "space-y-4" : "space-y-6"}>
      <header
        className={`relative overflow-hidden text-white shadow-[0_10px_24px_rgba(11,19,43,0.22)] ${cardRadius} ${
          mobile ? "p-4" : "p-6 md:p-8"
        }`}
        style={{ background: LT_GRADIENT }}
      >
        <div className="flex items-start justify-between gap-3">
          {row.image_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={row.image_url}
              alt=""
              className={`${mobile ? "h-[52px] w-[52px]" : "h-16 w-16"} shrink-0 rounded-[14px] border-2 border-white/55 bg-white/95 object-contain`}
            />
          ) : (
            <span
              className={`${mobile ? "h-[52px] w-[52px] text-[15px]" : "h-16 w-16 text-[18px]"} grid shrink-0 place-items-center rounded-[14px] border-2 border-white/55 bg-white/10 font-display font-extrabold`}
              aria-hidden
            >
              LT
            </span>
          )}
          <div className="flex flex-col items-end gap-1.5">
            <span
              className={`rounded-full px-[10px] py-[5px] text-[10.5px] font-extrabold leading-none ${statusCls}`}
            >
              {statusLabel}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-[9px] py-[4px] text-[10px] font-bold uppercase leading-none tracking-wide text-white/90">
              {t("badge")}
            </span>
          </div>
        </div>

        <h1
          className={`font-display font-extrabold leading-[1.12] tracking-[-0.4px] ${
            mobile ? "mt-3 text-[22px]" : "mt-5 text-[28px] md:text-[34px]"
          }`}
        >
          <a
            href={lt}
            target="_blank"
            rel="noopener noreferrer"
            title={t("detail.open_on_lt")}
            className="underline-offset-4 hover:underline"
          >
            {row.name}
            <ExternalLink
              className={`ml-1.5 inline-block align-baseline text-white/70 ${mobile ? "h-4 w-4" : "h-5 w-5"}`}
              strokeWidth={2.2}
              aria-hidden
            />
          </a>
        </h1>

        <div
          className={`mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-semibold text-white/85 ${
            mobile ? "text-[12px]" : "text-[13.5px]"
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            <CalendarDays className="h-[14px] w-[14px] shrink-0" strokeWidth={2} />
            <span className="tabular-nums">{dates}</span>
          </span>
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <MapPin className="h-[14px] w-[14px] shrink-0" strokeWidth={2} />
            <span>{place}</span>
          </span>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {row.category ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-black/30 px-[9px] py-[5px] text-[10.5px] font-bold leading-none text-white/90">
              {row.category}
              <HelpTooltip term="lt_tier" />
            </span>
          ) : null}
          {row.discipline ? (
            <span className="rounded-full bg-black/30 px-[9px] py-[5px] text-[10.5px] font-bold leading-none text-white/90">
              {t(`discipline_${row.discipline}`)}
            </span>
          ) : null}
          {row.participants_count != null ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-black/30 px-[9px] py-[5px] text-[10.5px] font-bold tabular-nums leading-none text-white/90">
              <Users className="h-[11px] w-[11px]" strokeWidth={2.2} />
              {t("participants", { count: row.participants_count })}
            </span>
          ) : null}
          {matches.length > 0 ? (
            <span className="rounded-full bg-black/30 px-[9px] py-[5px] text-[10.5px] font-bold tabular-nums leading-none text-white/90">
              {t("matches_count", { count: matches.length })}
            </span>
          ) : null}
        </div>

        <a
          href={lt}
          target="_blank"
          rel="noopener noreferrer"
          className={`mt-4 inline-flex items-center gap-1.5 rounded-full bg-white font-bold text-[#0B132B] transition-opacity hover:opacity-90 ${
            mobile ? "px-3.5 py-2 text-[12px]" : "px-4 py-2 text-[13px]"
          }`}
        >
          {row.status === "registration" ? t("detail.register_on_lt") : t("detail.open_on_lt")}
          <ExternalLink className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden />
        </a>
      </header>

      {row.winner_name ? (
        <section
          className={`border border-[rgba(20,60,30,0.08)] bg-white ${cardRadius} ${mobile ? "p-4" : "p-5"}`}
        >
          <h2 className="mb-3 font-display text-[15px] font-extrabold text-grass-900">
            {t("detail.results_title")}
          </h2>
          <dl className="space-y-2">
            <div className="flex items-start gap-2.5">
              <dt className="inline-flex w-[110px] shrink-0 items-center gap-1.5 text-[12.5px] font-bold text-ink-500">
                <Trophy className="h-4 w-4 text-ball-600" strokeWidth={2.2} aria-hidden />
                {t("detail.winner")}
              </dt>
              <dd className="min-w-0 text-[14px] font-extrabold text-ink-900">
                {winnerIds ? (
                  <PlayerLinks ids={winnerIds} players={players} t={t} />
                ) : (
                  row.winner_name
                )}
              </dd>
            </div>
            {finalistIds ? (
              <div className="flex items-start gap-2.5">
                <dt className="w-[110px] shrink-0 pl-[22px] text-[12.5px] font-bold text-ink-500">
                  {t("detail.finalist")}
                </dt>
                <dd className="min-w-0 text-[14px] font-semibold text-ink-800">
                  <PlayerLinks ids={finalistIds} players={players} t={t} />
                </dd>
              </div>
            ) : null}
          </dl>
        </section>
      ) : null}

      {rounds.length === 0 ? (
        <div
          className={`border border-dashed border-[rgba(20,60,30,0.15)] bg-white/60 text-center ${cardRadius} ${
            mobile ? "p-5" : "p-8"
          }`}
        >
          <p className="font-display text-[15px] font-extrabold text-ink-900">
            {row.status === "registration"
              ? t("detail.empty_registration_title")
              : t("detail.empty_results_title")}
          </p>
          <p className="mx-auto mt-1 max-w-[460px] text-[13px] leading-snug text-ink-500">
            {row.status === "registration"
              ? t("detail.empty_registration_body")
              : t("detail.empty_results_body")}
          </p>
          <a
            href={lt}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 inline-flex h-10 items-center gap-1.5 rounded-[14px] bg-pt-primary px-5 font-display text-[13px] font-extrabold text-white"
          >
            {row.status === "registration" ? t("detail.register_on_lt") : t("detail.empty_cta")}
            <ExternalLink className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden />
          </a>
        </div>
      ) : board && bracket ? (
        <>
          <section
            className={`border border-[rgba(20,60,30,0.08)] bg-white ${cardRadius} ${
              mobile ? "p-3.5" : "p-5 md:p-6"
            }`}
          >
            <h2
              className={`font-display font-extrabold text-grass-900 ${mobile ? "text-[16px]" : "text-[20px]"}`}
            >
              {t("detail.bracket_title")}
            </h2>
            <p
              className={`mb-4 mt-1 leading-snug text-ink-500 ${mobile ? "text-[12px]" : "text-[13px]"}`}
            >
              {t("detail.bracket_hint")}
            </p>
            {bracket.looseQualification.length > 0 && (
              <div className="mb-5">
                <h3 className="mb-2 text-[11px] font-extrabold uppercase tracking-[0.08em] text-clay-700">
                  {t("detail.loose_qualification")}
                </h3>
                <ul className={mobile ? "space-y-2" : "grid grid-cols-1 gap-2.5 lg:grid-cols-2"}>
                  {bracket.looseQualification.map((m) => (
                    <MatchCard
                      key={m.id}
                      match={m}
                      players={players}
                      t={t}
                      timeFmt={timeFmt}
                      mobile={mobile}
                      eloDeltas={eloDeltas}
                      now={now}
                      liveLabel={liveLabel}
                      liveScore={liveScore}
                    />
                  ))}
                </ul>
              </div>
            )}
            <BracketBoard
              data={board}
              labels={{ ...boardCopy.labels, live_finished: liveScore.labels.finished }}
              size={variant}
            />
            {hasWalkover || hasRetired ? (
              <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] font-semibold text-ink-500">
                {hasWalkover ? (
                  <span className="inline-flex items-center gap-1">
                    {t("detail.legend_walkover")}
                    <HelpTooltip term="walkover" />
                  </span>
                ) : null}
                {hasRetired ? (
                  <span className="inline-flex items-center gap-1">
                    {t("detail.legend_retired")}
                    <HelpTooltip term="retired" />
                  </span>
                ) : null}
              </p>
            ) : null}
          </section>

          <details
            className={`group border border-[rgba(20,60,30,0.08)] bg-white/70 ${cardRadius} ${
              mobile ? "p-3.5" : "p-5"
            }`}
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-display text-[15px] font-extrabold text-grass-900 [&::-webkit-details-marker]:hidden">
              <span>
                {t("detail.all_matches")}
                <span className="ml-2 font-mono text-xs font-bold tabular-nums text-ink-400">
                  ·&nbsp;{matches.length}
                </span>
              </span>
              <ChevronDown
                className="h-4 w-4 shrink-0 text-ink-400 transition-transform group-open:rotate-180"
                strokeWidth={2.4}
                aria-hidden
              />
            </summary>
            <div className="mt-4">{roundList}</div>
          </details>
        </>
      ) : (
        roundList
      )}

      <footer
        className={`border border-[rgba(20,60,30,0.08)] bg-white/70 text-ink-600 ${cardRadius} ${
          mobile ? "p-4 text-[12px]" : "p-5 text-[13px]"
        }`}
      >
        <p className="font-bold text-ink-800">
          <a
            href={LT_HOME}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 hover:text-[#3B5BDB] hover:underline"
          >
            {t("detail.source")}
            <ExternalLink className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden />
          </a>
          <HelpTooltip term="liga_tennisa" />
        </p>
        <p className="mt-1 leading-snug">{t("detail.source_note")}</p>
      </footer>
    </div>
  );
}
