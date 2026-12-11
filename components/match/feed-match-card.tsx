import type { useTranslations } from "next-intl";
import { CalendarClock, MapPin, Trophy, Users } from "lucide-react";
import { Link } from "@/i18n/routing";
import { HelpTooltip } from "@/components/help/help-tooltip";
import { MatchScoreTiles } from "@/components/domain/match-score";
import { PlayerEloDeltas, type PlayerEloDeltaLabels } from "@/components/match/elo-delta-badge";
import { LiveBadge } from "@/components/match/live-badge";
import { LiveScoreStatus, type LiveStatusLabels } from "@/components/match/live-score-status";
import { TennisBall } from "@/components/icons/tennis-ball";
import { FallbackImg } from "@/components/ui/fallback-img";
import { avatarSrc } from "@/lib/external-tournaments/lt-avatar";
import { roundOfSize } from "@/lib/external-tournaments/rounds";
import {
  feedPlayerHref,
  playerInitials,
  type FeedMatch,
  type FeedPlayer,
} from "@/lib/matches/feed";
import { feedMatchPhase } from "@/lib/matches/live";

export type MatchFeedT = ReturnType<typeof useTranslations<"matchFeed">>;

const LT_INK = "#1C2541";

export function feedRoundLabel(
  m: Pick<FeedMatch, "roundCode" | "source">,
  t: MatchFeedT,
): string | null {
  const code = m.roundCode;
  if (!code) return null;
  if (code === "group")
    return m.source === "liga_tennisa" ? t("rounds.group_lt") : t("rounds.group");
  const size = roundOfSize(code);
  if (size) return t("rounds.round_of", { n: size / 2, size });
  if (["final", "third_place", "semifinal", "quarterfinal", "qualification"].includes(code)) {
    return t(`rounds.${code}` as "rounds.final");
  }
  return null;
}

export function SourceBadge({ source, t }: { source: FeedMatch["source"]; t: MatchFeedT }) {
  if (source === "liga_tennisa") {
    return (
      <span
        className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-[3px] text-[10.5px] font-bold leading-none text-white"
        style={{ background: LT_INK }}
      >
        <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-[#7FA7FF]" />
        {t("badge.liga_tennisa")}
      </span>
    );
  }
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-grass-50 px-2 py-[3px] text-[10.5px] font-bold leading-none text-grass-800 ring-1 ring-grass-200">
      <TennisBall className="h-3 w-3 text-ball-500" />
      {t("badge.playtennis")}
    </span>
  );
}

function Avatar({ p, winner, size }: { p: FeedPlayer; winner: boolean; size: number }) {
  const ring = winner ? "ring-grass-400" : "ring-white";
  const initials = (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-full font-display font-bold ring-2 ${ring} ${
        winner
          ? "bg-grass-100 text-grass-900"
          : p.ourId
            ? "bg-ink-100 text-ink-700"
            : "bg-[#E8ECF6] text-[#3A4A7A]"
      }`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}
    >
      {playerInitials(p.name)}
    </span>
  );
  if (!p.avatarUrl) return initials;
  return (
    <FallbackImg
      src={avatarSrc(p.avatarUrl, size)}
      fallback={initials}
      width={size}
      height={size}
      loading="lazy"
      fetchPriority="low"
      className={`shrink-0 rounded-full object-cover ring-2 ${ring}`}
      style={{ width: size, height: size }}
    />
  );
}

function PlayerName({ p, t, className }: { p: FeedPlayer; t: MatchFeedT; className: string }) {
  const name = p.name ?? "—";
  const link = feedPlayerHref(p);
  if (!link) return <span className={className}>{name}</span>;
  if (link.external) {
    return (
      <a
        href={link.href}
        target="_blank"
        rel="noopener noreferrer nofollow"
        title={t("card.lt_profile", { name })}
        className={`${className} underline-offset-2 hover:text-[#3B5BDB] hover:underline`}
      >
        {name}
      </a>
    );
  }
  const ltCard = !p.ourId && p.ltId != null;
  return (
    <Link
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      href={link.href as any}
      title={ltCard ? t("card.lt_card", { name }) : t("card.our_profile", { name })}
      rel={ltCard ? "nofollow" : undefined}
      className={`${className} underline-offset-2 hover:text-grass-700 hover:underline`}
    >
      {name}
    </Link>
  );
}

function deltaLabels(t: MatchFeedT, isLt: boolean): PlayerEloDeltaLabels {
  return {
    pt: {
      aria: (delta) =>
        isLt ? t("card.pt_elo_delta_aria", { delta }) : t("card.elo_delta_aria", { delta }),
      hint: t("card.elo_delta_hint"),
      atMatch: (before, after) => t("card.elo_at_match", { before, after }),
    },
    lt: {
      aria: (delta) => t("card.lt_elo_delta_aria", { delta }),
      hint: t("card.lt_elo_delta_hint"),
      atMatch: (before, after) => t("card.lt_elo_at_match", { before, after }),
    },
    ptShort: t("card.pt_short"),
  };
}

function SideRow({
  players,
  winner,
  loser,
  mobile,
  isLt,
  t,
}: {
  players: FeedPlayer[];
  winner: boolean;
  loser: boolean;
  mobile: boolean;
  isLt: boolean;
  t: MatchFeedT;
}) {
  const avatarSize = mobile ? 30 : 34;
  const nameTone = winner
    ? "font-extrabold text-ink-900"
    : loser
      ? "font-semibold text-ink-500"
      : "font-bold text-ink-800";
  if (players.length === 0) {
    return (
      <div className="flex min-w-0 items-center gap-2.5 py-1.5">
        <span
          aria-hidden
          className="grid shrink-0 place-items-center rounded-full border border-dashed border-ink-200 text-ink-300"
          style={{ width: avatarSize, height: avatarSize }}
        >
          ?
        </span>
        <span className="truncate text-[13px] font-medium text-ink-400">{t("card.tbd")}</span>
      </div>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-2.5 py-1.5">
      <span className="flex shrink-0 -space-x-2">
        {players.map((p, i) => (
          <Avatar key={`${p.name}-${i}`} p={p} winner={winner} size={avatarSize} />
        ))}
      </span>
      <span
        className={`flex min-w-0 flex-1 ${players.length > 1 ? "flex-col leading-tight" : "items-center"}`}
      >
        {players.map((p, i) => (
          <span
            key={`${p.name}-${i}`}
            className="flex min-w-0 flex-wrap items-baseline gap-x-1 gap-y-0.5"
          >
            <PlayerName
              p={p}
              t={t}
              className={`block min-w-0 max-w-full truncate ${mobile ? "text-[13.5px]" : "text-[14.5px]"} ${nameTone}`}
            />
            <PlayerEloDeltas
              league={p.ltEloDelta}
              leagueBefore={p.ltEloBefore}
              ours={p.eloDelta}
              oursBefore={p.eloBefore}
              isLt={isLt}
              labels={deltaLabels(t, isLt)}
            />
          </span>
        ))}
      </span>
      {winner ? (
        <Trophy className="h-3.5 w-3.5 shrink-0 text-grass-600" aria-label={t("card.winner")} />
      ) : null}
    </div>
  );
}

export function feedLiveLabels(
  m: Pick<FeedMatch, "source" | "tournament">,
  t: MatchFeedT,
): LiveStatusLabels {
  return {
    live: t("badge.live"),
    finished:
      m.source === "liga_tennisa"
        ? t("live_score.finished_lt")
        : m.tournament
          ? t("live_score.finished_tournament")
          : t("live_score.finished_friendly"),
    scoreAria: t.raw("live_score.aria") as string,
  };
}

function FlagChip({ label, term }: { label: string; term: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-clay-50 px-2 py-0.5 text-[10.5px] font-bold text-clay-700 ring-1 ring-clay-200">
      {label}
      <HelpTooltip term={term} />
    </span>
  );
}

/**
 * One match of the unified feed (PlayTennis + Liga Tennisa): source badge,
 * tournament/stage link, both sides with avatars (initials for LT players),
 * set tiles with the winner's games highlighted, W/O · retired · DSQ flags.
 */
export function FeedMatchCard({
  m,
  t,
  timeFmt,
  now,
  variant = "web",
}: {
  m: FeedMatch;
  t: MatchFeedT;
  timeFmt: Intl.DateTimeFormat;
  /** «Играют» is derived from the scheduled start vs this instant. */
  now: Date;
  variant?: "web" | "mobile";
}) {
  const mobile = variant === "mobile";
  const isLt = m.source === "liga_tennisa";
  const round = feedRoundLabel(m, t);
  const phase = feedMatchPhase(m, now);
  const upcoming = phase === "upcoming";
  const live = phase === "live";
  const time = m.eventAt && !m.timeTbd ? timeFmt.format(new Date(m.eventAt)) : null;
  const hasSets = m.sets.length > 0;

  return (
    <li
      data-match-id={m.id}
      className={`relative list-none rounded-[18px] border border-[rgba(20,60,30,0.08)] bg-white shadow-[0_1px_2px_rgba(20,60,30,0.05),0_10px_28px_-22px_rgba(15,27,20,0.35)] transition-shadow duration-300 hover:shadow-[0_1px_2px_rgba(20,60,30,0.05),0_16px_34px_-20px_rgba(15,27,20,0.4)] ${
        mobile ? "px-3 pb-2.5 pt-2.5" : "px-4 pb-3 pt-3"
      }`}
    >
      <span
        aria-hidden
        className="absolute inset-y-4 left-0 w-[3px] rounded-r-full"
        style={{
          background: live ? "#CC5A4F" : isLt ? "#3B5BDB" : upcoming ? "#C3E84F" : "#1F8A4C",
        }}
      />

      <div className="flex min-w-0 items-center gap-1.5">
        <SourceBadge source={m.source} t={t} />
        {m.tournament ? (
          <Link
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            href={m.tournament.href as any}
            className="inline-flex min-w-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[11.5px] font-bold text-ink-700 transition-colors hover:bg-ink-50 hover:text-grass-800"
            title={m.tournament.name ?? undefined}
          >
            <Trophy className="h-3 w-3 shrink-0 text-ball-600" aria-hidden />
            <span className="truncate">{m.tournament.name}</span>
          </Link>
        ) : (
          <span className="truncate text-[11.5px] font-bold text-ink-600">
            {t("badge.friendly")}
          </span>
        )}
        {time ? (
          <span
            className={`ml-auto shrink-0 pl-1 font-mono text-[11px] font-semibold tabular-nums ${live ? "text-clay-600" : "text-ink-400"}`}
          >
            {time}
          </span>
        ) : m.timeTbd ? (
          <span className="ml-auto inline-flex shrink-0 items-center gap-0.5 pl-1 text-[11px] font-semibold text-ink-500">
            {t("card.time_tbd")}
            <HelpTooltip term="time_tbd" />
          </span>
        ) : null}
      </div>

      <div className="mt-1.5 flex items-center gap-3">
        <div className="min-w-0 flex-1 divide-y divide-ink-100/70">
          <SideRow
            players={m.sides[0]}
            winner={m.winnerSide === 1}
            loser={m.winnerSide === 2}
            mobile={mobile}
            isLt={isLt}
            t={t}
          />
          <SideRow
            players={m.sides[1]}
            winner={m.winnerSide === 2}
            loser={m.winnerSide === 1}
            mobile={mobile}
            isLt={isLt}
            t={t}
          />
        </div>
        <div className="flex shrink-0 flex-col items-end justify-center gap-1">
          {phase === "played" ? (
            hasSets ? (
              <MatchScoreTiles sets={m.sets} size={mobile ? "sm" : "md"} />
            ) : !m.walkover && !m.dsq ? (
              <span className="max-w-[120px] text-right text-[11px] font-semibold text-ink-400">
                {m.scoreNote ?? t("card.no_score")}
              </span>
            ) : null
          ) : (
            <LiveScoreStatus
              id={m.id}
              initial={m.live}
              hasResult={false}
              nowIso={now.toISOString()}
              labels={feedLiveLabels(m, t)}
              size={mobile ? "sm" : "md"}
              fallback={
                hasSets ? (
                  <MatchScoreTiles sets={m.sets} size={mobile ? "sm" : "md"} />
                ) : live ? (
                  <LiveBadge label={t("badge.live")} />
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-ball-100 px-2 py-1 text-[10.5px] font-bold text-ball-800">
                    <CalendarClock className="h-3 w-3" aria-hidden />
                    {t("badge.upcoming")}
                  </span>
                )
              }
            />
          )}
        </div>
      </div>

      {(round || m.walkover || m.retired || m.dsq || m.isDoubles || m.city) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-semibold text-ink-500">
          {round ? <span className="text-ink-600">{round}</span> : null}
          {m.walkover ? <FlagChip label={t("badge.walkover")} term="walkover" /> : null}
          {m.retired ? <FlagChip label={t("badge.retired")} term="retired" /> : null}
          {m.dsq ? <FlagChip label={t("badge.dsq")} term="dsq" /> : null}
          {m.isDoubles ? (
            <span className="inline-flex items-center gap-1">
              <Users className="h-3 w-3" aria-hidden />
              {t("badge.doubles")}
            </span>
          ) : null}
          {m.city ? (
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3 w-3" aria-hidden />
              {m.city}
            </span>
          ) : null}
        </div>
      )}
    </li>
  );
}
