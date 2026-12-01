"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Search, X } from "lucide-react";
import { usePathname, useRouter } from "@/i18n/routing";
import { PlayerSearchCombobox } from "@/components/match/player-search-combobox";
import type { PlayerSuggestion } from "@/lib/matches/player-search";

const BTN =
  "grid h-10 w-10 place-items-center rounded-[12px] border border-[rgba(20,60,30,0.1)] bg-white text-grass-900 transition-opacity active:opacity-85";

/**
 * Header search toggle for «Все матчи» on /m/matches: same 40×40 button as
 * MSearchTool, but the field is the player combobox (suggestions + chip).
 */
export function MPlayerSearchTool({ selected }: { selected: PlayerSuggestion | null }) {
  const t = useTranslations("matchFeed");
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const initialQuery = searchParams.get("q") ?? "";
  const [open, setOpen] = useState(initialQuery.length > 0 || selected != null);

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

  return (
    <>
      <button
        type="button"
        aria-label={open ? t("player_search.close") : t("player_search.open")}
        aria-expanded={open}
        className={BTN}
        onClick={() => {
          if (open && (initialQuery || selected)) navigate({ q: null, player: null });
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
        <div className="absolute inset-x-[18px] top-full z-50 -mt-1 rounded-[14px] shadow-[0_10px_24px_rgba(20,60,30,0.12)]">
          <PlayerSearchCombobox
            key={`${initialQuery}|${selected?.key ?? ""}`}
            variant="mobile"
            autoFocus={!selected && !initialQuery}
            initialQuery={initialQuery}
            selected={selected}
            onQuerySubmit={(q) => navigate({ q: q || null, player: null })}
            onSelect={(p) => navigate({ player: p.key, q: null })}
            onClear={() => navigate({ player: null })}
          />
        </div>
      ) : null}
    </>
  );
}
