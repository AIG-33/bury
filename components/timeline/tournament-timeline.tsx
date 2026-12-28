import { Fragment, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  groupTournamentTimeline,
  tournamentNowIndex,
  type PublicOrderRow,
} from "@/lib/tournaments/public-order";
import { TimelineShell } from "./timeline-shell";

/** `node` must render an `<li>` (it goes straight into the group list). */
export type TournamentTimelineEntry = PublicOrderRow & { key: string; node: ReactNode };

/**
 * Chronological tournament list (/tournaments, /m/tournaments): entries come
 * pre-sorted by sortPublicTournaments(); month headings are sticky, running
 * tournaments sit in one block right after the «Сейчас» marker, and the page
 * opens scrolled to that marker.
 */
export function TournamentTimeline({
  entries,
  today,
  locale,
  labels,
  variant = "web",
}: {
  entries: TournamentTimelineEntry[];
  today: string;
  locale: string;
  labels: { now: string; toNow: string; current: string; count: (n: number) => string };
  variant?: "web" | "mobile";
}) {
  const mobile = variant === "mobile";
  const groups = groupTournamentTimeline(entries, today);
  const marker = tournamentNowIndex(entries, today);
  const monthFmt = new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const todayFmt = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
  const starts = groups.map((_, gi) => groups.slice(0, gi).reduce((n, g) => n + g.items.length, 0));

  const nowLine = (
    <div data-now-marker id="now" className="relative my-1 flex items-center gap-2">
      <span className="h-px flex-1 bg-clay-400/70" aria-hidden />
      <span className="inline-flex items-center gap-1.5 rounded-full bg-clay-500 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-[0.08em] text-white shadow-[0_6px_14px_-6px_rgba(200,70,40,0.6)]">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" aria-hidden />
        {labels.now}
        <span className="font-mono normal-case tracking-normal">
          {todayFmt.format(new Date(`${today}T12:00:00Z`))}
        </span>
      </span>
      <span className="h-px flex-1 bg-clay-400/70" aria-hidden />
    </div>
  );

  return (
    <TimelineShell toNowLabel={labels.toNow} variant={variant}>
      <div className={mobile ? "space-y-4" : "space-y-7"}>
        {groups.map((g, gi) => {
          const raw =
            g.kind === "current"
              ? labels.current
              : monthFmt.format(new Date(`${g.key}-15T12:00:00Z`));
          const title = raw.charAt(0).toUpperCase() + raw.slice(1);
          return (
            <div key={`${g.key}-${gi}`}>
              {marker === starts[gi] ? nowLine : null}
              <section aria-label={title}>
                <div
                  className={cn(
                    "sticky z-20 -mx-1 mb-2.5 flex items-baseline gap-2 rounded-[12px] px-1 py-1.5",
                    mobile ? "bg-[rgba(243,247,237,0.96)]" : "bg-[rgba(247,250,243,0.96)]",
                  )}
                  style={{ top: "var(--tl-top)" }}
                >
                  {g.kind === "current" ? (
                    <span className="pulse-dot h-2 w-2 self-center text-ball-600" aria-hidden />
                  ) : null}
                  <h2
                    className={cn(
                      "font-display font-extrabold tracking-tight",
                      g.kind === "current" ? "text-grass-800" : "text-ink-900",
                      mobile ? "text-[15px]" : "text-[18px]",
                    )}
                  >
                    {title}
                  </h2>
                  <span className="ml-auto shrink-0 rounded-full bg-white/80 px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums text-ink-500 ring-1 ring-ink-100">
                    {labels.count(g.items.length)}
                  </span>
                </div>
                <ul className={mobile ? "space-y-[12px]" : "grid grid-cols-1 gap-4 lg:grid-cols-2"}>
                  {g.items.map((e) => (
                    <Fragment key={e.key}>{e.node}</Fragment>
                  ))}
                </ul>
              </section>
            </div>
          );
        })}
        {marker === entries.length ? nowLine : null}
      </div>
      <script dangerouslySetInnerHTML={{ __html: SCROLL_TO_NOW_JS }} />
    </TimelineShell>
  );
}

// Lands on «Сейчас» while the page is still hydrating (a long catalogue can
// take seconds on a phone, showing January meanwhile). Waits for the marker
// to get layout — streamed content arrives in a hidden container first — and
// mirrors measureStickyOffset(). TimelineShell re-anchors after hydration.
const SCROLL_TO_NOW_JS = `(function(){var n=0;function go(){var m=document.querySelector("[data-now-marker]");if(!m||!m.offsetParent){if(++n<240)requestAnimationFrame(go);return}if(window.scrollY>40)return;var off=0;document.querySelectorAll("[data-timeline-sticky], header.sticky").forEach(function(e){var s=getComputedStyle(e);if(s.position!=="sticky"&&s.position!=="fixed")return;var t=parseFloat(s.top);off=Math.max(off,(isFinite(t)?t:0)+e.offsetHeight)});window.scrollTo(0,Math.max(0,Math.round(m.getBoundingClientRect().top+window.scrollY-off-8)))}go()})()`;
