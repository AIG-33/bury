import { setRequestLocale, getTranslations } from "next-intl/server";
import { Link } from "@/i18n/routing";
import { ChevronRight, Pencil, TrendingDown, TrendingUp } from "lucide-react";
import { MTabBar } from "@/components/mobile/m-tab-bar";
import {
  MAvatar,
  MContent,
  MDarkHeader,
  MEmptyState,
  MEyebrow,
  MStatTile,
} from "@/components/mobile/m-ui";
import { HelpTooltip } from "@/components/help/help-tooltip";
import { MyMatchRow } from "@/components/rating/my-match-row";
import { getMyMatchRowLabels } from "@/components/rating/my-match-row-labels";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadMyRatingTab, type EloPoint, type RatingMatchRow } from "@/lib/rating/history";
import { loadMyProfileHeaderStats } from "@/app/[locale]/(player)/me/profile/actions";
import { getLevelBand } from "@/lib/rating/levels";
import { lastEloMove, type EloMove } from "@/lib/rating/last-move";
import { LIGA_TENNISA_CLUB_SLUG } from "@/lib/clubs/liga-tennisa";
import { ltClubFeedHref, ltEloTiles, mergeMyMatches, myMatchFromPt } from "@/lib/rating/my-matches";
import { loadPlayerLtMatches } from "@/lib/rating/my-matches-query";
import { getMobilePlayLabels, getMobileTabLabels } from "../tab-labels";

// =============================================================================
// Screen 06 — Профиль игрока (ТЗ Mobile §7.06).
// Dark gradient header (avatar ring 64, name 20/800, badge, edit 40×40),
// Elo tiles (PlayTennis + Liga Tennisa for a linked account), record tiles,
// dark ELO chart card (lime polyline + end dot), «Последние матчи» — ours and
// the league's in one list, the league treated as one of the clubs.
// =============================================================================

type Props = { params: Promise<{ locale: string }> };

const RECENT_LIMIT = 8;

const TILE_TONE = {
  pt: "text-grass-600",
  "pt-muted": "text-ink-900",
  lt: "text-[#3B5BDB]",
} as const;

function signed(n: number): string {
  if (n > 0) return `+${n}`;
  if (n < 0) return `\u2212${Math.abs(n)}`;
  return "±0";
}

function EloTile({
  href,
  value,
  move,
  label,
  tone,
  tooltip = false,
}: {
  href: string;
  value: number | null;
  move: EloMove | null;
  label: string;
  tone: keyof typeof TILE_TONE;
  tooltip?: boolean;
}) {
  const Icon = move?.trend === "down" ? TrendingDown : TrendingUp;
  return (
    <div className="relative rounded-[13px] border border-[rgba(20,60,30,0.06)] bg-white p-3 text-center shadow-[0_1px_2px_rgba(20,60,30,0.04)] transition-opacity has-[a:active]:opacity-85">
      <p className="flex items-center justify-center gap-1.5">
        <span
          className={`font-mono text-[19px] font-bold tabular-nums leading-tight ${TILE_TONE[tone]}`}
        >
          {value ?? "—"}
        </span>
        {move ? (
          <span
            className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-[2px] font-mono text-[10.5px] font-bold tabular-nums leading-none ${
              move.trend === "up"
                ? "bg-grass-50 text-grass-700"
                : move.trend === "down"
                  ? "bg-clay-50 text-clay-600"
                  : "bg-ink-100 text-ink-500"
            }`}
          >
            {move.trend === "flat" ? null : (
              <Icon className="h-3 w-3" strokeWidth={2.4} aria-hidden />
            )}
            {signed(move.delta)}
          </span>
        ) : null}
      </p>
      <p className="mt-0.5 text-[9.5px] font-semibold leading-tight text-[#8AA093]">{label}</p>
      <Link
        href={href as never}
        aria-label={`${label}: ${value ?? "—"}${move ? ` (${signed(move.delta)})` : ""}`}
        className="absolute inset-0 rounded-[13px]"
      />
      {tooltip ? (
        <span className="absolute right-1 top-1 z-10">
          <HelpTooltip term="lt_elo" />
        </span>
      ) : null}
    </div>
  );
}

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
    rating,
    ratingDoubles,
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
    loadMyRatingTab(),
    loadMyRatingTab("doubles", { historyLimit: 20, matchesLimit: RECENT_LIMIT }),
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
    loadPlayerLtMatches(user.id, { surface: "mobile", limit: RECENT_LIMIT }),
    getMyMatchRowLabels(),
  ]);

  const elo = rating?.hero.current_elo ?? profile?.current_elo ?? 1000;
  const eloDoubles = ratingDoubles?.hero.current_elo ?? profile?.current_elo_doubles ?? 1000;
  const band = getLevelBand(elo);
  const clubRef = primaryClub?.clubs;
  const primary = Array.isArray(clubRef) ? clubRef[0] : clubRef;
  const clubName = primary?.name;
  const showLtClub = lt != null && primary?.slug !== LIGA_TENNISA_CLUB_SLUG;
  const delta30 = rating?.hero.delta_30d ?? 0;
  const ptMove = (history: EloPoint[] | undefined) =>
    lastEloMove(
      (history ?? []).map((h) => ({
        delta: h.delta,
        at: h.created_at,
        fromMatch: h.reason === "match",
      })),
    );
  const ltTiles = lt ? ltEloTiles(lt.card) : null;
  const toRows = (rows: RatingMatchRow[] | undefined) =>
    (rows ?? []).flatMap((m) => {
      const row = myMatchFromPt(m, "mobile");
      return row ? [row] : [];
    });
  const recent = mergeMyMatches(
    toRows(rating?.recentMatches),
    toRows(ratingDoubles?.recentMatches),
    lt?.matches ?? [],
  ).slice(0, RECENT_LIMIT);
  const dateFmt = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "Europe/Minsk",
  });

  return (
    <div className="flex min-h-dvh flex-col">
      <MDarkHeader radius={26}>
        <div className="flex items-start justify-between">
          <MAvatar name={profile?.display_name ?? null} url={profile?.avatar_url} size={64} ring />
          <Link
            href={"/me/profile" as never}
            aria-label={t("profile.edit")}
            className="glass-on-dark grid h-10 w-10 place-items-center rounded-[12px] transition-opacity active:opacity-85"
          >
            <Pencil className="h-[18px] w-[18px]" strokeWidth={1.8} />
          </Link>
        </div>
        <h1 className="mt-3 font-display text-[20px] font-extrabold leading-tight tracking-[-0.5px]">
          {profile?.display_name ?? t("feed.player_fallback")}
        </h1>
        {profile?.city ? (
          <p className="mt-0.5 text-[12.5px] font-semibold text-white/70">{profile.city}</p>
        ) : null}
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          <span className="glass-on-dark inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11.5px] font-bold text-ball-300">
            {t(`levels_short.${band.id}` as never)}
          </span>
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
      </MDarkHeader>

      <MContent className="flex-1 pt-4">
        <div className="grid grid-cols-2 gap-2">
          <EloTile
            href="/m/rating/pt"
            value={elo}
            move={ptMove(rating?.history)}
            label={t("profile.stat_elo_singles")}
            tone="pt"
          />
          <EloTile
            href="/m/rating/pt?d=doubles"
            value={eloDoubles}
            move={ptMove(ratingDoubles?.history)}
            label={t("profile.stat_elo_doubles")}
            tone="pt-muted"
          />
        </div>
        {ltTiles ? (
          <div className="mt-2 grid grid-cols-2 gap-2">
            <EloTile
              href="/m/rating/lt"
              value={ltTiles.singles.elo}
              move={ltTiles.singles.move}
              label={t("profile.stat_lt_singles")}
              tone="lt"
              tooltip
            />
            <EloTile
              href="/m/rating/lt?d=doubles"
              value={ltTiles.doubles.elo}
              move={ltTiles.doubles.move}
              label={t("profile.stat_lt_doubles")}
              tone="lt"
            />
          </div>
        ) : null}
        <div className="mt-2 grid grid-cols-3 gap-2">
          <MStatTile value={headerStats.matches_total} label={t("profile.stat_matches")} />
          <MStatTile value={headerStats.wins} label={t("profile.stat_wins")} />
          <MStatTile
            value={headerStats.winrate != null ? `${headerStats.winrate}%` : "—"}
            label={t("profile.stat_winrate")}
          />
        </div>

        {rating && rating.history.length >= 2 ? (
          <EloChartCard
            history={rating.history}
            delta30={delta30}
            title={t("profile.chart_title")}
          />
        ) : null}

        <MEyebrow className="mb-2.5 mt-6">{t("profile.recent_matches")}</MEyebrow>
        {recent.length === 0 ? (
          <MEmptyState
            title={t("profile.empty_matches_title")}
            body={t("profile.empty_matches_body")}
            cta={t("feed.find_game")}
            href="/m/game"
          />
        ) : (
          <>
            <ul className="space-y-[8px]">
              {recent.map((m) => (
                <MyMatchRow
                  key={`${m.source}-${m.id}`}
                  m={m}
                  labels={rowLabels}
                  dateFmt={dateFmt}
                />
              ))}
            </ul>
            <Link
              href={"/m/matches?scope=mine" as never}
              className="mt-3 flex min-h-[44px] items-center justify-center gap-1 rounded-[13px] text-[13px] font-extrabold text-grass-700 transition-opacity active:opacity-85"
            >
              {t("profile.all_matches")}
              <ChevronRight className="h-4 w-4" strokeWidth={2.4} aria-hidden />
            </Link>
          </>
        )}
      </MContent>

      {tabBar}
    </div>
  );
}

// Dark chart card (ТЗ §7.06): radius 16, eyebrow + delta in lime, 3px lime
// polyline with a dot on the last point. Pure SVG — server-rendered.
function EloChartCard({
  history,
  delta30,
  title,
}: {
  history: EloPoint[];
  delta30: number;
  title: string;
}) {
  const values = history.map((p) => p.new_elo);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = Math.max(1, max - min);
  const W = 320;
  const H = 84;
  const PAD = 6;

  const points = values.map((v, i) => {
    const x = PAD + (i / Math.max(1, values.length - 1)) * (W - PAD * 2);
    const y = PAD + (1 - (v - min) / range) * (H - PAD * 2);
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10] as const;
  });
  const last = points[points.length - 1];

  return (
    <div
      className="relative mt-4 overflow-hidden rounded-[16px] p-4 text-white"
      style={{ background: "linear-gradient(135deg,#12331F,#1C6B40 70%,#2A9556)" }}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(45% 55% at 95% 0%, rgba(195,232,79,0.22) 0%, transparent 70%)",
        }}
      />
      <div className="relative flex items-center justify-between">
        <p className="text-[10px] font-bold uppercase tracking-[1.2px] text-white/60">{title}</p>
        <span className="font-mono text-[15px] font-bold tabular-nums text-ball-500">
          {delta30 >= 0 ? `+${delta30}` : delta30}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="relative mt-2 h-[84px] w-full"
        preserveAspectRatio="none"
        aria-hidden
      >
        <polyline
          points={points.map(([x, y]) => `${x},${y}`).join(" ")}
          fill="none"
          stroke="#C3E84F"
          strokeWidth={3}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {last ? <circle cx={last[0]} cy={last[1]} r={4.5} fill="#C3E84F" /> : null}
      </svg>
    </div>
  );
}
