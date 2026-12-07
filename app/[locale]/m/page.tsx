import { Suspense } from "react";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { Link } from "@/i18n/routing";
import { ArrowRight, Bell, ChevronRight, MapPin, Plus, TrendingUp, Trophy } from "lucide-react";
import { MTabBar } from "@/components/mobile/m-tab-bar";
import { TennisBallIcon } from "@/components/mobile/m-icons";
import { MAvatar, MContent, MDarkHeader, MEyebrow } from "@/components/mobile/m-ui";
import { SourceBadge, feedRoundLabel } from "@/components/match/feed-match-card";
import { LiveBadge } from "@/components/match/live-badge";
import { LiveScoresProvider } from "@/components/match/live-score-provider";
import { LiveScoreStatus, type LiveStatusLabels } from "@/components/match/live-score-status";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadPublicTournaments } from "@/app/[locale]/tournaments/actions";
import { loadClubRatingBoard } from "@/app/[locale]/clubs/actions";
import { loadMyTournaments } from "@/app/[locale]/(player)/me/tournaments/actions";
import { loadPendingProposals } from "@/lib/notifications/attention";
import { toMobilePath } from "@/lib/notifications/link";
import { loadMyUpcomingFeed } from "@/lib/matches/home-query";
import { isLiveAt } from "@/lib/matches/live";
import { loadLiveOverlays } from "@/lib/matches/live-score-query";
import { loadLtHomeElo, loadPtHomeElo } from "@/lib/rating/home-elo";
import type { OpenMatchApplicationStatus } from "@/lib/open-matches/schema";
import { getMobilePlayLabels, getMobileTabLabels } from "./tab-labels";
import { StartScreen } from "./start-screen";
import { HomeRatingCard } from "./home-rating-card";
import { HomeLiveMatches, HomeLiveMatchesSkeleton } from "./home-live-matches";

// =============================================================================
// Screen 00/01 — root of the native app (дизайны «PlayTennis Start» и
// «PlayTennis Home»).
//   * Guest → splash + вход: brand hero and a bottom sheet with Apple /
//     Google on top and the primary e-mail sign-in below.
//   * Signed in → personal dashboard: photo + PlayTennis / Liga Tennisa Elo
//     with the last-match change, quick actions, «Ближайшие» (my games from
//     both sources; hidden when none), «Матчи сейчас» from the shared feed
//     and tournaments closing registration.
// =============================================================================

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ account_deleted?: string }>;
};

export default async function MobileHomePage({ params, searchParams }: Props) {
  const { locale } = await params;
  const { account_deleted } = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("mobile");
  const supabase = await createSupabaseServerClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    const tDel = await getTranslations("accountDeletion");
    // Live proof numbers for the hero chip (both sources are world-readable).
    const [playersRes, clubsRes] = await Promise.all([
      supabase
        .from("public_player_basic")
        .select("id", { count: "exact", head: true }) as unknown as Promise<{
        count: number | null;
      }>,
      supabase.from("clubs").select("id", { count: "exact", head: true }) as unknown as Promise<{
        count: number | null;
      }>,
    ]);
    const players = playersRes.count ?? 0;
    return (
      <StartScreen
        deletedNotice={account_deleted === "1" ? tDel("deleted_banner") : null}
        liveMatches={
          <Suspense
            fallback={
              <HomeLiveMatchesSkeleton title={t("home.live_eyebrow")} all={t("home.live_all")} />
            }
          >
            <HomeLiveMatches locale={locale} />
          </Suspense>
        }
        labels={{
          slogan: t("start.slogan"),
          chip_sparring: t("start.chip_sparring"),
          chip_tournaments: t("start.chip_tournaments"),
          chip_elo: t("start.chip_elo"),
          proof: t("start.proof", {
            players: players >= 20 ? Math.floor(players / 10) * 10 : players,
            clubs: clubsRes.count ?? 0,
          }),
          login_email: t("start.login_email"),
          or: t("start.or"),
          new_here: t("start.new_here"),
          signup: t("start.signup"),
          legal_prefix: t("start.legal_prefix"),
          legal_terms: t("start.legal_terms"),
          legal_and: t("start.legal_and"),
          legal_privacy: t("start.legal_privacy"),
          oauth: {
            // Apple's official localized button title (HIG: use only the
            // official titles, e.g. «Вход с Apple» / "Sign in with Apple").
            apple: t("start.oauth_apple"),
            google: "Google",
            error: t("start.oauth_error"),
            unavailable: t("start.oauth_unavailable"),
            error_detail: t("start.oauth_error_detail"),
          },
        }}
      />
    );
  }

  // ---------------------------------------------------------------------------
  // Dashboard data (independent sources fetched in parallel)
  // ---------------------------------------------------------------------------
  const now = new Date();
  const nowIso = now.toISOString();
  const tf = await getTranslations("matchFeed");

  const [
    profileRes,
    memberRes,
    myAppsRes,
    myCreatedRes,
    myTournamentsRes,
    myFeedUpcoming,
    regTournaments,
    pendingProposals,
    ltTile,
  ] = await Promise.all([
    supabase
      .from("profiles")
      .select("display_name, avatar_url, current_elo")
      .eq("id", user.id)
      .maybeSingle() as unknown as Promise<{
      data: {
        display_name: string | null;
        avatar_url: string | null;
        current_elo: number;
      } | null;
    }>,
    supabase
      .from("club_members")
      .select("club_id, is_primary")
      .eq("user_id", user.id)
      .eq("status", "approved")
      .order("is_primary", { ascending: false })
      .limit(1) as unknown as Promise<{
      data: Array<{ club_id: string; is_primary: boolean }> | null;
    }>,
    supabase
      .from("open_match_applications")
      .select("open_match_id, status")
      .eq("applicant_id", user.id)
      .eq("status", "accepted")
      .order("created_at", { ascending: false })
      .limit(30) as unknown as Promise<{
      data: Array<{ open_match_id: string; status: OpenMatchApplicationStatus }> | null;
    }>,
    supabase
      .from("open_matches_feed")
      .select("id, starts_at, venue_name, venue_city, district_name, status")
      .eq("creator_id", user.id)
      .in("status", ["open", "filled"])
      .gte("starts_at", nowIso)
      .order("starts_at", { ascending: true })
      .limit(1) as unknown as Promise<{
      data: Array<{
        id: string;
        starts_at: string;
        venue_name: string | null;
        venue_city: string | null;
        district_name: string | null;
        status: string;
      }> | null;
    }>,
    loadMyTournaments(),
    loadMyUpcomingFeed(user.id, now),
    loadPublicTournaments({ status: "registration" }),
    loadPendingProposals(supabase, user.id),
    loadLtHomeElo(supabase, user.id),
  ]);

  const me = {
    name: profileRes.data?.display_name ?? null,
    avatar: profileRes.data?.avatar_url ?? null,
    elo: profileRes.data?.current_elo ?? 1000,
  };

  // Club rank (primary club board) and the PlayTennis last-match change.
  const clubId = memberRes.data?.[0]?.club_id ?? null;
  const [board, ptTile, liveOverlays] = await Promise.all([
    clubId ? loadClubRatingBoard(clubId) : Promise.resolve(null),
    loadPtHomeElo(supabase, user.id, me.elo),
    loadLiveOverlays(myFeedUpcoming.map((m) => m.id)),
  ]);
  let clubRank: number | null = null;
  if (board) {
    const idx = board.standings.findIndex((s) => s.player_id === user.id);
    if (idx >= 0) clubRank = idx + 1;
  }

  // ---------------------------------------------------------------------------
  // «Ближайшие»: my upcoming games from every source, chronological
  // ---------------------------------------------------------------------------
  type UpcomingEvent = {
    key: string;
    source: "playtennis" | "liga_tennisa";
    at: string;
    hasTime: boolean;
    /** Feed match past its start with no score yet — «Играют». */
    live: boolean;
    /** Feed match the player can keep a live score of (matches.id / external_matches.id). */
    liveId: string | null;
    liveLabels: LiveStatusLabels | null;
    title: string;
    subtitle: string | null;
    venue: string | null;
    elo: number | null;
    href: string;
  };
  const candidates: UpcomingEvent[] = [];
  const seenMatchIds = new Set<string>();

  for (const m of myFeedUpcoming) {
    seenMatchIds.add(m.id);
    const round = feedRoundLabel(m, tf);
    candidates.push({
      key: `feed-${m.id}`,
      source: m.source,
      at: m.at,
      hasTime: !m.timeTbd,
      live: isLiveAt(m.at, { hasResult: false, timeTbd: m.timeTbd }, now),
      liveId: m.id,
      liveLabels: {
        live: tf("badge.live"),
        finished:
          m.source === "liga_tennisa"
            ? tf("live_score.finished_lt")
            : m.tournamentName
              ? tf("live_score.finished_tournament")
              : tf("live_score.finished_friendly"),
        scoreAria: tf.raw("live_score.aria") as string,
      },
      title: t("home.upcoming_match", { name: m.opponents.join(" / ") }),
      subtitle: [m.tournamentName, round].filter(Boolean).join(" · ") || null,
      venue: null,
      elo: null,
      href: m.tournamentHref ? toMobilePath(m.tournamentHref) : `/m/live/${m.id}`,
    });
  }

  const acceptedIds = (myAppsRes.data ?? []).map((a) => a.open_match_id);
  if (acceptedIds.length > 0) {
    const { data: applied } = (await supabase
      .from("open_matches_feed")
      .select("id, starts_at, creator_name, creator_elo, venue_name, venue_city, district_name")
      .in("id", acceptedIds)
      .gte("starts_at", nowIso)
      .order("starts_at", { ascending: true })
      .limit(3)) as {
      data: Array<{
        id: string;
        starts_at: string;
        creator_name: string | null;
        creator_elo: number;
        venue_name: string | null;
        venue_city: string | null;
        district_name: string | null;
      }> | null;
    };
    for (const row of applied ?? []) {
      candidates.push({
        key: `om-${row.id}`,
        source: "playtennis",
        at: row.starts_at,
        hasTime: true,
        live: false,
        liveId: null,
        liveLabels: null,
        title: t("home.sparring_with", { name: row.creator_name ?? t("common.player_unknown") }),
        subtitle: null,
        venue: row.venue_name ?? row.district_name ?? row.venue_city,
        elo: row.creator_elo,
        href: `/open-matches/${row.id}`,
      });
    }
  }

  const created = myCreatedRes.data?.[0];
  if (created) {
    // Show the accepted opponent's name + ELO when someone already joined.
    let opponentName: string | null = null;
    let opponentElo: number | null = null;
    const { data: acc } = (await supabase
      .from("open_match_applications")
      .select("applicant_id")
      .eq("open_match_id", created.id)
      .eq("status", "accepted")
      .limit(1)) as { data: Array<{ applicant_id: string }> | null };
    if (acc?.[0]) {
      const { data: person } = (await supabase
        .from("public_player_basic")
        .select("display_name, current_elo")
        .eq("id", acc[0].applicant_id)
        .maybeSingle()) as {
        data: { display_name: string | null; current_elo: number } | null;
      };
      opponentName = person?.display_name ?? null;
      opponentElo = person?.current_elo ?? null;
    }
    candidates.push({
      key: `om-${created.id}`,
      source: "playtennis",
      at: created.starts_at,
      hasTime: true,
      live: false,
      liveId: null,
      liveLabels: null,
      title: opponentName
        ? t("home.sparring_with", { name: opponentName })
        : t("start.chip_sparring"),
      subtitle: null,
      venue: created.venue_name ?? created.district_name ?? created.venue_city,
      elo: opponentElo,
      href: `/open-matches/${created.id}`,
    });
  }

  if (myTournamentsRes.ok) {
    for (const row of myTournamentsRes.tournaments) {
      if (row.withdrawn) continue;
      const next = row.next_match;
      if (next && seenMatchIds.has(next.id)) continue;
      if (next?.scheduled_at && next.scheduled_at >= nowIso) {
        candidates.push({
          key: `tm-${next.id}`,
          source: "playtennis",
          at: next.scheduled_at,
          hasTime: true,
          live: false,
          liveId: null,
          liveLabels: null,
          title: t("home.upcoming_match", { name: next.opponent_name ?? row.name }),
          subtitle: row.name,
          venue: null,
          elo: null,
          href: `/m/tournaments/${row.id}`,
        });
      } else if (
        row.application_status === "approved" &&
        (row.status === "registration" || row.status === "in_progress") &&
        row.starts_on >= nowIso.slice(0, 10)
      ) {
        candidates.push({
          key: `t-${row.id}`,
          source: "playtennis",
          at: `${row.starts_on}T00:00:00`,
          hasTime: false,
          live: false,
          liveId: null,
          liveLabels: null,
          title: t("home.tournament_match", { name: row.name }),
          subtitle: null,
          venue: null,
          elo: null,
          href: `/m/tournaments/${row.id}`,
        });
      }
    }
  }

  candidates.sort((a, b) => a.at.localeCompare(b.at));
  const nextEvent = candidates[0] ?? null;
  const laterEvents = candidates.slice(1, 4);

  const closing = regTournaments
    .filter((row) => {
      if (!row.max_participants) return true;
      return row.max_participants - row.participants_count > 0;
    })
    .sort((a, b) => {
      const slotsA = a.max_participants ? a.max_participants - a.participants_count : 999;
      const slotsB = b.max_participants ? b.max_participants - b.participants_count : 999;
      return slotsA - slotsB || a.starts_on.localeCompare(b.starts_on);
    })
    .slice(0, 2);

  // ---------------------------------------------------------------------------
  // Formatting helpers (Europe/Minsk)
  // ---------------------------------------------------------------------------
  const tz = "Europe/Minsk";
  const dayKeyFmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const timeFmt = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: tz,
  });
  const shortDateFmt = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: tz,
  });

  function eventChip(event: UpcomingEvent): string {
    const date = new Date(event.at);
    const dayKey = dayKeyFmt.format(date);
    const todayKey = dayKeyFmt.format(now);
    const tomorrowKey = dayKeyFmt.format(new Date(now.getTime() + 24 * 3600_000));
    const day =
      dayKey === todayKey
        ? t("home.today")
        : dayKey === tomorrowKey
          ? t("home.tomorrow")
          : shortDateFmt.format(date);
    return event.hasTime ? `${day} · ${timeFmt.format(date)}` : day;
  }

  function eventRelative(event: UpcomingEvent): string | null {
    if (!event.hasTime && event.source === "liga_tennisa") return t("home.time_tbd");
    const diffMs = new Date(event.at).getTime() - now.getTime();
    if (diffMs <= 0) return null;
    const minutes = Math.round(diffMs / 60_000);
    if (!event.hasTime || minutes >= 48 * 60) {
      return t("home.in_days", { days: Math.max(1, Math.round(minutes / (24 * 60))) });
    }
    if (minutes >= 60) return t("home.in_hours", { hours: Math.round(minutes / 60) });
    return t("home.in_minutes", { minutes: Math.max(1, minutes) });
  }

  function eventStatus(event: UpcomingEvent) {
    return event.live ? (
      <LiveBadge label={tf("badge.live")} onDark />
    ) : (
      <span className="text-[12px] font-semibold text-white/70">{eventRelative(event)}</span>
    );
  }

  function routeUrl(venue: string | null): string | null {
    if (!venue) return null;
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(venue)}`;
  }

  return (
    <div className="flex min-h-dvh flex-col">
      {/* ---- Dark header: greeting + photo with both ladders ---- */}
      <MDarkHeader radius={26}>
        <HomeRatingCard
          name={me.name}
          avatarUrl={me.avatar}
          pt={ptTile}
          lt={ltTile}
          labels={{
            profile: t("profile.title"),
            pt: t("home.pt_elo_label"),
            lt: t("home.lt_elo_label"),
            aria: (label, elo, delta) => t("home.elo_move_aria", { label, elo, delta }),
            noMove: t("home.elo_no_move"),
            ltLinkTitle: t("home.lt_link_title"),
            ltLinkBody: t("home.lt_link_body"),
            clubRank: clubRank ? t("home.club_rank_line", { rank: clubRank }) : null,
          }}
          top={
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1 pt-0.5">
                <p className="text-[12px] leading-tight text-white/70">
                  {t("home.greeting")} <span aria-hidden>👋</span>
                </p>
                <h1 className="mt-0.5 line-clamp-2 break-words font-display text-[18px] font-extrabold leading-[1.15] tracking-[-0.3px] min-[390px]:text-[19px]">
                  {me.name ?? t("home.player_fallback")}
                </h1>
              </div>
              <Link
                href={"/m/notifications" as never}
                aria-label={t("home.notifications")}
                className="glass-on-dark relative grid h-11 w-11 shrink-0 place-items-center rounded-[13px] transition-opacity active:opacity-85"
              >
                <Bell className="h-[19px] w-[19px]" strokeWidth={1.8} />
                {pendingProposals.length > 0 ? (
                  <span
                    className="absolute right-[7px] top-[7px] grid min-w-[15px] place-items-center rounded-full bg-clay-500 px-[3px] py-[1.5px] font-display text-[8.5px] font-extrabold leading-none text-white"
                    aria-hidden
                  >
                    {pendingProposals.length > 9 ? "9+" : pendingProposals.length}
                  </span>
                ) : (
                  <span
                    className="absolute right-[9px] top-[9px] h-[7px] w-[7px] rounded-full bg-ball-500"
                    aria-hidden
                  />
                )}
              </Link>
            </div>
          }
        />
      </MDarkHeader>

      <MContent className="flex-1 pt-4">
        <LiveScoresProvider initial={liveOverlays}>
          {/* ---- Quick actions ---- */}
          <div className="grid grid-cols-3 gap-2.5">
            <QuickAction href="/m/game" label={t("home.qa_find")} primary>
              <TennisBallIcon className="h-[21px] w-[21px]" />
            </QuickAction>
            <QuickAction href="/m/tournaments" label={t("home.qa_tournaments")}>
              <Trophy className="h-[21px] w-[21px]" strokeWidth={1.8} />
            </QuickAction>
            <QuickAction href="/m/record" label={t("home.qa_record")}>
              <Plus className="h-[21px] w-[21px]" strokeWidth={2.2} />
            </QuickAction>
          </div>

          {/* ---- Needs your reply: incoming match proposals ---- */}
          {pendingProposals.length > 0 ? (
            <>
              <div className="mb-2.5 mt-6 flex items-center gap-2">
                <MEyebrow>{t("home.attention_eyebrow")}</MEyebrow>
                <span className="grid h-[17px] min-w-[17px] place-items-center rounded-full bg-clay-500 px-1 font-display text-[10px] font-extrabold leading-none text-white">
                  {pendingProposals.length}
                </span>
              </div>
              <div className="space-y-2">
                {pendingProposals.slice(0, 3).map((p) => (
                  <div
                    key={p.match_id}
                    className="flex items-center gap-3 rounded-[16px] border border-[rgba(204,90,79,0.25)] bg-white p-3 shadow-[0_1px_2px_rgba(20,60,30,0.04)]"
                  >
                    <MAvatar name={p.from_name} url={p.from_avatar} size={40} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13.5px] font-extrabold leading-tight text-ink-900">
                        {t("home.attention_proposal", {
                          name: p.from_name ?? t("home.player_fallback"),
                        })}
                      </p>
                      {p.message ? (
                        <p className="mt-0.5 truncate text-[11.5px] font-semibold text-ink-500">
                          «{p.message}»
                        </p>
                      ) : null}
                    </div>
                    <Link
                      href={"/me/find/proposals" as never}
                      className="shrink-0 rounded-[11px] bg-grass-600 px-3.5 py-2 font-display text-[12.5px] font-extrabold text-white transition-opacity active:opacity-85"
                    >
                      {t("home.attention_reply")}
                    </Link>
                  </div>
                ))}
              </div>
            </>
          ) : null}

          {/* ---- «Ближайшие»: hidden entirely when nothing is planned ---- */}
          {nextEvent ? (
            <section aria-label={t("home.upcoming_eyebrow")}>
              <div className="mb-2.5 mt-6 flex items-center justify-between">
                <MEyebrow>{t("home.upcoming_eyebrow")}</MEyebrow>
                <Link
                  href={"/m/game?tab=mine" as never}
                  className="-my-2 inline-flex min-h-[44px] items-center gap-1 text-[12.5px] font-extrabold text-grass-600 transition-opacity active:opacity-85"
                >
                  {t("home.my_events")}
                  <ArrowRight className="h-3.5 w-3.5" strokeWidth={2.4} />
                </Link>
              </div>
              <div
                className="relative overflow-hidden rounded-[18px] p-4 text-white"
                style={{
                  background:
                    nextEvent.source === "liga_tennisa"
                      ? "linear-gradient(135deg,#1C2541,#3A506B)"
                      : "linear-gradient(135deg,#1C6B40,#2A9556)",
                }}
              >
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0"
                  style={{
                    background:
                      "radial-gradient(50% 60% at 96% 0%, rgba(195,232,79,0.25) 0%, transparent 70%)",
                  }}
                />
                <div className="relative">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-white/[0.18] px-2.5 py-1 text-[11px] font-extrabold uppercase leading-none tracking-[0.4px]">
                      {eventChip(nextEvent)}
                    </span>
                    {nextEvent.liveId && nextEvent.liveLabels ? (
                      <LiveScoreStatus
                        id={nextEvent.liveId}
                        initial={liveOverlays[nextEvent.liveId]}
                        hasResult={false}
                        nowIso={nowIso}
                        labels={nextEvent.liveLabels}
                        variant="text"
                        onDark
                        fallback={eventStatus(nextEvent)}
                      />
                    ) : (
                      eventStatus(nextEvent)
                    )}
                    <span className="ml-auto">
                      <SourceBadge source={nextEvent.source} t={tf} />
                    </span>
                  </div>
                  <p className="mt-2.5 font-display text-[18.5px] font-extrabold leading-tight">
                    {nextEvent.title}
                  </p>
                  {nextEvent.subtitle ? (
                    <p className="mt-1 truncate text-[12.5px] font-semibold text-white/75">
                      {nextEvent.subtitle}
                    </p>
                  ) : null}
                  {nextEvent.venue || nextEvent.elo ? (
                    <p className="mt-1.5 flex items-center gap-3 text-[12.5px] font-semibold text-white/75">
                      {nextEvent.venue ? (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-[13px] w-[13px]" strokeWidth={2} />
                          {nextEvent.venue}
                        </span>
                      ) : null}
                      {nextEvent.elo ? (
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                          <TrendingUp className="h-[13px] w-[13px]" strokeWidth={2.2} />
                          ELO {nextEvent.elo}
                        </span>
                      ) : null}
                    </p>
                  ) : null}
                  <div className="mt-3.5 flex gap-2">
                    <Link
                      href={nextEvent.href as never}
                      className="flex h-[46px] flex-1 items-center justify-center rounded-[13px] bg-white font-display text-[14.5px] font-extrabold text-grass-700 transition-opacity active:opacity-85"
                    >
                      {t("home.open_match")}
                    </Link>
                    {nextEvent.liveId ? (
                      <Link
                        href={`/m/live/${nextEvent.liveId}` as never}
                        className="glass-on-dark flex h-[46px] items-center justify-center rounded-[13px] px-4 font-display text-[14px] font-bold transition-opacity active:opacity-85"
                      >
                        {tf("live_score.keep")}
                      </Link>
                    ) : null}
                    {routeUrl(nextEvent.venue) ? (
                      <a
                        href={routeUrl(nextEvent.venue) as string}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="glass-on-dark flex h-[46px] items-center justify-center rounded-[13px] px-4 font-display text-[14px] font-bold transition-opacity active:opacity-85"
                      >
                        {t("home.route")}
                      </a>
                    ) : null}
                  </div>
                </div>
              </div>
              {laterEvents.length > 0 ? (
                <ul className="mt-2 space-y-2">
                  {laterEvents.map((ev) => (
                    <li key={ev.key}>
                      <Link
                        href={ev.href as never}
                        className="flex min-h-[56px] items-center gap-3 rounded-[15px] border border-[rgba(20,60,30,0.06)] bg-white px-3 py-2.5 shadow-[0_1px_2px_rgba(20,60,30,0.04)] transition-opacity active:opacity-85"
                      >
                        <span className="w-[62px] shrink-0 text-center font-mono text-[11px] font-bold tabular-nums leading-tight text-grass-700">
                          {eventChip(ev)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13.5px] font-extrabold text-ink-900">
                            {ev.title}
                          </span>
                          <span className="mt-0.5 flex min-w-0 items-center gap-1.5">
                            {ev.liveId && ev.liveLabels ? (
                              <LiveScoreStatus
                                id={ev.liveId}
                                initial={liveOverlays[ev.liveId]}
                                hasResult={false}
                                nowIso={nowIso}
                                labels={ev.liveLabels}
                                variant="text"
                                className="shrink-0"
                                fallback={
                                  ev.live ? <LiveBadge label={tf("badge.live")} size="sm" /> : null
                                }
                              />
                            ) : null}
                            <SourceBadge source={ev.source} t={tf} />
                            {ev.subtitle || ev.venue ? (
                              <span className="truncate text-[11.5px] font-semibold text-ink-500">
                                {ev.subtitle ?? ev.venue}
                              </span>
                            ) : null}
                          </span>
                        </span>
                        <ChevronRight
                          className="h-[18px] w-[18px] shrink-0 text-[#A7B5A9]"
                          strokeWidth={2}
                        />
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}

          {/* ---- «Матчи сейчас»: the shared feed around now ---- */}
          <Suspense
            fallback={
              <HomeLiveMatchesSkeleton title={t("home.live_eyebrow")} all={t("home.live_all")} />
            }
          >
            <HomeLiveMatches locale={locale} />
          </Suspense>

          {/* ---- Tournaments closing registration ---- */}
          {closing.length > 0 ? (
            <>
              <MEyebrow className="mb-2.5 mt-6">{t("home.closing_eyebrow")}</MEyebrow>
              <ul className="space-y-[9px]">
                {closing.map((row) => {
                  const slots = row.max_participants
                    ? row.max_participants - row.participants_count
                    : null;
                  return (
                    <li key={row.id}>
                      <Link
                        href={`/m/tournaments/${row.id}` as never}
                        className="flex items-center gap-3 rounded-[15px] border border-[rgba(20,60,30,0.06)] bg-white p-3 shadow-[0_1px_2px_rgba(20,60,30,0.04)] transition-opacity active:opacity-85"
                      >
                        <span
                          className="grid h-11 w-11 shrink-0 place-items-center rounded-[13px] text-grass-600"
                          style={{ background: "linear-gradient(135deg,#E7F4D9,#D3ECC4)" }}
                        >
                          <Trophy className="h-[21px] w-[21px]" strokeWidth={1.8} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[14px] font-extrabold text-ink-900">
                            {row.name}
                          </p>
                          <p className="mt-0.5 truncate text-[11.5px] font-semibold text-ink-500">
                            {[
                              shortDateFmt.format(new Date(row.starts_on)),
                              slots !== null
                                ? t("home.slots_left", { count: slots })
                                : t("home.registration_open"),
                            ].join(" · ")}
                          </p>
                        </div>
                        <ChevronRight
                          className="h-[18px] w-[18px] shrink-0 text-[#A7B5A9]"
                          strokeWidth={2}
                        />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : null}
        </LiveScoresProvider>
      </MContent>

      <MTabBar labels={getMobileTabLabels(t)} playLabels={getMobilePlayLabels(t)} authed />
    </div>
  );
}

function QuickAction({
  href,
  label,
  primary = false,
  children,
}: {
  href: string;
  label: string;
  primary?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href as never}
      className="flex flex-col items-center gap-2 rounded-[16px] border border-[rgba(20,60,30,0.06)] bg-white px-2 py-3.5 shadow-[0_1px_2px_rgba(20,60,30,0.04)] transition-opacity active:opacity-85"
    >
      <span
        className={`grid h-11 w-11 place-items-center rounded-[13px] ${
          primary ? "text-white" : "text-grass-600"
        }`}
        style={{
          background: primary
            ? "linear-gradient(135deg,#1C6B40,#2A9556)"
            : "linear-gradient(135deg,#E7F4D9,#D3ECC4)",
        }}
      >
        {children}
      </span>
      <span className="font-display text-[12.5px] font-extrabold leading-none text-ink-900">
        {label}
      </span>
    </Link>
  );
}
