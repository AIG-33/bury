import { setRequestLocale, getTranslations } from "next-intl/server";
import { Link } from "@/i18n/routing";
import { ChevronRight, Pencil } from "lucide-react";
import { MTabBar } from "@/components/mobile/m-tab-bar";
import { MContent, MDarkHeader, MEmptyState, MEyebrow, MStatTile } from "@/components/mobile/m-ui";
import { MPhotoHero, signedDelta } from "@/components/mobile/m-photo-hero";
import { HelpTooltip } from "@/components/help/help-tooltip";
import { MyMatchRow, type MyMatchRowLabels } from "@/components/rating/my-match-row";
import { getMyMatchRowLabels } from "@/components/rating/my-match-row-labels";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadMyRatingTab, type EloPoint, type RatingTabPayload } from "@/lib/rating/history";
import { loadMyProfileHeaderStats } from "@/app/[locale]/(player)/me/profile/actions";
import { getLevelBand } from "@/lib/rating/levels";
import { lastEloMove } from "@/lib/rating/last-move";
import { LIGA_TENNISA_CLUB_SLUG } from "@/lib/clubs/liga-tennisa";
import {
  ltClubFeedHref,
  ltEloTiles,
  myMatchFromPt,
  newestFirst,
  type MyMatch,
} from "@/lib/rating/my-matches";
import { loadPlayerLtMatches } from "@/lib/rating/my-matches-query";
import { withMyMatchRatings } from "@/lib/rating/at-match-query";
import {
  chartSummary,
  ladderMatches,
  LADDER_KEYS,
  type ChartPoint,
  type Ladder,
  type LadderKey,
  type LadderSelection,
} from "@/lib/rating/profile-ladders";
import type { LtEloPoint } from "@/lib/external-tournaments/lt-elo";
import { getMobilePlayLabels, getMobileTabLabels } from "../tab-labels";
import {
  ProfileDisciplineSegment,
  ProfileLadderPanels,
  ProfileLadderTiles,
  type LadderTile,
} from "./profile-ladders";

// =============================================================================
// Screen 06 — Профиль игрока (ТЗ Mobile §7.06).
// Dark header in the Home style: the photo on the full header height, name /
// city / level and the two ladders (PlayTennis, Liga Tennisa) on the right.
// Tapping a ladder swaps the chart and the match list below in place.
// =============================================================================

type Props = { params: Promise<{ locale: string }> };

const RECENT_LIMIT = 8;
type Mt = Awaited<ReturnType<typeof getTranslations<"mobile">>>;

const CHART_BG: Record<Ladder, string> = {
  pt: "linear-gradient(135deg,#12331F,#1C6B40 70%,#2A9556)",
  lt: "linear-gradient(150deg,#0B132B 0%,#1C2541 55%,#3A506B 100%)",
};
const CHART_LINE: Record<Ladder, string> = { pt: "#C3E84F", lt: "#7FA7FF" };

const ptPoints = (history: EloPoint[] | undefined): ChartPoint[] =>
  (history ?? []).map((h) => ({ at: h.created_at, elo: h.new_elo, before: h.old_elo }));
const ltPoints = (series: LtEloPoint[] | undefined): ChartPoint[] =>
  (series ?? []).map((p) => ({
    at: p.at,
    elo: p.elo,
    before: p.delta != null ? p.elo - p.delta : null,
  }));
const ptMove = (history: EloPoint[] | undefined) =>
  lastEloMove(
    (history ?? []).map((h) => ({
      delta: h.delta,
      at: h.created_at,
      fromMatch: h.reason === "match",
    })),
  );
const ptRows = (tab: RatingTabPayload | null): MyMatch[] =>
  (tab?.recentMatches ?? []).flatMap((m) => {
    const row = myMatchFromPt(m, "mobile");
    return row ? [row] : [];
  });

export default async function MobileProfilePage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("mobile");
  const supabase = await createSupabaseServerClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const tabBar = (
    <MTabBar labels={getMobileTabLabels(t)} playLabels={getMobilePlayLabels(t)} authed={!!user} />
  );

  if (!user) {
    return (
      <div className="flex min-h-dvh flex-col">
        <MDarkHeader radius={26}>
          <p className="text-[12px] text-white/70">{t("feed.greeting_guest")}</p>
          <h1 className="mt-0.5 font-display text-[20px] font-extrabold tracking-[-0.5px]">
            {t("profile.title")}
          </h1>
        </MDarkHeader>
        <MContent className="flex-1 pt-6">
          <MEmptyState
            title={t("common.login_required_title")}
            body={t("common.login_required_body")}
            cta={t("common.login")}
            href="/login"
          />
        </MContent>
        {tabBar}
      </div>
    );
  }

  const [
    { data: profile },
    ptSingles,
    ptDoubles,
    headerStats,
    { data: primaryClub },
    lt,
    rowLabels,
  ] = await Promise.all([
    supabase
      .from("profiles")
      .select("display_name, avatar_url, city, current_elo, current_elo_doubles")
      .eq("id", user.id)
      .maybeSingle() as unknown as Promise<{
      data: {
        display_name: string | null;
        avatar_url: string | null;
        city: string | null;
        current_elo: number;
        current_elo_doubles: number;
      } | null;
    }>,
    loadMyRatingTab("singles", { historyLimit: 60, matchesLimit: 30 }),
    loadMyRatingTab("doubles", { historyLimit: 60, matchesLimit: 30 }),
    loadMyProfileHeaderStats(),
    supabase
      .from("club_members")
      .select("club_id, clubs!inner(name, slug)")
      .eq("user_id", user.id)
      .eq("status", "approved")
      .eq("is_primary", true)
      .maybeSingle() as unknown as Promise<{
      data: {
        club_id: string;
        clubs: { name: string; slug: string } | Array<{ name: string; slug: string }>;
      } | null;
    }>,
    loadPlayerLtMatches(user.id, { surface: "mobile", limit: 100 }),
    getMyMatchRowLabels(),
  ]);

  const ltLinked = lt != null;
  const elo = ptSingles?.hero.current_elo ?? profile?.current_elo ?? 1000;
  const eloDoubles = ptDoubles?.hero.current_elo ?? profile?.current_elo_doubles ?? 1000;
  const band = getLevelBand(elo);
  const clubRef = primaryClub?.clubs;
  const primary = Array.isArray(clubRef) ? clubRef[0] : clubRef;
  const clubName = primary?.name;
  const showLtClub = ltLinked && primary?.slug !== LIGA_TENNISA_CLUB_SLUG;
  const ltTiles = lt ? ltEloTiles(lt.card) : null;

  const tiles: Record<LadderKey, LadderTile> = {
    "pt-singles": { elo, move: ptMove(ptSingles?.history) },
    "pt-doubles": { elo: eloDoubles, move: ptMove(ptDoubles?.history) },
    "lt-singles": ltTiles?.singles ?? { elo: null, move: null },
    "lt-doubles": ltTiles?.doubles ?? { elo: null, move: null },
  };

  const nowMs = new Date().getTime();
  const rated = await withMyMatchRatings(
    [...ptRows(ptSingles), ...ptRows(ptDoubles), ...(lt?.matches ?? [])],
    { ourId: user.id, ltId: lt?.card.player.external_id },
  );
  const ptMatches = rated.filter((m) => m.source === "pt");
  const ltMatches = rated.filter((m) => m.source === "lt");
  const dateFmt = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "Europe/Minsk",
  });
  const disciplineLabel = {
    singles: t("ratingHistory.singles"),
    doubles: t("ratingHistory.doubles"),
  };

  const panels = Object.fromEntries(
    LADDER_KEYS.map((key) => {
      const [ladder, discipline] = key.split("-") as [Ladder, LadderSelection["discipline"]];
      const sel: LadderSelection = { ladder, discipline };
      const points =
        ladder === "pt"
          ? ptPoints((discipline === "singles" ? ptSingles : ptDoubles)?.history)
          : ltPoints(lt?.card.series[discipline]);
      const matches = newestFirst(
        ladderMatches(sel, ptMatches, ltMatches),
        (m) => m.playedAt,
      ).slice(0, RECENT_LIMIT);
      return [
        key,
        <LadderPanel
          key={key}
          t={t}
          sel={sel}
          title={`${ladder === "pt" ? t("home.pt_elo_label") : t("home.lt_elo_label")} · ${disciplineLabel[discipline]}`}
          summary={chartSummary(points, nowMs)}
          matches={matches}
          rowLabels={rowLabels}
          dateFmt={dateFmt}
        />,
      ];
    }),
  ) as Record<LadderKey, React.ReactNode>;

  return (
    <div className="flex min-h-dvh flex-col">
      <MDarkHeader radius={26}>
        <MPhotoHero name={profile?.display_name ?? null} avatarUrl={profile?.avatar_url}>
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1 pt-0.5">
              <h1 className="line-clamp-2 break-words font-display text-[18px] font-extrabold leading-[1.15] tracking-[-0.3px] min-[390px]:text-[19px]">
                {profile?.display_name ?? t("feed.player_fallback")}
              </h1>
              <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] font-semibold text-white/70">
                {profile?.city ? <span className="truncate">{profile.city}</span> : null}
                <span className="glass-on-dark rounded-full px-2 py-[3px] text-[11px] font-bold text-ball-300">
                  {t(`levels_short.${band.id}` as never)}
                </span>
              </p>
            </div>
            <Link
              href={"/me/profile" as never}
              aria-label={t("profile.edit")}
              className="glass-on-dark grid h-10 w-10 shrink-0 place-items-center rounded-[12px] transition-opacity active:opacity-85"
            >
              <Pencil className="h-[18px] w-[18px]" strokeWidth={1.8} />
            </Link>
          </div>
          <div className="mt-auto">
            <ProfileLadderTiles
              tiles={tiles}
              ltLinked={ltLinked}
              labels={{
                pt: t("home.pt_elo_label"),
                lt: t("home.lt_elo_label"),
                aria: Object.fromEntries(
                  LADDER_KEYS.map((key) => {
                    const tile = tiles[key];
                    return [
                      key,
                      t("profile.ladder_aria", {
                        label: key.startsWith("lt")
                          ? t("home.lt_elo_label")
                          : t("home.pt_elo_label"),
                        elo: tile.elo != null ? String(tile.elo) : "—",
                        delta: tile.move ? signedDelta(tile.move.delta) : t("home.elo_no_move"),
                      }),
                    ];
                  }),
                ) as Record<LadderKey, string>,
                ltLinkTitle: t("home.lt_link_title"),
                ltLinkBody: t("home.lt_link_body"),
              }}
            />
          </div>
        </MPhotoHero>
        {clubName || showLtClub ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {clubName ? (
              <span className="glass-on-dark inline-flex items-center rounded-full px-3 py-1.5 text-[11.5px] font-bold text-white/85">
                {clubName}
              </span>
            ) : null}
            {showLtClub ? (
              <Link
                href={ltClubFeedHref("mobile", user.id) as never}
                className="inline-flex items-center rounded-full bg-[#1C2541]/80 px-3 py-1.5 text-[11.5px] font-bold text-white transition-opacity active:opacity-85"
              >
                {rowLabels.ltClub}
              </Link>
            ) : null}
          </div>
        ) : null}
      </MDarkHeader>

      <MContent className="flex-1 pt-4">
        <div className="grid grid-cols-3 gap-2">
          <MStatTile value={headerStats.matches_total} label={t("profile.stat_matches")} />
          <MStatTile value={headerStats.wins} label={t("profile.stat_wins")} />
          <MStatTile
            value={headerStats.winrate != null ? `${headerStats.winrate}%` : "—"}
            label={t("profile.stat_winrate")}
          />
        </div>
        <p className="mt-4 text-[12px] text-ink-500">{t("profile.ladder_hint")}</p>
        <div className="mt-2">
          <ProfileDisciplineSegment ltLinked={ltLinked} labels={disciplineLabel} />
        </div>
        <ProfileLadderPanels panels={panels} ltLinked={ltLinked} />
      </MContent>

      {tabBar}
    </div>
  );
}

function LadderPanel({
  t,
  sel,
  title,
  summary,
  matches,
  rowLabels,
  dateFmt,
}: {
  t: Mt;
  sel: LadderSelection;
  title: string;
  summary: { values: number[]; delta: number };
  matches: MyMatch[];
  rowLabels: MyMatchRowLabels;
  dateFmt: Intl.DateTimeFormat;
}) {
  const isLt = sel.ladder === "lt";
  const historyHref = `/m/rating/${sel.ladder}${sel.discipline === "doubles" ? "?d=doubles" : ""}`;
  return (
    <>
      <EloChartCard
        ladder={sel.ladder}
        values={summary.values}
        delta={summary.delta}
        title={title}
        windowLabel={t("profile.chart_window")}
        emptyLabel={t("profile.chart_empty")}
        tooltip={isLt ? <HelpTooltip term="lt_elo" /> : null}
      />

      <MEyebrow className="mb-2.5 mt-6">
        {isLt ? t("profile.matches_lt") : t("profile.matches_pt")}
      </MEyebrow>
      {matches.length === 0 ? (
        <MEmptyState
          title={isLt ? t("ratingHistory.empty_title") : t("profile.empty_matches_title")}
          body={isLt ? t("ratingHistory.lt_empty_body") : t("profile.empty_matches_body")}
          cta={isLt ? t("ratingHistory.lt_empty_cta") : t("feed.find_game")}
          href={isLt ? "/m/tournaments" : "/m/game"}
        />
      ) : (
        <>
          <ul className="space-y-[8px]">
            {matches.map((m) => (
              <MyMatchRow key={`${m.source}-${m.id}`} m={m} labels={rowLabels} dateFmt={dateFmt} />
            ))}
          </ul>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Link
              href={historyHref as never}
              className="flex min-h-[44px] items-center justify-center gap-1 rounded-[13px] bg-white text-[12.5px] font-extrabold text-grass-700 shadow-[0_1px_2px_rgba(20,60,30,0.06)] transition-opacity active:opacity-85"
            >
              {t("profile.ladder_history")}
              <ChevronRight className="h-4 w-4" strokeWidth={2.4} aria-hidden />
            </Link>
            <Link
              href={"/m/matches?scope=mine" as never}
              className="flex min-h-[44px] items-center justify-center gap-1 rounded-[13px] bg-white text-[12.5px] font-extrabold text-grass-700 shadow-[0_1px_2px_rgba(20,60,30,0.06)] transition-opacity active:opacity-85"
            >
              {t("profile.all_matches")}
              <ChevronRight className="h-4 w-4" strokeWidth={2.4} aria-hidden />
            </Link>
          </div>
        </>
      )}
    </>
  );
}

// Dark chart card (ТЗ §7.06): eyebrow + 30-day change, 3px polyline with a dot
// on the last point, coloured per ladder. Pure SVG — server-rendered.
function EloChartCard({
  ladder,
  values,
  delta,
  title,
  windowLabel,
  emptyLabel,
  tooltip,
}: {
  ladder: Ladder;
  values: number[];
  delta: number;
  title: string;
  windowLabel: string;
  emptyLabel: string;
  tooltip: React.ReactNode;
}) {
  const W = 320;
  const H = 84;
  const PAD = 6;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = Math.max(1, max - min);
  const points = values.map((v, i) => {
    const x = PAD + (i / Math.max(1, values.length - 1)) * (W - PAD * 2);
    const y = PAD + (1 - (v - min) / range) * (H - PAD * 2);
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10] as const;
  });
  const last = points[points.length - 1];
  const line = CHART_LINE[ladder];

  return (
    <div
      className="relative mt-3 overflow-hidden rounded-[16px] p-4 text-white"
      style={{ background: CHART_BG[ladder] }}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background: `radial-gradient(45% 55% at 95% 0%, ${line}38 0%, transparent 70%)`,
        }}
      />
      <div className="relative flex items-center justify-between gap-2">
        <p className="inline-flex min-w-0 items-center gap-1 text-[10px] font-bold uppercase tracking-[1.2px] text-white/60">
          <span className="truncate">{title}</span>
          {tooltip}
        </p>
        <span className="shrink-0 text-[11px] font-semibold text-white/55">
          <span className="font-mono text-[15px] font-bold tabular-nums" style={{ color: line }}>
            {delta > 0 ? `+${delta}` : delta < 0 ? `\u2212${Math.abs(delta)}` : "±0"}
          </span>{" "}
          {windowLabel}
        </span>
      </div>
      {values.length >= 2 ? (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="relative mt-2 h-[84px] w-full"
          preserveAspectRatio="none"
          aria-hidden
        >
          <polyline
            points={points.map(([x, y]) => `${x},${y}`).join(" ")}
            fill="none"
            stroke={line}
            strokeWidth={3}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {last ? <circle cx={last[0]} cy={last[1]} r={4.5} fill={line} /> : null}
        </svg>
      ) : (
        <p className="relative mt-3 text-[12.5px] text-white/70">{emptyLabel}</p>
      )}
    </div>
  );
}
