import { getTranslations } from "next-intl/server";
import { ArrowRight, Swords } from "lucide-react";
import { Link } from "@/i18n/routing";
import { FeedMatchCard } from "@/components/match/feed-match-card";
import { LiveScoresProvider } from "@/components/match/live-score-provider";
import type { LandingMatches } from "@/lib/matches/home-query";

// «Матчи сегодня» under the landing hero: today's matches of the shared feed
// (PlayTennis + Liga Tennisa) — live first with players' live score over
// Realtime, then the nearest upcoming, then just finished with Elo changes.
// With nothing today it shows the feed around now under its own heading.

export async function LandingTodayMatches({
  locale,
  data,
  now,
}: {
  locale: string;
  data: LandingMatches;
  now: Date;
}) {
  const [t, tf] = await Promise.all([
    getTranslations("landing.today"),
    getTranslations("matchFeed"),
  ]);
  const today = data.scope === "today";
  const timeFmt = new Intl.DateTimeFormat(locale, {
    ...(today ? {} : { day: "numeric", month: "short" }),
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Minsk",
  });
  const title = today ? t("title") : t("title_around");

  return (
    <section className="page-shell !pb-2 !pt-8 md:!pt-10" aria-label={title}>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="label-eyebrow inline-flex items-center gap-2">
            {today && data.counts.live > 0 ? (
              <span className="pulse-dot text-clay-500" aria-hidden />
            ) : null}
            {today ? t("eyebrow") : t("eyebrow_around")}
          </p>
          <h2 className="section-title mt-1">{title}</h2>
          {today ? (
            <ul className="mt-2 flex flex-wrap gap-1.5 tabular-nums">
              {data.counts.live > 0 ? (
                <li className="chip chip-clay">
                  <span className="pulse-dot" aria-hidden />
                  {t("live", { count: data.counts.live })}
                </li>
              ) : null}
              {data.counts.upcoming > 0 ? (
                <li className="chip chip-ball">{t("upcoming", { count: data.counts.upcoming })}</li>
              ) : null}
              {data.counts.played > 0 ? (
                <li className="chip chip-grass">{t("played", { count: data.counts.played })}</li>
              ) : null}
            </ul>
          ) : data.matches.length > 0 ? (
            <p className="mt-1 max-w-xl text-[13px] text-ink-500">{t("subtitle_around")}</p>
          ) : null}
        </div>
        {data.matches.length > 0 ? (
          <Link
            href={today ? "/matches?period=today" : "/matches"}
            className="inline-flex min-h-[44px] items-center gap-1.5 text-[13px] font-bold text-grass-600 transition-colors hover:text-grass-800"
          >
            {t("all")}
            <ArrowRight className="h-4 w-4" />
          </Link>
        ) : null}
      </div>

      {data.matches.length === 0 ? (
        <div className="surface-soft flex flex-col items-start gap-3 sm:flex-row sm:items-center">
          <span className="icon-preview">
            <Swords className="h-5 w-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-[16px] font-extrabold text-ink-900">
              {t("empty_title")}
            </h3>
            <p className="mt-0.5 max-w-xl text-[13px] leading-relaxed text-ink-500">
              {t("empty_body")}
            </p>
          </div>
          <Link href="/matches" className="btn btn-secondary btn-sm shrink-0">
            {t("empty_cta")}
          </Link>
        </div>
      ) : (
        <LiveScoresProvider>
          <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3 max-md:[&>li:nth-child(n+5)]:hidden">
            {data.matches.map((m) => (
              <FeedMatchCard key={m.id} m={m} t={tf} timeFmt={timeFmt} now={now} />
            ))}
          </ul>
        </LiveScoresProvider>
      )}
    </section>
  );
}
