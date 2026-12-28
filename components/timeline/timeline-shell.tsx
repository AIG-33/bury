"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDownUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { measureStickyOffset, useStickyOffset } from "./use-sticky-offset";

/**
 * Client wrapper for server-rendered chronological lists (tournaments): on
 * open scrolls to the `[data-now-marker]` element below the sticky bars,
 * exposes their height as `--tl-top` for sticky group headings, and shows a
 * floating «К сегодня» button while the marker is out of view.
 */
export function TimelineShell({
  children,
  toNowLabel,
  variant = "web",
}: {
  children: ReactNode;
  toNowLabel: string;
  variant?: "web" | "mobile";
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const stickyTop = useStickyOffset();
  const [markerVisible, setMarkerVisible] = useState(true);

  const scrollToMarker = (behavior: ScrollBehavior) => {
    const el = rootRef.current?.querySelector<HTMLElement>("[data-now-marker]");
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY - measureStickyOffset() - 8;
    window.scrollTo({ top: Math.max(0, top), behavior });
  };

  useLayoutEffect(() => {
    scrollToMarker("instant");
    // On a client navigation Next's scroll handler (a parent, so its commit
    // effects run after ours) resets the page to the top — re-anchor after it.
    const startY = window.scrollY;
    const raf = requestAnimationFrame(() => {
      if (Math.abs(window.scrollY - startY) > 4) scrollToMarker("instant");
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    const el = rootRef.current?.querySelector<HTMLElement>("[data-now-marker]");
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setMarkerVisible(e.isIntersecting), {
      rootMargin: `-${stickyTop}px 0px 0px 0px`,
    });
    io.observe(el);
    return () => io.disconnect();
  }, [stickyTop]);

  return (
    <div ref={rootRef} className="relative" style={{ ["--tl-top" as string]: `${stickyTop}px` }}>
      {children}
      {!markerVisible ? (
        <div
          className={cn(
            "pointer-events-none fixed inset-x-0 z-40 flex justify-center",
            variant === "mobile"
              ? "bottom-[calc(env(safe-area-inset-bottom)+92px)]"
              : "bottom-[calc(env(safe-area-inset-bottom)+88px)] md:bottom-6",
          )}
        >
          <button
            type="button"
            onClick={() => scrollToMarker("smooth")}
            className="pointer-events-auto inline-flex h-10 items-center gap-1.5 rounded-full bg-grass-900 px-4 font-display text-[13px] font-bold text-white shadow-[0_12px_28px_-10px_rgba(15,27,20,0.6)]"
          >
            <ArrowDownUp className="h-4 w-4" aria-hidden />
            {toNowLabel}
          </button>
        </div>
      ) : null}
    </div>
  );
}
