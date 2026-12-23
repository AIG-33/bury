"use client";

import { useState, type ReactNode } from "react";
import { Eye, Settings2 } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Two renderings of one section for a tournament manager: the organizer
 * controls (default) and what players see. Both trees are server-rendered;
 * this only switches which one is visible.
 */
export function ManageViewToggle({
  manage,
  view,
  labels,
}: {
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
        "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition",
        mode === value ? "bg-grass-700 text-white" : "text-ink-600 hover:bg-ink-50",
      )}
    >
      {icon}
      {label}
    </button>
  );
  return (
    <div className="space-y-4">
      <div
        role="tablist"
        className="inline-flex rounded-full border border-ink-100 bg-white p-0.5 shadow-sm"
      >
        {tab("manage", labels.manage, <Settings2 className="h-3.5 w-3.5" />)}
        {tab("view", labels.view, <Eye className="h-3.5 w-3.5" />)}
      </div>
      <div hidden={mode !== "manage"} className="space-y-4">
        {manage}
      </div>
      <div hidden={mode !== "view"}>{view}</div>
    </div>
  );
}
