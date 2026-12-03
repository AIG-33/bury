"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Search, X } from "lucide-react";
import { usePathname, useRouter } from "@/i18n/routing";
import { MatchSearchCombobox } from "@/components/match/match-search-combobox";
import type { PlayerSuggestion } from "@/lib/matches/player-search";
import {
  MatchSuggestResponse,
  formatTournamentKey,
  parseTournamentKey,
  type TournamentSuggestion,
} from "@/lib/matches/tournament-search";

const BTN =
  "grid h-10 w-10 place-items-center rounded-[12px] border border-[rgba(20,60,30,0.1)] bg-white text-grass-900 transition-opacity active:opacity-85";

// The toggle sits in the header's action row and the panel in the header body,
// so they share the open/closed override through a tiny store. `null` = follow
// the URL (open while a query or a chip is set).
let openOverride: boolean | null = null;
const listeners = new Set<() => void>();
function setOpenOverride(v: boolean | null) {
  openOverride = v;
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
const getOverride = () => openOverride;
const getServerOverride = () => null;

function useSearchState() {
  const searchParams = useSearchParams();
  const initialQuery = searchParams.get("q") ?? "";
  const parsed = parseTournamentKey(searchParams.get("tournament"));
  const tournamentKey = parsed ? formatTournamentKey(parsed) : null;
  const hasPlayer = searchParams.get("player") != null;
  const override = useSyncExternalStore(subscribe, getOverride, getServerOverride);
  const open = override ?? (initialQuery.length > 0 || hasPlayer || tournamentKey != null);
  return { searchParams, initialQuery, tournamentKey, hasPlayer, open };
}

function useNavigate() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  return (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams.toString());
    next.delete("limit");
    for (const [key, value] of Object.entries(updates)) {
      if (value === null || value === "") next.delete(key);
      else next.set(key, value);
    }
    const qs = next.toString();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    router.replace(`${pathname}${qs ? `?${qs}` : ""}` as any, { scroll: false });
  };
}

/** Chip data for `?tournament=` — the page only resolves the player server-side. */
function useSelectedTournament(key: string | null): TournamentSuggestion | null {
  const [loaded, setLoaded] = useState<{ key: string; data: TournamentSuggestion | null }>();
  useEffect(() => {
    if (!key) return;
    const ctrl = new AbortController();
    fetch(`/api/matches/suggest?tournament=${encodeURIComponent(key)}`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: unknown) => {
        const parsed = MatchSuggestResponse.safeParse(json);
        setLoaded({ key, data: parsed.success ? (parsed.data.tournaments[0] ?? null) : null });
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [key]);
  return key && loaded?.key === key ? loaded.data : null;
}

/**
 * Header search toggle for «Все матчи» on /m/matches: same 40×40 button as
 * MSearchTool. The field itself is MPlayerSearchPanel, rendered in the header
 * body so chips push the feed down instead of covering the first card.
 */
export function MPlayerSearchTool() {
  const t = useTranslations("matchFeed");
  const navigate = useNavigate();
  const { initialQuery, tournamentKey, hasPlayer, open } = useSearchState();

  return (
    <button
      type="button"
      aria-label={open ? t("player_search.close") : t("player_search.open")}
      aria-expanded={open}
      className={BTN}
      onClick={() => {
        if (open && (initialQuery || hasPlayer || tournamentKey)) {
          navigate({ q: null, player: null, tournament: null });
        }
        setOpenOverride(!open);
      }}
    >
      {open ? (
        <X className="h-[19px] w-[19px]" strokeWidth={1.8} />
      ) : (
        <Search className="h-[19px] w-[19px]" strokeWidth={1.8} />
      )}
    </button>
  );
}

/** «Игрок или турнир» combobox + chips, in the flow of the sticky header. */
export function MPlayerSearchPanel({ selected }: { selected: PlayerSuggestion | null }) {
  const navigate = useNavigate();
  const { initialQuery, tournamentKey, open } = useSearchState();
  const tournament = useSelectedTournament(tournamentKey);
  const hasChips = selected != null || tournamentKey != null;
  const allTime = { period: null, from: null, to: null };

  useEffect(() => () => setOpenOverride(null), []);

  if (!open) return null;
  return (
    <div className="relative z-10 mt-3">
      <MatchSearchCombobox
        key={`${initialQuery}|${selected?.key ?? ""}|${tournamentKey ?? ""}`}
        variant="mobile"
        autoFocus={!hasChips && !initialQuery}
        initialQuery={initialQuery}
        selectedPlayer={selected}
        selectedTournament={tournament}
        onQuerySubmit={(q) => navigate({ q: q || null })}
        onSelectPlayer={(p) => navigate({ player: p.key, q: null, ...allTime })}
        onSelectTournament={(x) => navigate({ tournament: x.key, q: null, ...allTime })}
        onClearPlayer={() => navigate({ player: null })}
        onClearTournament={() => navigate({ tournament: null })}
      />
    </div>
  );
}
