"use client";

import { useId, useState, useSyncExternalStore, type ReactNode } from "react";
import { ChevronDown, History } from "lucide-react";
import { cn } from "@/lib/utils";
import { CLUB_SECTIONS_STORAGE_KEY, parseStoredSections } from "@/lib/tournaments/club-groups";

/**
 * Collapsible club section («шторка») of the tournament list. Everything is
 * server-rendered and only hidden with CSS, so collapsed links stay in the
 * HTML. The open/closed choice is remembered per club in localStorage;
 * ClubSectionsInit applies it before hydration so a stored choice does not
 * flash the default first.
 */
export function ClubSection({
  sectionKey,
  defaultOpen,
  header,
  preview,
  past,
  pastLabels,
  children,
}: {
  sectionKey: string;
  defaultOpen: boolean;
  header: ReactNode;
  /** Shown under the header while collapsed. */
  preview: ReactNode;
  /** Past rows folded above «Сейчас»; null when the section has none inline. */
  past: ReactNode;
  pastLabels: { show: string; hide: string };
  children: ReactNode;
}) {
  const stored = useSyncExternalStore(subscribe, readStorage, () => null);
  const [sessionOpen, setSessionOpen] = useState<boolean | null>(null);
  const open = sessionOpen ?? parseStoredSections(stored)[sectionKey] ?? defaultOpen;
  const [pastOpen, setPastOpen] = useState(false);
  const bodyId = useId();

  const toggle = () => {
    const next = !open;
    setSessionOpen(next);
    try {
      const map = parseStoredSections(readStorage());
      map[sectionKey] = next;
      window.localStorage.setItem(CLUB_SECTIONS_STORAGE_KEY, JSON.stringify(map));
    } catch {
      // Private mode / storage full: the choice holds for this visit only.
    }
  };

  return (
    <section
      data-club-section={sectionKey}
      data-open={open ? "true" : "false"}
      suppressHydrationWarning
      className="group/club rounded-[20px] border border-[rgba(20,60,30,0.1)] bg-white/80 shadow-[0_1px_2px_rgba(20,60,30,0.04)]"
    >
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={bodyId}
        className="flex w-full items-center gap-3 rounded-[20px] px-3.5 py-3 text-left transition-colors hover:bg-grass-50/60 sm:px-4"
      >
        <span className="min-w-0 flex-1">{header}</span>
        <ChevronDown
          className="h-5 w-5 shrink-0 text-ink-500 transition-transform duration-200 group-data-[open=true]/club:rotate-180"
          aria-hidden
        />
      </button>
      <div className="px-3.5 pb-3 group-data-[open=true]/club:hidden sm:px-4">{preview}</div>
      <div id={bodyId} className="px-3 pb-4 group-data-[open=false]/club:hidden sm:px-4">
        {past ? (
          <>
            <button
              type="button"
              onClick={() => setPastOpen((v) => !v)}
              aria-expanded={pastOpen}
              className="mb-3 inline-flex h-9 items-center gap-1.5 rounded-full border border-[rgba(20,60,30,0.12)] bg-white px-3.5 text-[12.5px] font-bold text-ink-700 hover:border-grass-300 hover:text-grass-800"
            >
              <History className="h-4 w-4" aria-hidden />
              {pastOpen ? pastLabels.hide : pastLabels.show}
            </button>
            <div hidden={!pastOpen} className={cn(pastOpen && "mb-3")}>
              {past}
            </div>
          </>
        ) : null}
        {children}
      </div>
    </section>
  );
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

function readStorage(): string | null {
  try {
    return window.localStorage.getItem(CLUB_SECTIONS_STORAGE_KEY);
  } catch {
    return null;
  }
}
