"use client";

import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

const DESKTOP = "(min-width: 640px)";

function subscribe(cb: () => void) {
  const mq = window.matchMedia(DESKTOP);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

/** True from 640px up; false on the server and on phones (sheet first). */
export function useIsDesktop(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(DESKTOP).matches,
    () => false,
  );
}

/**
 * Filter container that is always in view: a bottom sheet on phones (portal
 * to <body>, so no sticky/blurred ancestor can trap `position: fixed`; clears
 * the safe area and sits above the tab bar) and a panel dropping from the
 * sticky filter bar on wider screens (render it inside a `relative` bar).
 */
export function FilterSheet({
  open,
  onClose,
  title,
  closeLabel,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  closeLabel: string;
  children: ReactNode;
  footer: ReactNode;
}) {
  const desktop = useIsDesktop();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    if (!desktop) document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, desktop, onClose]);

  if (!open) return null;

  const header = (
    <div className="flex items-center justify-between gap-3">
      <h2 className="font-display text-[17px] font-extrabold tracking-[-0.3px] text-grass-900">
        {title}
      </h2>
      <button
        type="button"
        onClick={onClose}
        aria-label={closeLabel}
        className="grid h-9 w-9 place-items-center rounded-full text-ink-500 transition hover:bg-ink-50 hover:text-ink-800"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );

  if (desktop) {
    return (
      <>
        <button
          type="button"
          aria-label={closeLabel}
          tabIndex={-1}
          className="fixed inset-0 z-40 cursor-default"
          onClick={onClose}
        />
        <div
          role="dialog"
          aria-label={title}
          className="absolute right-0 top-full z-50 mt-2 w-[min(440px,calc(100vw-2rem))] rounded-[20px] border border-[rgba(20,60,30,0.1)] bg-white p-4 shadow-[0_24px_60px_-20px_rgba(15,27,20,0.4)]"
        >
          {header}
          <div className="mt-3 max-h-[min(60vh,520px)] space-y-4 overflow-y-auto pr-1">
            {children}
          </div>
          <div className="mt-4 border-t border-ink-100 pt-3">{footer}</div>
        </div>
      </>
    );
  }

  return createPortal(
    <div className="fixed inset-0 z-[90]" role="dialog" aria-modal="true" aria-label={title}>
      <button
        type="button"
        aria-label={closeLabel}
        className="absolute inset-0 bg-grass-900/40"
        onClick={onClose}
      />
      <div
        className={cn(
          "absolute inset-x-0 bottom-0 mx-auto flex max-h-[85dvh] w-full max-w-[520px] flex-col rounded-t-[24px] bg-white px-[18px] pt-3",
        )}
        style={{
          paddingBottom: "max(env(safe-area-inset-bottom), 14px)",
          animation: "ptSheetUp 250ms cubic-bezier(.4,0,.2,1) both",
        }}
      >
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-ink-100" aria-hidden />
        {header}
        <div className="mt-3 min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pb-2">
          {children}
        </div>
        <div className="border-t border-ink-100 pt-3">{footer}</div>
      </div>
      <style>{`@keyframes ptSheetUp { from { transform: translateY(24px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }`}</style>
    </div>,
    document.body,
  );
}
