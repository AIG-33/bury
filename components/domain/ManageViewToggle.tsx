"use client";

import { useState, type ReactNode } from "react";
import { Eye, Settings2 } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Two renderings of a tournament page for its manager: the control board
 * (default) and exactly what players see. Both trees are server-rendered;
 * this only switches which one is visible.
 */
export function ManageViewToggle({
  header,
  manage,
  view,
  labels,
}: {
  /** Who the viewer is here and the help panel. */
  header: ReactNode;
  manage: ReactNode;
  view: ReactNode;
  labels: { manage: string; view: string };
}) {
  const [mode, setMode] = useState<"manage" | "view">("manage");
  const tab = (value: "manage" | "view", label: string, icon: ReactNode) => (
    <button
      type="button"
      role="tab"
      aria-selected={mode === value}
      onClick={() => setMode(value)}
      className={cn(
        "inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold transition",
        mode === value ? "bg-grass-700 text-white" : "text-ink-600 hover:bg-ink-50",
      )}
    >
      {icon}
      {label}
    </button>
  );
  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-2xl border border-grass-200 bg-grass-50/50 p-4">
        {header}
        <div
          role="tablist"
          className="flex w-full rounded-full border border-ink-100 bg-white p-0.5 shadow-sm sm:max-w-sm"
        >
          {tab("manage", labels.manage, <Settings2 className="h-3.5 w-3.5" />)}
          {tab("view", labels.view, <Eye className="h-3.5 w-3.5" />)}
        </div>
      </section>
      <div hidden={mode !== "manage"}>{manage}</div>
      <div hidden={mode !== "view"} className="space-y-6">
        {view}
      </div>
    </div>
  );
}
