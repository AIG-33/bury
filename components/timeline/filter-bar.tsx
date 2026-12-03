"use client";

import { useCallback, useState, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { FilterSheet } from "./filter-sheet";

/**
 * Sticky bar for server-rendered lists: leading controls (tabs), a «Фильтры»
 * button with the active count opening FilterSheet, and removable chips
 * below. `sheet` / `footer` come from the server (e.g. a GET form whose
 * submit button uses `form="<id>"` to live in the footer).
 */
export function FilterBar({
  leading,
  chips,
  activeCount,
  labels,
  sheet,
  footer,
}: {
  leading: ReactNode;
  chips?: ReactNode;
  activeCount: number;
  labels: { open: string; title: string; close: string };
  sheet: ReactNode;
  footer: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <section
      data-timeline-sticky
      className="sticky top-16 z-30 -mx-[14px] border-b border-[rgba(20,60,30,0.08)] bg-[rgba(246,249,242,0.98)] px-[14px] py-2.5 sm:mx-0 sm:rounded-[20px] sm:border sm:bg-white sm:px-3 sm:shadow-[0_1px_2px_rgba(20,60,30,0.04),0_18px_40px_-30px_rgba(20,60,30,0.35)]"
    >
      <div className="relative flex items-center gap-2">
        <div className="min-w-0 flex-1">{leading}</div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label={labels.open}
          aria-expanded={open}
          aria-haspopup="dialog"
          className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-[rgba(20,60,30,0.14)] bg-white px-3.5 text-[13px] font-bold text-grass-900 transition hover:border-grass-300"
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden />
          <span className="hidden min-[420px]:inline">{labels.open}</span>
          {activeCount > 0 ? (
            <span className="grid h-5 min-w-5 place-items-center rounded-full bg-grass-700 px-1 text-[11px] font-extrabold tabular-nums text-white">
              {activeCount}
            </span>
          ) : null}
        </button>
        <FilterSheet
          open={open}
          onClose={close}
          title={labels.title}
          closeLabel={labels.close}
          footer={footer}
        >
          {sheet}
        </FilterSheet>
      </div>
      {chips ? <div className="mt-2">{chips}</div> : null}
    </section>
  );
}
