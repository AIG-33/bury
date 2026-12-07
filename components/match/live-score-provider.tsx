"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { mergeOverlay, overlayFromRow, type LiveOverlay } from "@/lib/matches/live-score";
import { LIVE_SCORE_COLUMNS, LiveScoreRowSchema } from "@/lib/validators/live-score";

// =============================================================================
// Live scores for every match on screen through ONE Realtime channel
// (postgres_changes on match_live_scores, filtered by subject_id; RLS decides
// what a viewer receives). Cards register the ids they show; the provider
// debounces the set, fetches current rows and (re)subscribes. If Realtime
// does not come up, it polls every 20 s; it also refetches when the tab
// becomes visible again.
// =============================================================================

/** postgres_changes `in` filters accept up to 100 values. */
const MAX_IDS = 100;
const POLL_MS = 20_000;
/** The browser client is shared: every subscription needs its own topic. */
let channelSeq = 0;

type Ctx = {
  overlays: Record<string, LiveOverlay>;
  register: (id: string) => () => void;
  /** Optimistic / server-confirmed value from a scoring screen. */
  put: (overlay: LiveOverlay) => void;
};

const LiveScoresContext = createContext<Ctx | null>(null);

export function LiveScoresProvider({
  initial,
  children,
}: {
  initial?: Record<string, LiveOverlay>;
  children: ReactNode;
}) {
  // Nested providers (a section that may also render standalone) hand their
  // initial values to the outer one and share its channel.
  const parent = useContext(LiveScoresContext);
  const [overlays, setOverlays] = useState<Record<string, LiveOverlay>>(initial ?? {});
  const counts = useRef(new Map<string, number>());
  const [ids, setIds] = useState<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setIds((prev) => {
        const next = [...counts.current.keys()].sort().slice(0, MAX_IDS);
        return prev.join(",") === next.join(",") ? prev : next;
      });
    }, 250);
  }, []);

  const register = useCallback(
    (id: string) => {
      counts.current.set(id, (counts.current.get(id) ?? 0) + 1);
      schedule();
      return () => {
        const n = (counts.current.get(id) ?? 1) - 1;
        if (n <= 0) counts.current.delete(id);
        else counts.current.set(id, n);
        schedule();
      };
    },
    [schedule],
  );

  const accept = useCallback((raw: unknown) => {
    const parsed = LiveScoreRowSchema.safeParse(raw);
    if (!parsed.success) return;
    const next = overlayFromRow(parsed.data);
    setOverlays((prev) => {
      const merged = mergeOverlay(prev[next.subjectId], next);
      return merged === prev[next.subjectId] ? prev : { ...prev, [next.subjectId]: merged };
    });
  }, []);

  const put = useCallback(
    (o: LiveOverlay) =>
      setOverlays((prev) => ({ ...prev, [o.subjectId]: mergeOverlay(prev[o.subjectId], o) })),
    [],
  );

  const parentPut = parent?.put;
  useEffect(() => {
    if (!parentPut) return;
    for (const o of Object.values(initial ?? {})) parentPut(o);
  }, [parentPut, initial]);

  const key = ids.join(",");
  useEffect(() => {
    if (parent || ids.length === 0) return;
    const supabase = createSupabaseBrowserClient();
    let cancelled = false;
    let poll: ReturnType<typeof setInterval> | null = null;

    const fetchNow = async () => {
      const { data, error } = (await supabase
        .from("match_live_scores" as never)
        .select(LIVE_SCORE_COLUMNS)
        .in("subject_id", ids)) as unknown as {
        data: unknown[] | null;
        error: { message: string } | null;
      };
      if (cancelled || error) return;
      for (const row of data ?? []) accept(row);
    };
    const startPolling = () => {
      if (!poll) poll = setInterval(fetchNow, POLL_MS);
    };

    void fetchNow();
    const channel = supabase
      .channel(`live-scores:${++channelSeq}`)
      .on(
        "postgres_changes" as never,
        {
          event: "*",
          schema: "public",
          table: "match_live_scores",
          filter: `subject_id=in.(${ids.join(",")})`,
        },
        (payload: { new?: unknown }) => {
          if (payload.new) accept(payload.new);
        },
      )
      .subscribe((status: string) => {
        if (status === "SUBSCRIBED") {
          if (poll) {
            clearInterval(poll);
            poll = null;
          }
          void fetchNow();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          startPolling();
        }
      });
    const fallback = setTimeout(() => {
      if (channel.state !== "joined") startPolling();
    }, 10_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void fetchNow();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      cancelled = true;
      clearTimeout(fallback);
      if (poll) clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
      void supabase.removeChannel(channel);
    };
    // `key` stands for `ids`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, accept, parent]);

  const value = useMemo(() => ({ overlays, register, put }), [overlays, register, put]);
  if (parent) return <>{children}</>;
  return <LiveScoresContext.Provider value={value}>{children}</LiveScoresContext.Provider>;
}

/**
 * The live score of one match: the provider's (Realtime) value when wrapped
 * in <LiveScoresProvider>, else the server-rendered `initial`. `id = null` —
 * nothing to follow (the match already has its result).
 */
export function useLiveOverlay(
  id: string | null,
  initial?: LiveOverlay | null,
): LiveOverlay | null {
  const ctx = useContext(LiveScoresContext);
  const register = ctx?.register;
  useEffect(() => (register && id ? register(id) : undefined), [id, register]);
  const fromCtx = id ? ctx?.overlays[id] : undefined;
  if (fromCtx && initial) return mergeOverlay(initial, fromCtx);
  return fromCtx ?? initial ?? null;
}

export function useLiveScoresPut(): ((o: LiveOverlay) => void) | null {
  return useContext(LiveScoresContext)?.put ?? null;
}
