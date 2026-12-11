"use client";

import { useEffect, useState } from "react";
import { ATTENTION_REFRESH_EVENT } from "./attention-events";

// Module-level cache so badges don't flicker to 0 on every navigation (the
// tab bar remounts per page). The number is the sum of the per-source badges
// shown on the «Ещё» items (lib/notifications/attention.ts).
let lastAttentionCount: number | null = null;

export function useAttentionCount(authed: boolean, initial?: number): number {
  const [count, setCount] = useState(lastAttentionCount ?? initial ?? 0);
  useEffect(() => {
    if (!authed) return;
    let cancelled = false;
    const load = () =>
      fetch("/api/attention", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { count?: number } | null) => {
          if (cancelled || !data || typeof data.count !== "number") return;
          lastAttentionCount = data.count;
          setCount(data.count);
        })
        .catch(() => {});
    void load();
    window.addEventListener(ATTENTION_REFRESH_EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener(ATTENTION_REFRESH_EVENT, load);
    };
  }, [authed]);
  return authed ? count : 0;
}

/** Red counter for the home bell; `initial` is the server-rendered total. */
export function AttentionBellCount({ initial }: { initial: number }) {
  const count = useAttentionCount(true, initial);
  if (count <= 0) return null;
  return (
    <span
      className="absolute right-[7px] top-[7px] grid min-w-[15px] place-items-center rounded-full bg-clay-500 px-[3px] py-[1.5px] font-display text-[8.5px] font-extrabold tabular-nums leading-none text-white"
      aria-hidden
    >
      {count > 9 ? "9+" : count}
    </span>
  );
}
