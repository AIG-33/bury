"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale } from "next-intl";
import { Link, usePathname, useRouter } from "@/i18n/routing";
import { ChevronRight, ClipboardCheck, Loader2, LogIn, Radio, UserSearch } from "lucide-react";
import type { ScoreChoice } from "@/lib/matches/score-target";
import { expireScoreTarget, resolveScoreTarget, useHasCurrentMatch } from "./score-target";

// =============================================================================
// Central «Счёт» button of the tab bar: the score of MY match.
//   * one match on now / about to start → straight to its scoring screen
//     (the caption then reads «Мой матч»);
//   * several candidates → a short list of them on top of the sheet;
//   * no match, or a guest → the sheet with plainly worded options.
// Which match counts: lib/matches/score-target.ts.
// Rendered through a portal — the tab bar's backdrop-blur creates a containing
// block that would otherwise trap the fixed overlay.
// =============================================================================

export type MPlaySheetLabels = {
  open: string;
  open_match: string;
  my_match: string;
  title: string;
  subtitle: string;
  choose_title: string;
  choose_subtitle: string;
  other_divider: string;
  live_title: string;
  live_sub: string;
  record_title: string;
  record_sub: string;
  find_title: string;
  find_sub: string;
  guest_title: string;
  guest_subtitle: string;
  guest_body: string;
  guest_login: string;
  phase_scoring: string;
  phase_now: string;
  phase_today: string;
  vs: string;
  match_fallback: string;
  cancel: string;
};

type Props = {
  /** Caption under the button («Счёт»). */
  label: string;
  labels: MPlaySheetLabels;
  authed: boolean;
};

export function MPlayFab({ label, labels, authed }: Props) {
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<ScoreChoice[]>([]);
  const [resolving, setResolving] = useState(false);
  const [mounted, setMounted] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const locale = useLocale();
  const hasMatch = useHasCurrentMatch(authed, pathname);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Close after in-app navigation (Link click keeps the component mounted).
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open]);

  const onTap = async () => {
    if (resolving) return;
    if (!authed) {
      setOpen(true);
      return;
    }
    setResolving(true);
    try {
      const target = await resolveScoreTarget();
      if (target.kind === "open") {
        expireScoreTarget();
        router.push(`/m/live/${target.match.id}` as never);
        return;
      }
      setChoices(target.kind === "choose" ? target.matches : []);
      setOpen(true);
    } finally {
      setResolving(false);
    }
  };

  const close = () => setOpen(false);
  const choosing = choices.length > 0;
  /** Guests go through login and come back to the option they picked. */
  const gated = (path: string) =>
    authed ? path : `/login?next=${encodeURIComponent(`/${locale}${path}`)}`;

  const timeFmt = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Minsk",
  });
  const phaseText = (m: ScoreChoice) => {
    if (m.phase === "scoring") return labels.phase_scoring;
    if (m.at) return timeFmt.format(new Date(m.at));
    return m.phase === "now" ? labels.phase_now : labels.phase_today;
  };

  const overlay = (
    <div className="fixed inset-0 z-[70]" role="dialog" aria-modal="true" aria-label={labels.title}>
      <button
        type="button"
        aria-label={labels.cancel}
        className="absolute inset-0 bg-grass-900/45"
        onClick={close}
      />
      <div
        className="absolute inset-x-0 bottom-0 mx-auto max-h-[88dvh] w-full max-w-[430px] overflow-y-auto rounded-t-[26px] bg-[#F6FAF1] px-[18px] pt-3"
        style={{
          paddingBottom: "max(env(safe-area-inset-bottom), 16px)",
          animation: "mPlaySheetUp 250ms cubic-bezier(.4,0,.2,1) both",
        }}
      >
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-ink-100" aria-hidden />
        <h2 className="text-center font-display text-[21px] font-extrabold tracking-[-0.5px] text-grass-900">
          {choosing ? labels.choose_title : labels.title}
        </h2>
        <p className="mx-auto mt-1 max-w-[320px] text-center text-[12.5px] font-semibold leading-[1.4] text-ink-500">
          {choosing ? labels.choose_subtitle : authed ? labels.subtitle : labels.guest_subtitle}
        </p>

        {choosing ? (
          <>
            <ul className="mt-4 space-y-2">
              {choices.map((m) => (
                <li key={m.id}>
                  <Link
                    href={`/m/live/${m.id}` as never}
                    onClick={() => {
                      expireScoreTarget();
                      close();
                    }}
                    className="flex items-center gap-3 rounded-[16px] p-3.5 text-white shadow-[0_10px_22px_rgba(28,122,70,0.24)] transition-opacity active:opacity-85"
                    style={{ background: "linear-gradient(135deg,#1C6B40,#2A9556)" }}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-[11.5px] font-bold tabular-nums text-ball-500">
                        {phaseText(m)}
                      </span>
                      <span className="mt-0.5 block break-words font-display text-[15px] font-extrabold leading-tight">
                        {m.opponents.length > 0
                          ? `${labels.vs} ${m.opponents.join(" / ")}`
                          : labels.match_fallback}
                      </span>
                      {m.tournamentName ? (
                        <span className="mt-0.5 block truncate text-[11.5px] font-semibold text-white/75">
                          {m.tournamentName}
                        </span>
                      ) : null}
                    </span>
                    <ChevronRight className="h-[18px] w-[18px] shrink-0" strokeWidth={2.2} />
                  </Link>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex items-center gap-3" aria-hidden>
              <span className="h-px flex-1 bg-[rgba(20,60,30,0.08)]" />
              <span className="text-[11px] font-bold text-ink-500">{labels.other_divider}</span>
              <span className="h-px flex-1 bg-[rgba(20,60,30,0.08)]" />
            </div>
          </>
        ) : null}

        {!authed ? (
          <div className="mt-4 rounded-[16px] bg-ball-100 p-3.5">
            <p className="font-display text-[14px] font-extrabold text-grass-900">
              {labels.guest_title}
            </p>
            <p className="mt-1 text-[12px] font-semibold leading-[1.4] text-ink-700">
              {labels.guest_body}
            </p>
            <Link
              href={gated("/m") as never}
              onClick={close}
              className="mt-3 flex h-11 items-center justify-center gap-2 rounded-[13px] bg-pt-primary font-display text-[14px] font-extrabold text-white transition-opacity active:opacity-85"
            >
              <LogIn className="h-[17px] w-[17px]" strokeWidth={2.2} />
              {labels.guest_login}
            </Link>
          </div>
        ) : null}

        <div className="mt-3 space-y-2">
          <SheetRow
            href={gated("/m/record?mode=live")}
            title={labels.live_title}
            sub={labels.live_sub}
            onNavigate={close}
          >
            <Radio className="h-[19px] w-[19px]" strokeWidth={2} />
          </SheetRow>
          <SheetRow
            href={gated("/m/record")}
            title={labels.record_title}
            sub={labels.record_sub}
            onNavigate={close}
          >
            <ClipboardCheck className="h-[19px] w-[19px]" strokeWidth={1.9} />
          </SheetRow>
          <SheetRow
            href="/m/game"
            title={labels.find_title}
            sub={labels.find_sub}
            onNavigate={close}
          >
            <UserSearch className="h-[19px] w-[19px]" strokeWidth={1.9} />
          </SheetRow>
        </div>

        <button
          type="button"
          className="mt-2 flex h-12 w-full items-center justify-center font-display text-[14px] font-bold text-ink-500 transition-opacity active:opacity-85"
          onClick={close}
        >
          {labels.cancel}
        </button>
      </div>
      <style>{`@keyframes mPlaySheetUp { from { transform: translateY(18px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }`}</style>
    </div>
  );

  return (
    <>
      <button
        type="button"
        aria-label={hasMatch ? labels.open_match : labels.open}
        aria-haspopup={hasMatch ? undefined : "dialog"}
        aria-expanded={hasMatch ? undefined : open}
        aria-busy={resolving}
        onClick={() => void onTap()}
        className="relative flex flex-1 flex-col items-center justify-end gap-[3px] pb-1 pt-0.5"
      >
        <span
          className="absolute -top-[30px] grid h-[54px] w-[54px] place-items-center rounded-full border-[3px] border-white text-grass-900 shadow-[0_10px_24px_rgba(163,203,56,0.55)] transition-transform active:scale-95"
          style={{ background: "linear-gradient(135deg,#D4F16C,#B7E23F)" }}
        >
          {resolving ? (
            <Loader2 className="h-[22px] w-[22px] animate-spin" strokeWidth={2.4} />
          ) : (
            <span
              aria-hidden
              className="font-display text-[17px] font-extrabold tabular-nums leading-none tracking-[-0.3px]"
            >
              6:4
            </span>
          )}
        </span>
        <span className="whitespace-nowrap font-display text-[10px] font-bold leading-none text-grass-600">
          {hasMatch ? labels.my_match : label}
        </span>
        {/* Spacer keeps the caption aligned with the glow-dot slot of other tabs. */}
        <span className="h-[3px] w-[3px]" aria-hidden />
      </button>

      {open && mounted ? createPortal(overlay, document.body) : null}
    </>
  );
}

function SheetRow({
  href,
  title,
  sub,
  onNavigate,
  children,
}: {
  href: string;
  title: string;
  sub: string;
  onNavigate: () => void;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href as never}
      onClick={onNavigate}
      className="flex items-center gap-3 rounded-[15px] border border-[rgba(20,60,30,0.07)] bg-white p-3 shadow-[0_1px_2px_rgba(20,60,30,0.04)] transition-opacity active:opacity-85"
    >
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[12px] bg-pt-icon text-grass-600">
        {children}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-display text-[14.5px] font-extrabold leading-tight text-ink-900">
          {title}
        </span>
        <span className="mt-0.5 block text-[12px] font-semibold leading-[1.35] text-ink-500">
          {sub}
        </span>
      </span>
      <ChevronRight className="h-[16px] w-[16px] shrink-0 text-[#A7B5A9]" strokeWidth={2} />
    </Link>
  );
}
