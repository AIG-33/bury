import { CalendarDays, ChevronRight, MapPin } from "lucide-react";
import { Link } from "@/i18n/routing";
import type { MyLtTournament } from "@/lib/external-tournaments/my-tournaments";

const LT_GRADIENT = "linear-gradient(150deg,#0B132B 0%,#1C2541 55%,#3A506B 100%)";

export type MyLtTournamentCardLabels = {
  /** «Лига тенниса». */
  club: string;
  status: string;
  date: string;
  /** e.g. «2 победы · 1 поражение», null when nothing is played yet. */
  record: string | null;
};

/**
 * A Liga Tennisa tournament in the player's «Мои турниры» list (web and
 * mobile), next to our own tournament cards. Opens our mirror of the event.
 */
export function MyLtTournamentCard({
  t,
  href,
  labels,
  mobile,
}: {
  t: MyLtTournament;
  href: string;
  labels: MyLtTournamentCardLabels;
  mobile: boolean;
}) {
  const live = t.status === "in_progress";
  const done = t.status === "finished";
  return (
    <Link
      href={href as never}
      className={`flex items-center gap-3 overflow-hidden text-white shadow-[0_6px_16px_rgba(11,19,43,0.16)] transition-opacity hover:opacity-95 active:opacity-90 ${
        mobile ? "rounded-[16px] px-3.5 py-3" : "rounded-xl2 px-5 py-4"
      } ${done ? "opacity-90" : ""}`}
      style={{ background: LT_GRADIENT }}
    >
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-full bg-white/15 px-[8px] py-[4px] text-[9.5px] font-bold uppercase leading-none tracking-wide text-white/90">
            {labels.club}
          </span>
          <span
            className={`rounded-full px-[8px] py-[4px] text-[9.5px] font-extrabold leading-none ${
              live
                ? "bg-ball-500 text-[#0B132B]"
                : done
                  ? "bg-white/20 text-white"
                  : "bg-grass-500 text-white"
            }`}
          >
            {labels.status}
          </span>
        </span>
        <span
          className={`mt-1.5 block truncate font-display font-extrabold leading-tight ${
            mobile ? "text-[14.5px]" : "text-[16px]"
          }`}
        >
          {t.name}
        </span>
        <span
          className={`mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-semibold text-white/75 ${
            mobile ? "text-[11px]" : "text-[12px]"
          }`}
        >
          <span className="inline-flex items-center gap-1 tabular-nums">
            <CalendarDays className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden />
            {labels.date}
          </span>
          {t.city ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              <MapPin className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden />
              <span className="truncate">{t.city}</span>
            </span>
          ) : null}
          {labels.record ? (
            <span className="font-mono font-bold tabular-nums text-ball-500">{labels.record}</span>
          ) : null}
        </span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-white/50" strokeWidth={2.2} aria-hidden />
    </Link>
  );
}
