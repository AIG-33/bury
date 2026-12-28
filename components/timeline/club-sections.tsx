import { Fragment, type ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { ArrowRight, Trophy } from "lucide-react";
import { Link } from "@/i18n/routing";
import { cn } from "@/lib/utils";
import { formatShortDateRange } from "@/lib/dates/format";
import {
  CLUB_SECTIONS_STORAGE_KEY,
  LT_CLUB_KEY,
  NO_CLUB_KEY,
  groupTournamentsByClub,
  sectionWindow,
  type ClubGroup,
} from "@/lib/tournaments/club-groups";
import { tournamentPhase } from "@/lib/tournaments/public-order";
import { initialsOf } from "@/lib/mobile/format";
import type { TournamentTimelineEntry } from "./tournament-timeline";
import { ClubSection } from "./club-section";

/** A list row with what the club sections need on top of the timeline entry. */
export type TournamentListEntry = TournamentTimelineEntry & {
  clubKey: string;
  name: string;
  /** Locale-less path of the tournament page. */
  href: string;
  /** Liga Tennisa rows: links stay rel="nofollow". */
  external: boolean;
};

export type ClubBadge = { name: string; logoUrl: string | null };

const MAX_AHEAD = 12;
const MAX_PAST = 20;

/**
 * «По клубам» view: one ClubSection per organizing club (see
 * groupTournamentsByClub for order and defaults). Each section opens at
 * «Сейчас»: running and upcoming first, past folded above them; rows beyond
 * the inline window link to the club's own timeline (`clubHref`).
 */
export async function ClubSections({
  entries,
  clubs,
  today,
  locale,
  variant = "web",
  clubHref,
}: {
  entries: TournamentListEntry[];
  clubs: Record<string, ClubBadge>;
  today: string;
  locale: string;
  variant?: "web" | "mobile";
  clubHref: (key: string) => string;
}) {
  const t = await getTranslations("tournamentClubs");
  const mobile = variant === "mobile";
  const groups = groupTournamentsByClub(entries, (e) => e.clubKey, today);
  const todayLabel = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${today}T12:00:00Z`));

  const list = (rows: TournamentListEntry[]) => (
    <ul className={mobile ? "space-y-[12px]" : "grid grid-cols-1 gap-4 lg:grid-cols-2"}>
      {rows.map((e) => (
        <Fragment key={e.key}>{e.node}</Fragment>
      ))}
    </ul>
  );

  return (
    <div className={mobile ? "space-y-3" : "space-y-4"}>
      {groups.map((g) => {
        const badge = clubs[g.key] ?? { name: g.key, logoUrl: null };
        const total = g.past.length + g.current.length + g.upcoming.length;
        if (g.key === NO_CLUB_KEY) {
          const ahead = [...g.current, ...g.upcoming];
          return (
            <section
              key={g.key}
              className="rounded-[20px] border border-[rgba(20,60,30,0.1)] bg-white/80 px-3 pb-4 shadow-[0_1px_2px_rgba(20,60,30,0.04)] sm:px-4"
            >
              <div className="px-0.5 py-3">
                <SectionHeader group={g} badge={badge} total={total} t={t} />
              </div>
              {g.past.length > 0 ? list(g.past) : null}
              {g.past.length > 0 && ahead.length > 0 ? (
                <NowLine label={t("now")} date={todayLabel} />
              ) : null}
              {ahead.length > 0 ? list(ahead) : null}
            </section>
          );
        }
        const win = sectionWindow(g, { maxPast: MAX_PAST, maxAhead: MAX_AHEAD });
        const allHref = clubHref(g.key);
        return (
          <ClubSection
            key={g.key}
            sectionKey={g.key}
            defaultOpen={g.defaultOpen}
            header={<SectionHeader group={g} badge={badge} total={total} t={t} />}
            preview={
              <>
                <PreviewRows rows={g.preview} today={today} locale={locale} />
                {total > g.preview.length ? (
                  <MoreLink href={allHref} label={t("show_all", { count: total })} />
                ) : null}
              </>
            }
            past={
              win.ahead.length > 0 && win.past.length > 0 ? (
                <>
                  {list(win.past)}
                  {win.pastMore > 0 ? (
                    <MoreLink href={allHref} label={t("all_past", { count: g.past.length })} />
                  ) : null}
                </>
              ) : null
            }
            pastLabels={{
              show: t("show_past", { count: g.past.length }),
              hide: t("hide_past"),
            }}
          >
            {win.ahead.length > 0 ? (
              <>
                {win.past.length > 0 ? <NowLine label={t("now")} date={todayLabel} /> : null}
                {list(win.ahead)}
                {win.aheadMore > 0 ? (
                  <MoreLink
                    href={allHref}
                    label={t("show_all", { count: g.current.length + g.upcoming.length })}
                  />
                ) : null}
              </>
            ) : (
              <>
                <p className="mb-3 rounded-[14px] bg-grass-50/70 px-3.5 py-3 text-[13px] text-ink-600">
                  {t("no_ahead")}
                </p>
                {list(win.past)}
                {win.pastMore > 0 ? (
                  <MoreLink href={allHref} label={t("all_past", { count: g.past.length })} />
                ) : null}
              </>
            )}
          </ClubSection>
        );
      })}
      <ClubSectionsInit />
    </div>
  );
}

function SectionHeader({
  group,
  badge,
  total,
  t,
}: {
  group: ClubGroup<TournamentListEntry>;
  badge: ClubBadge;
  total: number;
  t: Awaited<ReturnType<typeof getTranslations<"tournamentClubs">>>;
}) {
  const parts = [
    group.current.length > 0 ? t("current", { count: group.current.length }) : null,
    group.upcoming.length > 0 ? t("upcoming", { count: group.upcoming.length }) : null,
    group.past.length > 0 ? t("past", { count: group.past.length }) : null,
  ].filter((p): p is string => p !== null);
  return (
    <span className="flex items-center gap-3">
      <span
        className={cn(
          "grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-[13px] font-display text-[15px] font-extrabold",
          group.key === LT_CLUB_KEY ? "bg-[#0B132B] text-white" : "bg-grass-100 text-grass-800",
        )}
        aria-hidden
      >
        {badge.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={badge.logoUrl} alt="" className="h-full w-full object-cover" />
        ) : group.key === LT_CLUB_KEY || group.key === NO_CLUB_KEY ? (
          <Trophy className="h-5 w-5" />
        ) : (
          initialsOf(badge.name)
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="truncate font-display text-[16px] font-extrabold tracking-tight text-ink-900 sm:text-[18px]">
            {badge.name}
          </span>
          <span className="shrink-0 rounded-full bg-grass-50 px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums text-ink-500 ring-1 ring-ink-100">
            {total}
          </span>
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12.5px] tabular-nums text-ink-500">
          {group.current.length > 0 ? (
            <span className="pulse-dot h-1.5 w-1.5 text-ball-600" aria-hidden />
          ) : null}
          {parts.join(" · ")}
        </span>
      </span>
    </span>
  );
}

function PreviewRows({
  rows,
  today,
  locale,
}: {
  rows: TournamentListEntry[];
  today: string;
  locale: string;
}) {
  if (rows.length === 0) return null;
  return (
    <ul className="divide-y divide-[rgba(20,60,30,0.07)] rounded-[14px] bg-[#F6F9F2] px-3">
      {rows.map((e) => {
        const live = tournamentPhase(e, today) === "current";
        return (
          <li key={e.key}>
            <Link
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              href={e.href as any}
              rel={e.external ? "nofollow" : undefined}
              className="flex items-center gap-3 py-2.5 text-[13px] hover:text-grass-800"
            >
              <span className="w-[72px] shrink-0 text-[12px] font-semibold tabular-nums text-ink-500">
                {formatShortDateRange(e.starts_on, e.ends_on, locale)}
              </span>
              <span className="min-w-0 flex-1 truncate font-semibold text-ink-900">{e.name}</span>
              {live ? <span className="pulse-dot h-2 w-2 text-ball-600" aria-hidden /> : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function NowLine({ label, date }: { label: string; date: string }) {
  return (
    <div className="my-3 flex items-center gap-2" aria-label={`${label} · ${date}`}>
      <span className="h-px flex-1 bg-clay-400/60" aria-hidden />
      <span className="inline-flex items-center gap-1.5 rounded-full bg-clay-500 px-2.5 py-0.5 text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-white">
        {label}
        <span className="font-mono normal-case tracking-normal">{date}</span>
      </span>
      <span className="h-px flex-1 bg-clay-400/60" aria-hidden />
    </div>
  );
}

function MoreLink({ href, label }: { href: string; label: string }): ReactNode {
  return (
    <Link
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      href={href as any}
      className="mt-3 inline-flex h-10 items-center gap-1.5 rounded-full bg-grass-50 px-4 text-[13px] font-bold tabular-nums text-grass-800 ring-1 ring-grass-200 hover:bg-grass-100"
    >
      {label}
      <ArrowRight className="h-4 w-4" aria-hidden />
    </Link>
  );
}

/** Applies stored open/closed choices before hydration (see ClubSection). */
function ClubSectionsInit() {
  const js = `(function(){try{var m=JSON.parse(localStorage.getItem(${JSON.stringify(
    CLUB_SECTIONS_STORAGE_KEY,
  )})||"{}");document.querySelectorAll("[data-club-section]").forEach(function(s){var v=m[s.getAttribute("data-club-section")];if(typeof v==="boolean")s.setAttribute("data-open",String(v))})}catch(e){}})()`;
  return <script dangerouslySetInnerHTML={{ __html: js }} />;
}
