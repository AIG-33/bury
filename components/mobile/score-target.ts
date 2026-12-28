"use client";

import { useEffect, useState } from "react";
import type { ScoreCandidate, ScoreTarget } from "@/lib/matches/score-target";

// Candidates of the centre button, cached for the whole tab: every screen
// mounts its own tab bar, and tab switches must not wait for (or repeat) this
// request. Rendering never blocks on it — the tap handler awaits a refresh
// only when the cached list is older than FRESH_MS. The rules are imported
// lazily: the bar sits in the root layout, and they pull in Zod and date-fns.
const FRESH_MS = 30_000;
const TAP_TIMEOUT_MS = 2_500;

const rules = () => import("@/lib/matches/score-target");

let cache: { matches: ScoreCandidate[]; at: number } | null = null;
let inFlight: Promise<ScoreCandidate[]> | null = null;

function isFresh(): boolean {
  return cache !== null && Date.now() - cache.at < FRESH_MS;
}

function refresh(): Promise<ScoreCandidate[]> {
  inFlight ??= fetch("/api/matches/score-target", { cache: "no-store" })
    .then(async (r) => {
      if (!r.ok) return cache?.matches ?? [];
      const { ScoreCandidatesResponse } = await rules();
      const parsed = ScoreCandidatesResponse.safeParse(await r.json());
      if (!parsed.success) return cache?.matches ?? [];
      cache = { matches: parsed.data.matches, at: Date.now() };
      return cache.matches;
    })
    .catch(() => cache?.matches ?? [])
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** The match list changes once a scoring screen was opened — reload next time. */
export function expireScoreTarget(): void {
  if (cache) cache.at = 0;
}

/** Decision at tap time; falls back to the cached list when the network is slow. */
export async function resolveScoreTarget(): Promise<ScoreTarget> {
  const matches = isFresh()
    ? (cache?.matches ?? [])
    : await Promise.race([
        refresh(),
        new Promise<ScoreCandidate[]>((resolve) =>
          setTimeout(() => resolve(cache?.matches ?? []), TAP_TIMEOUT_MS),
        ),
      ]);
  return (await rules()).pickScoreTarget(matches, new Date());
}

/** true when one tap would open my current match (caption «Мой матч»). */
export function useHasCurrentMatch(authed: boolean, pathname: string): boolean {
  const [current, setCurrent] = useState(false);
  useEffect(() => {
    if (!authed) {
      cache = null;
      setCurrent(false);
      return;
    }
    let cancelled = false;
    const apply = async (matches: ScoreCandidate[]) => {
      const { pickScoreTarget } = await rules();
      if (!cancelled) setCurrent(pickScoreTarget(matches, new Date()).kind === "open");
    };
    const load = () => {
      if (cache) void apply(cache.matches);
      if (!isFresh()) void refresh().then(apply);
    };
    load();
    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [authed, pathname]);
  return current;
}
