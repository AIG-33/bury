"use client";

import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowDownUp, ChevronDown, ChevronUp, Loader2 } from "lucide-react";
import { Link } from "@/i18n/routing";
import { cn } from "@/lib/utils";
import {
  FEED_TZ,
  FeedChunkResponse,
  feedToday,
  groupFeedByDay,
  type FeedMatch,
} from "@/lib/matches/feed";
import { formatCursor, itemCursor, mergeTimeline, nowMarkerIndex } from "@/lib/matches/timeline";
import { markerBeforeLive } from "@/lib/matches/live";
import { FeedMatchCard } from "./feed-match-card";
import { LiveScoresProvider } from "./live-score-provider";
import { measureStickyOffset, useStickyOffset } from "@/components/timeline/use-sticky-offset";

type Side = "before" | "after";
type LoadState = "idle" | "loading" | "error";

/**
 * Chronological feed (oldest → newest) opened at «Сейчас»: scrolling up loads
 * earlier matches (scroll position kept), scrolling down loads later ones.
 * Without JS the «Показать раньше / позже» links page through `?before=` /
 * `?after=` cursors on the server.
 */
export function MatchTimeline(props: Parameters<typeof Timeline>[0]) {
  return (
    <LiveScoresProvider>
      <Timeline {...props} />
    </LiveScoresProvider>
  );
}

function Timeline({
  initial,
  hasBefore: initialHasBefore,
  hasAfter: initialHasAfter,
  basePath,
  filtersQs,
  nowIso,
  locale,
  autoScroll,
  variant = "web",
}: {
  initial: FeedMatch[];
  hasBefore: boolean;
  hasAfter: boolean;
  basePath: "/matches" | "/m/matches";
  /** Current filters as a query string without «?» (no cursor). */
  filtersQs: string;
  nowIso: string;
  locale: string;
  /** Scroll to «Сейчас» on open (the default window, not a cursor page). */
  autoScroll: boolean;
  variant?: "web" | "mobile";
}) {
  const t = useTranslations("matchFeed");
  const mobile = variant === "mobile";
  const now = new Date(nowIso);
  const [items, setItems] = useState(initial);
  const [more, setMore] = useState({ before: initialHasBefore, after: initialHasAfter });
  const [load, setLoad] = useState<Record<Side, LoadState>>({ before: "idle", after: "idle" });
  const [ready, setReady] = useState(!autoScroll);
  const [markerVisible, setMarkerVisible] = useState(true);
  const rootRef = useRef<HTMLDivElement>(null);
  const markerRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const keep = useRef<{ id: string; top: number } | null>(null);
  const busy = useRef<Record<Side, boolean>>({ before: false, after: false });
  const stickyTop = useStickyOffset();

  const marker = markerBeforeLive(items, nowMarkerIndex(items, now, more), now);

  const scrollToMarker = (behavior: ScrollBehavior) => {
    const el = markerRef.current;
    if (!el) return;
    const atEnd = marker === items.length && items.length > 0;
    const rect = el.getBoundingClientRect();
    // Inside a day group the marker would land under that day's sticky heading.
    const head = el.closest("section")?.querySelector<HTMLElement>("[data-day-head]");
    const offset = atEnd
      ? window.innerHeight * 0.55
      : measureStickyOffset() + (head ? head.offsetHeight + 6 : 0) + 8;
    window.scrollTo({ top: rect.top + window.scrollY - offset, behavior });
  };

  useLayoutEffect(() => {
    if (!autoScroll) return;
    scrollToMarker("instant");
    const id = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(id);
    // Only on open: later loads keep the reader where they are.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    const k = keep.current;
    if (!k) return;
    keep.current = null;
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-match-id="${k.id}"]`);
    if (el) window.scrollBy(0, el.getBoundingClientRect().top - k.top);
  }, [items]);

  const fetchSide = useCallback(
    async (side: Side) => {
      if (busy.current[side]) return;
      const edge = side === "before" ? items[0] : items[items.length - 1];
      const cursor = edge ? itemCursor(edge) : null;
      if (!cursor) return;
      busy.current[side] = true;
      setLoad((s) => ({ ...s, [side]: "loading" }));
      try {
        const qs = new URLSearchParams(filtersQs);
        qs.set(side, formatCursor(cursor));
        const res = await fetch(`/api/matches/feed?${qs.toString()}`);
        const parsed = FeedChunkResponse.safeParse(await res.json());
        if (!res.ok || !parsed.success) throw new Error("bad_response");
        if (side === "before" && edge) {
          const el = rootRef.current?.querySelector<HTMLElement>(`[data-match-id="${edge.id}"]`);
          if (el) keep.current = { id: edge.id, top: el.getBoundingClientRect().top };
        }
        setItems((prev) =>
          side === "before"
            ? mergeTimeline(parsed.data.matches, prev)
            : mergeTimeline(prev, parsed.data.matches),
        );
        setMore((m) => ({ ...m, [side]: parsed.data.hasMore }));
        setLoad((s) => ({ ...s, [side]: "idle" }));
      } catch {
        setLoad((s) => ({ ...s, [side]: "error" }));
      } finally {
        busy.current[side] = false;
      }
    },
    [items, filtersQs],
  );

  useEffect(() => {
    if (!ready) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const side: Side = e.target === topRef.current ? "before" : "after";
          if (more[side] && load[side] === "idle") void fetchSide(side);
        }
      },
      { rootMargin: "500px 0px" },
    );
    if (topRef.current) io.observe(topRef.current);
    if (bottomRef.current) io.observe(bottomRef.current);
    return () => io.disconnect();
  }, [ready, more, load, fetchSide]);

  useEffect(() => {
    const el = markerRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setMarkerVisible(e.isIntersecting), {
      rootMargin: `-${stickyTop}px 0px 0px 0px`,
    });
    io.observe(el);
    return () => io.disconnect();
  }, [stickyTop, marker]);

  const groups = groupFeedByDay(items, now);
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

  const pageHref = (side: Side) => {
    const edge = side === "before" ? items[0] : items[items.length - 1];
    const cursor = edge ? itemCursor(edge) : null;
    const qs = new URLSearchParams(filtersQs);
    if (cursor) qs.set(side, formatCursor(cursor));
    const s = qs.toString();
    return `${basePath}${s ? `?${s}` : ""}`;
  };

  const edgeControl = (side: Side) => {
    if (!more[side]) {
      return items.length > 0 ? (
        <p className="py-2 text-center text-[11.5px] font-semibold text-ink-400">
          {t(side === "before" ? "timeline.start" : "timeline.end")}
        </p>
      ) : null;
    }
    const Icon = side === "before" ? ChevronUp : ChevronDown;
    return (
      <div className="flex justify-center py-1">
        {load[side] === "loading" ? (
          <span
            className="inline-flex h-10 items-center gap-2 text-[12.5px] font-semibold text-ink-500"
            role="status"
          >
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            {t("timeline.loading")}
          </span>
        ) : (
          <Link
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            href={pageHref(side) as any}
            scroll={false}
            onClick={(e) => {
              e.preventDefault();
              void fetchSide(side);
            }}
            className={cn(
              "inline-flex h-10 items-center gap-1.5 rounded-[13px] border bg-white px-4 font-display text-[13px] font-bold transition hover:border-grass-300 hover:bg-grass-50",
              load[side] === "error"
                ? "border-clay-200 text-clay-700"
                : "border-[rgba(20,60,30,0.12)] text-grass-800",
            )}
          >
            <Icon className="h-4 w-4" aria-hidden />
            {load[side] === "error"
              ? t("timeline.retry")
              : t(side === "before" ? "timeline.earlier" : "timeline.later")}
          </Link>
        )}
      </div>
    );
  };

  const nowLine = (
    <div
      ref={markerRef}
      id="now"
      className="relative my-1 flex items-center gap-2"
      style={{ scrollMarginTop: stickyTop + 8 }}
      aria-label={t("timeline.now")}
    >
      <span className="h-px flex-1 bg-clay-400/70" aria-hidden />
      <span className="inline-flex items-center gap-1.5 rounded-full bg-clay-500 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-[0.08em] text-white shadow-[0_6px_14px_-6px_rgba(200,70,40,0.6)]">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" aria-hidden />
        {t("timeline.now")}
        <span className="font-mono tabular-nums">{timeFmt.format(now)}</span>
      </span>
      <span className="h-px flex-1 bg-clay-400/70" aria-hidden />
    </div>
  );

  const groupStarts = groups.map((_, gi) =>
    groups.slice(0, gi).reduce((n, g) => n + g.items.length, 0),
  );
  return (
    <div ref={rootRef} className="relative" style={{ ["--tl-top" as string]: `${stickyTop}px` }}>
      <div ref={topRef} aria-hidden className="h-px" />
      {edgeControl("before")}

      <div className={mobile ? "space-y-4" : "space-y-6"}>
        {groups.map((g, gi) => {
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
          const groupStart = groupStarts[gi];
          const markerBeforeGroup = marker === groupStart;
          return (
            <Fragment key={g.day ?? "unknown"}>
              {markerBeforeGroup ? nowLine : null}
              <section aria-label={relative ?? dateLabel ?? undefined}>
                <div
                  data-day-head
                  className={cn(
                    "sticky z-20 -mx-1 mb-2 flex items-baseline gap-2 rounded-[12px] px-1 py-1.5",
                    mobile ? "bg-[rgba(243,247,237,0.96)]" : "bg-[rgba(247,250,243,0.96)]",
                    g.kind === "today" && "text-grass-800",
                  )}
                  style={{ top: "var(--tl-top)" }}
                >
                  <h2
                    className={cn(
                      "font-display font-extrabold tracking-tight",
                      g.kind === "today" ? "text-grass-800" : "text-ink-900",
                      mobile ? "text-[15px]" : "text-[18px]",
                    )}
                  >
                    {relative ?? dateLabel}
                  </h2>
                  {relative && dateLabel ? (
                    <span className="text-[12.5px] font-semibold text-ink-500">{dateLabel}</span>
                  ) : null}
                  <span className="ml-auto shrink-0 rounded-full bg-white/80 px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums text-ink-500 ring-1 ring-ink-100">
                    {t("day.count", { count: g.items.length })}
                  </span>
                </div>
                <ul className={mobile ? "space-y-2" : "grid gap-3 lg:grid-cols-2"}>
                  {g.items.map((m, k) => (
                    <Fragment key={m.id}>
                      {marker === groupStart + k && k > 0 ? (
                        <li className={cn("list-none", !mobile && "lg:col-span-2")}>{nowLine}</li>
                      ) : null}
                      <FeedMatchCard m={m} t={t} timeFmt={timeFmt} now={now} variant={variant} />
                    </Fragment>
                  ))}
                </ul>
              </section>
            </Fragment>
          );
        })}
        {marker != null && marker === items.length ? nowLine : null}
      </div>

      {edgeControl("after")}
      <div ref={bottomRef} aria-hidden className="h-px" />

      {!markerVisible || marker == null ? (
        <div
          className={cn(
            "pointer-events-none fixed inset-x-0 z-40 flex justify-center",
            mobile
              ? "bottom-[calc(env(safe-area-inset-bottom)+92px)]"
              : "bottom-[calc(env(safe-area-inset-bottom)+88px)] md:bottom-6",
          )}
        >
          {marker == null ? (
            <Link
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              href={`${basePath}${filtersQs ? `?${filtersQs}` : ""}` as any}
              className="pointer-events-auto inline-flex h-10 items-center gap-1.5 rounded-full bg-grass-900 px-4 font-display text-[13px] font-bold text-white shadow-[0_12px_28px_-10px_rgba(15,27,20,0.6)]"
            >
              <ArrowDownUp className="h-4 w-4" aria-hidden />
              {t("timeline.to_now")}
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => scrollToMarker("smooth")}
              className="pointer-events-auto inline-flex h-10 items-center gap-1.5 rounded-full bg-grass-900 px-4 font-display text-[13px] font-bold text-white shadow-[0_12px_28px_-10px_rgba(15,27,20,0.6)]"
            >
              <ArrowDownUp className="h-4 w-4" aria-hidden />
              {t("timeline.to_now")}
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}
