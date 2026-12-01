import { ChevronDown } from "lucide-react";
import { Link } from "@/i18n/routing";
import { FEED_TZ, feedToday, groupFeedByDay, type FeedMatch } from "@/lib/matches/feed";
import { FeedMatchCard, type MatchFeedT } from "./feed-match-card";

/** Day-grouped feed («Сегодня» / «Вчера» / date) + server-side «Показать ещё». */
export function MatchFeedList({
  matches,
  total,
  loadMoreHref,
  locale,
  now,
  t,
  variant = "web",
}: {
  matches: FeedMatch[];
  total: number;
  /** Null when everything is already shown. */
  loadMoreHref: string | null;
  locale: string;
  now: Date;
  t: MatchFeedT;
  variant?: "web" | "mobile";
}) {
  const mobile = variant === "mobile";
  const groups = groupFeedByDay(matches, now);
  const currentYear = feedToday(now).slice(0, 4);
  const timeFmt = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: FEED_TZ,
  });
  const dayFmt = (withYear: boolean) =>
    new Intl.DateTimeFormat(locale, {
      weekday: "short",
      day: "numeric",
      month: "long",
      ...(withYear ? { year: "numeric" } : {}),
      timeZone: "UTC",
    });

  return (
    <div className={mobile ? "space-y-5" : "space-y-7"}>
      {groups.map((g) => {
        const date = g.day ? new Date(`${g.day}T12:00:00Z`) : null;
        const rawDate = date ? dayFmt(g.day?.slice(0, 4) !== currentYear).format(date) : null;
        const dateLabel = rawDate ? rawDate.charAt(0).toUpperCase() + rawDate.slice(1) : null;
        const relative =
          g.kind === "today" ||
          g.kind === "yesterday" ||
          g.kind === "tomorrow" ||
          g.kind === "unknown"
            ? t(`day.${g.kind}`)
            : null;
        return (
          <section key={g.day ?? "unknown"} aria-label={relative ?? dateLabel ?? undefined}>
            <div
              className={`mb-2.5 flex items-baseline gap-2 ${mobile ? "" : "border-b border-ink-100/80 pb-2"}`}
            >
              <h2
                className={`font-display font-extrabold tracking-tight text-ink-900 ${
                  mobile ? "text-[15px]" : "text-[18px]"
                }`}
              >
                {relative ?? dateLabel}
              </h2>
              {relative && dateLabel ? (
                <span className="text-[12.5px] font-semibold text-ink-500">{dateLabel}</span>
              ) : null}
              <span className="ml-auto shrink-0 rounded-full bg-ink-50 px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums text-ink-500">
                {t("day.count", { count: g.items.length })}
              </span>
            </div>
            <ul className={mobile ? "space-y-2" : "grid gap-3 lg:grid-cols-2"}>
              {g.items.map((m) => (
                <FeedMatchCard key={m.id} m={m} t={t} timeFmt={timeFmt} variant={variant} />
              ))}
            </ul>
          </section>
        );
      })}

      <div className="flex flex-col items-center gap-2 pt-1">
        <p className="text-[12px] font-semibold tabular-nums text-ink-400">
          {t("shown", { shown: matches.length, total })}
        </p>
        {loadMoreHref ? (
          <Link
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            href={loadMoreHref as any}
            scroll={false}
            className="inline-flex h-11 items-center gap-1.5 rounded-[14px] border border-[rgba(20,60,30,0.12)] bg-white px-5 font-display text-[13.5px] font-bold text-grass-800 shadow-[0_1px_2px_rgba(20,60,30,0.05)] transition hover:-translate-y-0.5 hover:border-grass-300 hover:bg-grass-50"
          >
            {t("load_more")}
            <ChevronDown className="h-4 w-4" aria-hidden />
          </Link>
        ) : null}
      </div>
    </div>
  );
}
