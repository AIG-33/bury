import { CopyPlus } from "lucide-react";

/**
 * «Создать турнир на основе этого». Opens the organizer's create dialog
 * prefilled from this tournament (nothing is saved until they confirm).
 * Guests go through login and land on the same prefilled dialog. Plain
 * `<a>`: the target is a full-locale path, and crawlers must not follow it.
 */
export function cloneTournamentHref(
  locale: string,
  tournamentId: string,
  authenticated: boolean,
): string {
  const target = `/${locale}/me/tournaments/organized?from=${tournamentId}`;
  return authenticated ? target : `/${locale}/login?next=${encodeURIComponent(target)}`;
}

export function CloneTournamentLink({
  locale,
  tournamentId,
  authenticated,
  label,
  hint,
  variant = "block",
  className,
}: {
  locale: string;
  tournamentId: string;
  authenticated: boolean;
  label: string;
  /** One line under the button: what carries over and what doesn't. */
  hint?: string;
  /** `block` — full-width sidebar button; `pill` — page-header action. */
  variant?: "block" | "pill";
  className?: string;
}) {
  const href = cloneTournamentHref(locale, tournamentId, authenticated);
  if (variant === "pill") {
    return (
      <a
        href={href}
        rel="nofollow"
        className="inline-flex h-9 items-center gap-1.5 rounded-full border border-ink-200 bg-white px-3 text-[12px] font-medium text-ink-700 transition hover:bg-ink-50"
      >
        <CopyPlus className="h-3.5 w-3.5" />
        {label}
      </a>
    );
  }
  return (
    <div className={className}>
      <a
        href={href}
        rel="nofollow"
        className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-ink-100 bg-white px-3 py-2 text-center text-sm font-semibold text-ink-700 transition hover:bg-ink-50"
      >
        <CopyPlus className="h-4 w-4 shrink-0" />
        {label}
      </a>
      {hint && <p className="mt-1.5 text-[11px] leading-snug text-ink-500">{hint}</p>}
    </div>
  );
}
