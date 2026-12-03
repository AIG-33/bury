"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Search, X } from "lucide-react";
import { usePathname, useRouter } from "@/i18n/routing";
import { cn } from "@/lib/utils";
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
 * MSearchTool, but the field is the «Игрок или турнир» combobox (suggestions + chips).
 */
export function MPlayerSearchTool({ selected }: { selected: PlayerSuggestion | null }) {
  const t = useTranslations("matchFeed");
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const initialQuery = searchParams.get("q") ?? "";
  const tournamentRaw = parseTournamentKey(searchParams.get("tournament"));
  const tournamentKey = tournamentRaw ? formatTournamentKey(tournamentRaw) : null;
  const tournament = useSelectedTournament(tournamentKey);
  const hasChips = selected != null || tournamentKey != null;
  const [open, setOpen] = useState(initialQuery.length > 0 || hasChips);

  const navigate = (updates: Record<string, string | null>) => {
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
  const allTime = { period: null, from: null, to: null };

  return (
    <>
      <button
        type="button"
        aria-label={open ? t("player_search.close") : t("player_search.open")}
        aria-expanded={open}
        className={BTN}
        onClick={() => {
          if (open && (initialQuery || hasChips)) {
            navigate({ q: null, player: null, tournament: null });
          }
          setOpen((v) => !v);
        }}
      >
        {open ? (
          <X className="h-[19px] w-[19px]" strokeWidth={1.8} />
        ) : (
          <Search className="h-[19px] w-[19px]" strokeWidth={1.8} />
        )}
      </button>
      {open ? (
        <div
          className={cn(
            "absolute inset-x-[18px] top-full z-50 -mt-1 rounded-[14px] shadow-[0_10px_24px_rgba(20,60,30,0.12)]",
            hasChips && "bg-white p-2",
          )}
        >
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
      ) : null}
    </>
  );
}
