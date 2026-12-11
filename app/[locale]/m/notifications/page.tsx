import { setRequestLocale, getTranslations } from "next-intl/server";
import { z } from "zod";
import {
  BadgeCheck,
  Bell,
  CalendarDays,
  CheckCheck,
  ChevronRight,
  ClipboardList,
  GraduationCap,
  KeyRound,
  Trophy,
  UserCheck,
  Users,
  type LucideIcon,
} from "lucide-react";
import { Link } from "@/i18n/routing";
import { MTabBar } from "@/components/mobile/m-tab-bar";
import { MAvatar, MContent, MEmptyState, MEyebrow, MSubHeader } from "@/components/mobile/m-ui";
import {
  ACTIONABLE_SOURCES,
  ATTENTION_HREFS,
  attentionTotal,
  dedupeOutboxRows,
  isUnreadNotification,
  loadAttentionCounts,
  loadLiveScoreApprovals,
  loadPendingProposals,
} from "@/lib/notifications/attention";
import { TennisBallIcon } from "@/components/mobile/m-icons";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { notificationHref } from "@/lib/notifications/link";
import { MY_MATCH_TEMPLATES, type MyMatchTemplate } from "@/lib/notifications/my-matches";
import { myMatchMessage } from "@/lib/notifications/my-match-copy";
import { getMobilePlayLabels, getMobileTabLabels } from "../tab-labels";
import { MarkNotificationsSeen } from "./mark-seen";

// =============================================================================
// Screen «Уведомления» (design «PlayTennis Screens», экран G).
// «Требует внимания» on top: every actionable attention source (proposals,
// score confirmations, live-score approvals, applications, offers) with its
// action — the same counts as the «Ещё» badges. Below, the feed: «Новые»
// (unread since the last visit — opening the screen marks them read), then
// Сегодня / Ранее. The icon badge encodes the type (игра / занятие / турнир /
// клуб). Source — `notifications_outbox` (RLS: recipient reads their own
// rows); one event queued to several channels is shown once.
// =============================================================================

type Props = { params: Promise<{ locale: string }> };

const PayloadSchema = z.record(z.string(), z.unknown());

const KNOWN_TEMPLATES = [
  "booking_confirmed",
  "booking_cancelled",
  "booking_reminder_24h",
  "match_proposal",
  "match_accepted",
  "match_result_reported",
  "tournament_application_submitted",
  "tournament_application_approved",
  "tournament_application_rejected",
  "tournament_starting_24h",
  "tournament_match_scheduled",
  "club_application_submitted",
  "club_application_approved",
  "club_application_rejected",
  "club_member_kicked",
  "club_ownership_offered",
  "venue_comment_added",
  ...MY_MATCH_TEMPLATES,
] as const;

type KnownTemplate = (typeof KNOWN_TEMPLATES)[number];

function isKnownTemplate(value: string): value is KnownTemplate {
  return (KNOWN_TEMPLATES as readonly string[]).includes(value);
}

function isMyMatchTemplate(value: string): value is MyMatchTemplate {
  return (MY_MATCH_TEMPLATES as readonly string[]).includes(value);
}

function pickString(payload: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return null;
}

export default async function MobileNotificationsPage({ params }: Props) {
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

  const header = (
    <MSubHeader title={t("notifications.title")} backHref="/m/more" backLabel={t("common.back")} />
  );

  if (!user) {
    return (
      <div className="flex min-h-dvh flex-col">
        {header}
        <MContent className="flex-1 pt-5">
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

  const now = new Date();
  const [{ data: rows }, pendingProposals, counts, profileRes, liveApprovals] = await Promise.all([
    supabase
      .from("notifications_outbox")
      .select("id, template, payload, link_url, created_at")
      .eq("recipient_id", user.id)
      .order("created_at", { ascending: false })
      .limit(60) as unknown as Promise<{
      data: Array<{
        id: string;
        template: string;
        payload: unknown;
        link_url: string | null;
        created_at: string;
      }> | null;
    }>,
    loadPendingProposals(supabase, user.id),
    loadAttentionCounts(supabase, user.id, now),
    supabase
      .from("profiles")
      .select("notifications_seen_at")
      .eq("id", user.id)
      .maybeSingle() as unknown as Promise<{
      data: { notifications_seen_at: string | null } | null;
    }>,
    loadLiveScoreApprovals(supabase, user.id, now),
  ]);
  const seenAt = profileRes.data?.notifications_seen_at ?? null;

  const liveTournamentNames = new Map<string, string>();
  if (liveApprovals.length > 0) {
    const { data: tours } = (await supabase
      .from("tournaments")
      .select("id, name")
      .in("id", Array.from(new Set(liveApprovals.map((a) => a.tournament_id))))) as {
      data: Array<{ id: string; name: string }> | null;
    };
    for (const row of tours ?? []) liveTournamentNames.set(row.id, row.name);
  }

  const items = dedupeOutboxRows(rows ?? []);
  const attentionCount = attentionTotal(counts, ACTIONABLE_SOURCES);

  type ActionRow = {
    key: string;
    icon: LucideIcon;
    title: string;
    body: string | null;
    cta: string;
    href: string;
  };
  const actionRows: ActionRow[] = [
    ...(counts.score_confirmations > 0
      ? [
          {
            key: "score",
            icon: CheckCheck,
            title: t("notifications.act_score_title"),
            body: t("notifications.act_score_body", { count: counts.score_confirmations }),
            cta: t("notifications.act_confirm"),
            href: ATTENTION_HREFS.score_confirmations,
          },
        ]
      : []),
    ...liveApprovals.map((a) => ({
      key: `live-${a.match_id}`,
      icon: BadgeCheck,
      title: t("notifications.act_live_title"),
      body: liveTournamentNames.get(a.tournament_id) ?? null,
      cta: t("notifications.act_approve"),
      href: `/m/live/${a.match_id}`,
    })),
    ...(counts.tournament_applications > 0
      ? [
          {
            key: "tournament-apps",
            icon: ClipboardList,
            title: t("notifications.act_tournament_apps_title"),
            body: t("notifications.act_apps_body", { count: counts.tournament_applications }),
            cta: t("notifications.act_review"),
            href: ATTENTION_HREFS.tournament_applications,
          },
        ]
      : []),
    ...(counts.club_requests > 0
      ? [
          {
            key: "club-requests",
            icon: KeyRound,
            title: t("notifications.act_club_requests_title"),
            body: t("notifications.act_apps_body", { count: counts.club_requests }),
            cta: t("notifications.act_review"),
            href: ATTENTION_HREFS.club_requests,
          },
        ]
      : []),
    ...(counts.club_ownership_offers > 0
      ? [
          {
            key: "ownership",
            icon: UserCheck,
            title: t("notifications.act_ownership_title"),
            body: null,
            cta: t("home.attention_reply"),
            href: ATTENTION_HREFS.club_ownership_offers,
          },
        ]
      : []),
    ...(counts.coach_applications > 0
      ? [
          {
            key: "coach-apps",
            icon: GraduationCap,
            title: t("notifications.act_coach_apps_title"),
            body: t("notifications.act_apps_body", { count: counts.coach_applications }),
            cta: t("notifications.act_review"),
            href: ATTENTION_HREFS.coach_applications,
          },
        ]
      : []),
  ];

  const dayKeyFmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Minsk",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const timeFmt = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Minsk",
  });
  const dateFmt = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "Europe/Minsk",
  });

  const todayKey = dayKeyFmt.format(now);
  const unread = items.filter((r) => isUnreadNotification(r, seenAt, now));
  const read = items.filter((r) => !isUnreadNotification(r, seenAt, now));
  const today = read.filter((r) => dayKeyFmt.format(new Date(r.created_at)) === todayKey);
  const earlier = read.filter((r) => dayKeyFmt.format(new Date(r.created_at)) !== todayKey);

  const renderRow = (row: (typeof items)[number]) => {
    const payload = PayloadSchema.safeParse(row.payload);
    const data = payload.success ? payload.data : {};
    const myMatch = isMyMatchTemplate(row.template)
      ? myMatchMessage(row.template, locale === "en" ? "en" : "ru", row.payload)
      : null;
    const title =
      myMatch?.subject ??
      (isKnownTemplate(row.template)
        ? t(`notifications.tpl_${row.template}` as never)
        : t("notifications.tpl_generic"));
    const opponent = pickString(data, ["opponent_name"]);
    const tournament = pickString(data, ["tournament_name"]);
    const detail = myMatch
      ? myMatch.detail
      : row.template === "tournament_match_scheduled" && opponent && tournament
        ? t("notifications.detail_match", { tournament, opponent })
        : row.template === "match_result_reported"
          ? pickString(data, ["score"])
          : pickString(data, ["name", "tournament_name", "venue", "club_name", "court"]);
    const href = notificationHref({
      template: row.template,
      payload: row.payload,
      linkUrl: row.link_url,
      mobile: true,
    });
    const fresh = isUnreadNotification(row, seenAt, now);
    const isToday = dayKeyFmt.format(new Date(row.created_at)) === todayKey;

    const tone = row.template.startsWith("booking")
      ? "bg-sun-50 text-sun-600"
      : row.template.startsWith("club")
        ? "bg-pt-icon text-grass-600"
        : "bg-pt-icon text-grass-600";
    const Icon = row.template.startsWith("booking") ? (
      <CalendarDays className="h-[17px] w-[17px]" strokeWidth={1.8} />
    ) : row.template.startsWith("match") || row.template.startsWith("my_match") ? (
      <TennisBallIcon className="h-[17px] w-[17px]" />
    ) : row.template.startsWith("tournament") ? (
      <Trophy className="h-[17px] w-[17px]" strokeWidth={1.8} />
    ) : row.template.startsWith("club") ? (
      <Users className="h-[17px] w-[17px]" strokeWidth={1.8} />
    ) : (
      <Bell className="h-[17px] w-[17px]" strokeWidth={1.8} />
    );

    const inner = (
      <>
        <span
          className={`grid h-[36px] w-[36px] shrink-0 place-items-center rounded-[11px] ${tone}`}
        >
          {Icon}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-extrabold leading-[1.3] text-ink-900">{title}</p>
          {detail ? (
            <p className="mt-0.5 line-clamp-2 text-[11.5px] font-semibold text-ink-500">{detail}</p>
          ) : null}
        </div>
        <span className="flex shrink-0 items-center gap-1.5 pt-0.5 text-[10.5px] font-semibold text-[#8AA093]">
          {isToday
            ? timeFmt.format(new Date(row.created_at))
            : dateFmt.format(new Date(row.created_at))}
          {fresh ? (
            <span className="h-[7px] w-[7px] rounded-full bg-grass-500" aria-hidden />
          ) : null}
          {href ? (
            <ChevronRight className="h-[14px] w-[14px] text-[#8AA093]" strokeWidth={2} />
          ) : null}
        </span>
      </>
    );

    const cardCls = [
      "flex items-start gap-3 rounded-[15px] border bg-white p-[13px] shadow-[0_1px_2px_rgba(20,60,30,0.04)]",
      fresh ? "border-[rgba(28,122,70,0.22)]" : "border-[rgba(20,60,30,0.06)]",
    ].join(" ");

    return (
      <li key={row.id}>
        {href ? (
          <Link
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            href={href as any}
            className={`${cardCls} transition-colors active:bg-[#F4F8F4]`}
          >
            {inner}
          </Link>
        ) : (
          <div className={cardCls}>{inner}</div>
        )}
      </li>
    );
  };

  return (
    <div className="flex min-h-dvh flex-col">
      {header}
      <MContent className="flex-1 pt-4">
        {counts.notifications > 0 ? <MarkNotificationsSeen /> : null}
        {attentionCount > 0 ? (
          <div id="attention" className="mb-5 scroll-mt-4">
            <div className="mb-2 flex items-center gap-2">
              <MEyebrow>{t("notifications.attention_eyebrow")}</MEyebrow>
              <CountPill value={attentionCount} />
            </div>
            <ul className="space-y-[8px]">
              {pendingProposals.map((p) => (
                <li key={p.match_id}>
                  <div className={ACTION_CARD}>
                    <MAvatar name={p.from_name} url={p.from_avatar} size={36} />
                    <div className="min-w-0 flex-1">
                      <p className="text-[13.5px] font-extrabold leading-[1.3] text-ink-900">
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
                    <Link href={ATTENTION_HREFS.proposals as never} className={ACTION_CTA}>
                      {t("home.attention_reply")}
                    </Link>
                  </div>
                </li>
              ))}
              {actionRows.map((row) => {
                const Icon = row.icon;
                return (
                  <li key={row.key}>
                    <div className={ACTION_CARD}>
                      <span className="grid h-[36px] w-[36px] shrink-0 place-items-center rounded-[11px] bg-clay-50 text-clay-500">
                        <Icon className="h-[17px] w-[17px]" strokeWidth={1.8} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[13.5px] font-extrabold leading-[1.3] text-ink-900">
                          {row.title}
                        </p>
                        {row.body ? (
                          <p className="mt-0.5 truncate text-[11.5px] font-semibold text-ink-500">
                            {row.body}
                          </p>
                        ) : null}
                      </div>
                      <Link href={row.href as never} className={ACTION_CTA}>
                        {row.cta}
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
        {items.length === 0 ? (
          attentionCount > 0 ? null : (
            <MEmptyState
              title={t("notifications.empty_title")}
              body={t("notifications.empty_body")}
              cta={t("home.qa_find")}
              href="/m/game"
            />
          )
        ) : (
          <div className="space-y-5">
            {unread.length > 0 ? (
              <div>
                <div className="mb-2 flex items-center gap-2">
                  <MEyebrow>{t("notifications.group_new")}</MEyebrow>
                  <CountPill value={counts.notifications} />
                </div>
                <ul className="space-y-[8px]">{unread.map(renderRow)}</ul>
              </div>
            ) : null}
            {today.length > 0 ? (
              <div>
                <MEyebrow className="mb-2">{t("notifications.group_today")}</MEyebrow>
                <ul className="space-y-[8px]">{today.map(renderRow)}</ul>
              </div>
            ) : null}
            {earlier.length > 0 ? (
              <div>
                <MEyebrow className="mb-2">{t("notifications.group_earlier")}</MEyebrow>
                <ul className="space-y-[8px]">{earlier.map(renderRow)}</ul>
              </div>
            ) : null}
          </div>
        )}
      </MContent>
      {tabBar}
    </div>
  );
}

const ACTION_CARD =
  "flex items-center gap-3 rounded-[15px] border border-[rgba(204,90,79,0.25)] bg-white p-[13px] shadow-[0_1px_2px_rgba(20,60,30,0.04)]";
const ACTION_CTA =
  "shrink-0 rounded-[11px] bg-grass-600 px-3.5 py-2 font-display text-[12.5px] font-extrabold text-white transition-opacity active:opacity-85";

function CountPill({ value }: { value: number }) {
  if (value <= 0) return null;
  return (
    <span className="grid h-[17px] min-w-[17px] place-items-center rounded-full bg-clay-500 px-1 font-display text-[10px] font-extrabold tabular-nums leading-none text-white">
      {value > 9 ? "9+" : value}
    </span>
  );
}
