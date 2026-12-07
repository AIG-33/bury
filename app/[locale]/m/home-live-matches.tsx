import { getTranslations } from "next-intl/server";
import { ArrowRight } from "lucide-react";
import { Link } from "@/i18n/routing";
import { MEmptyState, MEyebrow } from "@/components/mobile/m-ui";
import { FeedMatchCard } from "@/components/match/feed-match-card";
import { LiveScoresProvider } from "@/components/match/live-score-provider";
import { loadLiveMatches } from "@/lib/matches/home-query";

// «Матчи сейчас»: matches being played now, then a few of the nearest upcoming
// and just-finished ones of the shared feed (same «now» window as /m/matches)
// + «Все матчи».

function Header({ title, all }: { title: string; all: string }) {
  return (
    <div className="mb-2.5 mt-6 flex items-center justify-between">
      <MEyebrow>{title}</MEyebrow>
      <Link
        href={"/m/matches" as never}
        className="-my-2 inline-flex min-h-[44px] items-center gap-1 text-[12.5px] font-extrabold text-grass-600 transition-opacity active:opacity-85"
      >
        {all}
        <ArrowRight className="h-3.5 w-3.5" strokeWidth={2.4} />
      </Link>
    </div>
  );
}

export async function HomeLiveMatches({ locale }: { locale: string }) {
  const now = new Date();
  const [t, tf, matches] = await Promise.all([
    getTranslations("mobile"),
    getTranslations("matchFeed"),
    loadLiveMatches(now),
  ]);
  const timeFmt = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Minsk",
  });
  return (
    <section aria-label={t("home.live_eyebrow")}>
      <Header title={t("home.live_eyebrow")} all={t("home.live_all")} />
      {matches.length === 0 ? (
        <MEmptyState
          title={t("home.live_empty_title")}
          body={t("home.live_empty_body")}
          cta={t("home.live_all")}
          href="/m/matches"
        />
      ) : (
        <LiveScoresProvider>
          <ul className="space-y-2">
            {matches.map((m) => (
              <FeedMatchCard key={m.id} m={m} t={tf} timeFmt={timeFmt} now={now} variant="mobile" />
            ))}
          </ul>
        </LiveScoresProvider>
      )}
    </section>
  );
}

export function HomeLiveMatchesSkeleton({ title, all }: { title: string; all: string }) {
  return (
    <section aria-busy>
      <Header title={title} all={all} />
      <ul className="space-y-2">
        {[0, 1, 2].map((i) => (
          <li
            key={i}
            className="h-[92px] animate-pulse list-none rounded-[18px] border border-[rgba(20,60,30,0.06)] bg-white/70"
          />
        ))}
      </ul>
    </section>
  );
}
