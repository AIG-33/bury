"use client";

import { useEffect, useState } from "react";

const SELECTOR = "[data-timeline-sticky], header.sticky";

/**
 * Bottom edge of everything pinned to the top of the viewport (site nav,
 * mobile sticky header, the filter bar): max(css `top` + height) of sticky
 * bars. Timelines use it for sticky day headings and «scroll to now».
 */
export function measureStickyOffset(): number {
  let max = 0;
  for (const el of document.querySelectorAll<HTMLElement>(SELECTOR)) {
    const style = getComputedStyle(el);
    if (style.position !== "sticky" && style.position !== "fixed") continue;
    const top = Number.parseFloat(style.top);
    max = Math.max(max, (Number.isFinite(top) ? top : 0) + el.offsetHeight);
  }
  return Math.round(max);
}

/** measureStickyOffset() kept up to date while bars resize (chips, open search). */
export function useStickyOffset(): number {
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    const ro = new ResizeObserver(() => setOffset(measureStickyOffset()));
    for (const el of document.querySelectorAll<HTMLElement>(SELECTOR)) ro.observe(el);
    const onResize = () => setOffset(measureStickyOffset());
    window.addEventListener("resize", onResize);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, []);
  return offset;
}
