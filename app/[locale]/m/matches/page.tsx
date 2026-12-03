import { setRequestLocale, getTranslations } from "next-intl/server";
import { CalendarDays, Trophy, Users } from "lucide-react";
import { Link } from "@/i18n/routing";
import { MTabBar } from "@/components/mobile/m-tab-bar";
import { MContent, MEmptyState, MSegment, MStickyHeader } from "@/components/mobile/m-ui";
import {
  MFilterChips,
  MFilterTool,
  MSearchTool,
  type MFilterGroup,
} from "@/components/mobile/m-header-tools";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadMyRatingTab, type RatingMatchRow } from "@/lib/rating/history";
import { computeRecord, formatSetsScore } from "@/lib/mobile/format";
import { MatchTimeline } from "@/components/match/match-timeline";
import { parseTimelineRequest } from "@/lib/matches/timeline";
import { feedQueryString, hasActiveFilters, parseFeedFilters } from "@/lib/matches/feed";
import { loadFeedPlayer, loadMatchFeedCities, loadMatchTimeline } from "@/lib/matches/feed-query";
import { MPlayerSearchPanel, MPlayerSearchTool } from "@/components/mobile/m-player-search-tool";
import { getMobilePlayLabels, getMobileTabLabels } from "../tab-labels";

// =============================================================================
// Screen 08 — Матчи · история (ТЗ Mobile §7.08).
// Sticky header «Матчи» + search + filter, group-by segment (По дате /
// Турниры / Клубы), dark summary card (сыграно · баланс · винрейт · форма),
// grouped match rows with W/L badges, score and ±ELO.
// Scope «Все матчи» is the default for everyone (no ?scope, so the bottom
// tab's prefetched /m/matches is the same cache entry) and shows the public
// feed of PlayTennis + Liga Tennisa matches (lib/matches/feed.ts). The
// personal history above is reachable only via an explicit ?scope=mine.
// =============================================================================

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

type Scope = "all" | "mine";

function scopeSegment(t: (key: string) => string, scope: Scope) {
  return (
    <MSegment
      items={[
        {
          label: t("matches.scope_all"),
          href: "/m/matches",
          active: scope === "all",
        },
        {
          label: t("matches.scope_mine"),
          href: "/m/matches?scope=mine",
          active: scope === "mine",
        },
      ]}
    />
  );
}

export default async function MobileMatchesPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const rawSp = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("mobile");

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const scope: Scope = rawSp.scope === "mine" ? "mine" : "all";
  if (scope === "all") {
    return <AllMatchesScreen locale={locale} sp={rawSp} authed={!!user} />;
  }

  const sp = {
    group: typeof rawSp.group === "string" ? rawSp.group : undefined,
    q: typeof rawSp.q === "string" ? rawSp.q : undefined,
    result: typeof rawSp.result === "string" ? rawSp.result : undefined,
    period: typeof rawSp.period === "string" ? rawSp.period : undefined,
  };
  const group =
    sp.group === "tournaments" ? "tournaments" : sp.group === "clubs" ? "clubs" : "date";

  // Two independent ladders → two loads, merged into one timeline. Each row
  // carries is_doubles + partner names, so the list can label pair matches.
  const [singlesTab, doublesTab] = user
    ? await Promise.all([loadMyRatingTab("singles"), loadMyRatingTab("doubles")])
    : [null, null];
  let matches = [...(singlesTab?.recentMatches ?? []), ...(doublesTab?.recentMatches ?? [])]
    .filter((m) => m.outcome === "completed")
    .sort((a, b) => Date.parse(b.played_at) - Date.parse(a.played_at));

  // -- Filters ---------------------------------------------------------------
  const q = sp.q?.trim().toLowerCase() ?? "";
  if (q) {
    matches = matches.filter((m) => (m.opponent.display_name ?? "").toLowerCase().includes(q));
  }
  if (sp.result === "wins") matches = matches.filter((m) => m.i_am_winner === true);
  if (sp.result === "losses") matches = matches.filter((m) => m.i_am_winner === false);
  if (sp.period === "30" || sp.period === "90") {
    const cutoff = Date.now() - Number(sp.period) * 24 * 3600_000;
    matches = matches.filter((m) => Date.parse(m.played_at) >= cutoff);
  }

  // -- Summary ---------------------------------------------------------------
  const record = computeRecord(matches.map((m) => m.i_am_winner));
  const form = matches.slice(0, 5).map((m) => m.i_am_winner === true);

  // -- Club names for the "Клубы" grouping ------------------------------------
  const tournamentIds = Array.from(
    new Set(matches.map((m) => m.tournament_id).filter((x): x is string => !!x)),
  );
  const clubNameByTournament = new Map<string, string>();
  if (group === "clubs" && tournamentIds.length > 0) {
    const { data } = (await supabase
      .from("tournaments")
      .select("id, club_id, clubs(name)")
      .in("id", tournamentIds)) as {
      data: Array<{
        id: string;
        club_id: string | null;
        clubs: { name: string } | Array<{ name: string }> | null;
      }> | null;
    };
    for (const row of data ?? []) {
      const club = Array.isArray(row.clubs) ? row.clubs[0] : row.clubs;
      if (club?.name) clubNameByTournament.set(row.id, club.name);
    }
  }

  // -- Grouping ---------------------------------------------------------------
  const monthFmt = new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "Europe/Minsk",
  });

  const groupKeyOf = (m: RatingMatchRow): string => {
    if (group === "tournaments") return m.tournament_name ?? t("matches.group_friendly");
    if (group === "clubs") {
      return (
        (m.tournament_id ? clubNameByTournament.get(m.tournament_id) : null) ??
        t("matches.group_no_club")
      );
    }
    const label = monthFmt.format(new Date(m.played_at));
    return label.charAt(0).toUpperCase() + label.slice(1);
  };

  const groupOrder: string[] = [];
  const groups = new Map<string, RatingMatchRow[]>();
  for (const m of matches) {
    const key = groupKeyOf(m);
    if (!groups.has(key)) {
      groupOrder.push(key);
      groups.set(key, []);
    }
    groups.get(key)!.push(m);
  }

  const dateFmt = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "Europe/Minsk",
  });

  const segHref = (nextGroup: string) => {
    const next = new URLSearchParams({ scope: "mine" });
    if (nextGroup !== "date") next.set("group", nextGroup);
    for (const key of ["q", "result", "period"] as const) {
      if (sp[key]) next.set(key, sp[key] as string);
    }
    const qs = next.toString();
    return `/m/matches${qs ? `?${qs}` : ""}`;
  };

  return (
    <div className="flex min-h-dvh flex-col">
      <MStickyHeader
        title={t("matches.title")}
        actions={
          <>
            <MSearchTool
              placeholder={t("matches.search_placeholder")}
              ariaLabel={t("common.search")}
            />
            <MFilterTool
              title={t("common.filters")}
              applyLabel={t("common.apply")}
              resetLabel={t("common.reset")}
              anyLabel={t("common.any")}
              ariaLabel={t("common.filters")}
              groups={[
                {
                  param: "result",
                  label: t("matches.filter_result"),
                  options: [
                    { value: "wins", label: t("matches.result_wins") },
                    { value: "losses", label: t("matches.result_losses") },
                  ],
                },
                {
                  param: "period",
                  label: t("matches.filter_period"),
                  options: [
                    { value: "30", label: t("matches.period_30") },
                    { value: "90", label: t("matches.period_90") },
                  ],
                },
              ]}
            />
          </>
        }
      >
        <div className="mt-3 space-y-2">
          {scopeSegment(t, "mine")}
          <MSegment
            items={[
              { label: t("matches.seg_date"), href: segHref("date"), active: group === "date" },
              {
                label: t("matches.seg_tournaments"),
                href: segHref("tournaments"),
                active: group === "tournaments",
              },
              { label: t("matches.seg_clubs"), href: segHref("clubs"), active: group === "clubs" },
            ]}
          />
        </div>
      </MStickyHeader>

      <MContent className="flex-1 pt-4">
        {!user ? (
          <MEmptyState
            title={t("common.login_required_title")}
            body={t("common.login_required_body")}
            cta={t("common.login")}
            href="/login"
          />
        ) : (
          <>
            <div
              className="relative overflow-hidden rounded-[16px] p-4 text-white"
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
              <div className="relative flex items-center justify-between gap-3">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[1.2px] text-white/60">
                    {t("matches.summary_played")}
                  </p>
                  <p className="mt-1 font-mono text-[20px] font-bold tabular-nums">
                    {record.played}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[1.2px] text-white/60">
                    {t("matches.summary_balance")}
                  </p>
                  <p className="mt-1 font-mono text-[20px] font-bold tabular-nums text-ball-500">
                    {record.wins}–{record.losses}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[1.2px] text-white/60">
                    {t("matches.summary_winrate")}
                  </p>
                  <p className="mt-1 font-mono text-[20px] font-bold tabular-nums">
                    {record.winrate != null ? `${record.winrate}%` : "—"}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[1.2px] text-white/60">
                    {t("matches.summary_form")}
                  </p>
                  <div className="mt-2.5 flex items-center gap-1.5">
                    {form.length === 0 ? (
                      <span className="text-[12px] text-white/50">—</span>
                    ) : (
                      form.map((won, i) => (
                        <span
                          key={i}
                          className="inline-block h-2 w-2 rounded-full"
                          style={{ background: won ? "#C3E84F" : "#FF8A7A" }}
                        />
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>

            {matches.length === 0 ? (
              <div className="mt-4">
                <MEmptyState
                  title={t("matches.empty_title")}
                  body={t("matches.empty_body")}
                  cta={t("feed.find_game")}
                  href="/m/game"
                />
              </div>
            ) : (
              <div className="mt-5 space-y-5">
                {groupOrder.map((key) => {
                  const list = groups.get(key)!;
                  const eloSum = list.reduce((sum, m) => sum + (m.delta ?? 0), 0);
                  return (
                    <section key={key}>
                      <div className="mb-2 flex items-center gap-2">
                        <span className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-[7px] bg-pt-icon text-grass-600">
                          {group === "tournaments" ? (
                            <Trophy className="h-3 w-3" strokeWidth={2} />
                          ) : group === "clubs" ? (
                            <Users className="h-3 w-3" strokeWidth={2} />
                          ) : (
                            <CalendarDays className="h-3 w-3" strokeWidth={2} />
                          )}
                        </span>
                        <p className="min-w-0 flex-1 truncate text-[13px] font-extrabold text-ink-900">
                          {key}
                          <span className="ml-1.5 font-mono text-[11px] font-bold text-[#8AA093]">
                            {list.length}
                          </span>
                        </p>
                        {eloSum !== 0 ? (
                          <span
                            className={`font-mono text-[12px] font-bold tabular-nums ${
                              eloSum > 0 ? "text-grass-600" : "text-clay-500"
                            }`}
                          >
                            {eloSum > 0 ? `+${eloSum}` : eloSum}
                          </span>
                        ) : null}
                      </div>

                      <ul className="space-y-[8px]">
                        {list.map((m) => (
                          <li
                            key={m.id}
                            className="flex items-center gap-3 rounded-[14px] border border-[rgba(20,60,30,0.06)] bg-white px-3 py-2.5 shadow-[0_1px_2px_rgba(20,60,30,0.04)]"
                          >
                            <span
                              className={`grid h-7 w-7 shrink-0 place-items-center rounded-[9px] text-[12.5px] font-extrabold ${
                                m.i_am_winner
                                  ? "bg-grass-50 text-[#2C7A4C]"
                                  : "bg-clay-100 text-clay-500"
                              }`}
                            >
                              {m.i_am_winner ? t("common.result_w") : t("common.result_l")}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[14px] font-bold text-ink-900">
                                {m.opponent.display_name ? (
                                  <Link
                                    /* No /m/players route — web profile is responsive. */
                                    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
                                    href={`/players/${m.opponent.id}` as any}
                                    className="transition-opacity active:opacity-85"
                                  >
                                    {m.opponent.display_name}
                                  </Link>
                                ) : (
                                  t("common.player_unknown")
                                )}
                                {m.is_doubles && m.opponent_partner_name
                                  ? ` / ${m.opponent_partner_name}`
                                  : null}
                              </p>
                              <p className="mt-0.5 truncate text-[11px] font-semibold text-ink-500">
                                {[
                                  dateFmt.format(new Date(m.played_at)),
                                  m.is_doubles ? t("matches.doubles_badge") : null,
                                  m.tournament_name ?? t("feed.friendly_match"),
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                            </div>
                            <div className="flex shrink-0 flex-col items-end gap-0.5">
                              <span className="font-mono text-[13.5px] font-bold tabular-nums text-ink-700">
                                {formatSetsScore(m.sets, m.is_p1) || t("matches.no_score")}
                              </span>
                              {m.delta != null ? (
                                <span
                                  className={`font-mono text-[11px] font-bold tabular-nums ${
                                    m.delta >= 0 ? "text-grass-600" : "text-clay-500"
                                  }`}
                                >
                                  {m.delta >= 0 ? `+${m.delta}` : m.delta}
                                </span>
                              ) : null}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </section>
                  );
                })}
              </div>
            )}
          </>
        )}
      </MContent>

      <MTabBar labels={getMobileTabLabels(t)} playLabels={getMobilePlayLabels(t)} authed={!!user} />
    </div>
  );
}

async function AllMatchesScreen({
  locale,
  sp,
  authed,
}: {
  locale: string;
  sp: Record<string, string | string[] | undefined>;
  authed: boolean;
}) {
  const t = await getTranslations("mobile");
  const tf = await getTranslations("matchFeed");
  const filters = parseFeedFilters(sp);
  const request = parseTimelineRequest(sp);
  const now = new Date();
  const [feed, cities, selectedPlayer] = await Promise.all([
    loadMatchTimeline(filters, request, now),
    loadMatchFeedCities(),
    loadFeedPlayer(filters.player),
  ]);
  const withScope = (qs: string) => `/m/matches${qs}`;
  const active = hasActiveFilters(filters);
  const filterGroups: MFilterGroup[] = [
    {
      param: "period",
      label: tf("filter.period_label"),
      options: (["today", "week", "month"] as const).map((p) => ({
        value: p,
        label: tf(`filter.period.${p}`),
      })),
    },
    {
      param: "source",
      label: tf("filter.source_label"),
      options: (["playtennis", "liga_tennisa"] as const).map((s) => ({
        value: s,
        label: tf(`filter.source.${s}`),
      })),
    },
    {
      param: "status",
      label: tf("filter.status_label"),
      options: (["played", "upcoming"] as const).map((s) => ({
        value: s,
        label: tf(`filter.status.${s}`),
      })),
    },
    ...(cities.length > 1
      ? [
          {
            param: "city",
            label: tf("filter.city_label"),
            options: cities.map((c) => ({ value: c, label: c })),
          },
        ]
      : []),
  ];

  return (
    <div className="flex min-h-dvh flex-col">
      <MStickyHeader
        title={t("matches.title")}
        actions={
          <>
            <MPlayerSearchTool />
            <MFilterTool
              title={t("common.filters")}
              applyLabel={t("common.apply")}
              resetLabel={t("common.reset")}
              anyLabel={t("common.any")}
              ariaLabel={t("common.filters")}
              groups={filterGroups}
            />
          </>
        }
      >
        <MPlayerSearchPanel selected={selectedPlayer} />
        <MFilterChips groups={filterGroups} removeLabel={tf("filter.remove")} className="mt-2.5" />
        {authed ? <div className="mt-3">{scopeSegment(t, "all")}</div> : null}
      </MStickyHeader>

      <MContent className="flex-1 pt-3">
        <p className="mb-2 text-[12px] font-semibold tabular-nums text-ink-500">
          {tf("filter.found", { count: feed.total })}
        </p>
        {feed.failed ? (
          <MEmptyState
            title={tf("error.title")}
            body={tf("error.body")}
            cta={tf("error.cta")}
            href={withScope(feedQueryString(filters))}
          />
        ) : feed.matches.length === 0 ? (
          active ? (
            <MEmptyState
              title={tf("empty.filtered_title")}
              body={tf("empty.filtered_body")}
              cta={tf("empty.filtered_cta")}
              href="/m/matches"
            />
          ) : (
            <MEmptyState
              title={tf("empty.title")}
              body={tf("empty.body")}
              cta={tf("empty.cta")}
              href={authed ? "/me/matches" : "/login"}
            />
          )
        ) : (
          <MatchTimeline
            key={`${feedQueryString(filters)}|${request.kind}`}
            initial={feed.matches}
            hasBefore={feed.hasBefore}
            hasAfter={feed.hasAfter}
            basePath="/m/matches"
            filtersQs={feedQueryString(filters).slice(1)}
            nowIso={now.toISOString()}
            locale={locale}
            autoScroll={request.kind === "around"}
            variant="mobile"
          />
        )}
        <p className="mt-5 text-[11px] leading-snug text-ink-400">{tf("source_note")}</p>
      </MContent>

      <MTabBar labels={getMobileTabLabels(t)} playLabels={getMobilePlayLabels(t)} authed={authed} />
    </div>
  );
}
