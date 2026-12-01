import { getTranslations } from "next-intl/server";
import { CalendarDays, ChevronRight, ExternalLink, MapPin, Trophy, Users } from "lucide-react";
import { Link } from "@/i18n/routing";
import type { ExternalTournamentRow } from "@/lib/validators/external-tournaments";

const LT_GRADIENT = "linear-gradient(150deg,#0B132B 0%,#1C2541 55%,#3A506B 100%)";

type Variant = "web" | "mobile";

function externalDetailHref(row: ExternalTournamentRow, variant: Variant) {
  return `${variant === "mobile" ? "/m" : ""}/tournaments/lt/${row.external_id}`;
}

function makeDateLabel(locale: string) {
  const dateFmt = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "Europe/Minsk",
  });
  const toDate = (iso: string) => new Date(`${iso}T12:00:00Z`);
  return (row: Pick<ExternalTournamentRow, "starts_on" | "ends_on">) =>
    (row.ends_on && row.ends_on !== row.starts_on
      ? dateFmt.formatRange(toDate(row.starts_on), toDate(row.ends_on))
      : dateFmt.format(toDate(row.starts_on))
    ).replace(/\./gu, "");
}

function SectionHeader({
  id,
  title,
  count,
  note,
  mobile,
}: {
  id: string;
  title: string;
  count: number;
  note: string;
  mobile: boolean;
}) {
  return (
    <>
      <header
        className={mobile ? "mb-2.5 flex items-baseline gap-2" : "mb-3 flex items-center gap-2"}
      >
        <span
          className={`${mobile ? "h-[7px] w-[7px] self-center" : "h-2 w-2"} inline-block shrink-0 rounded-full bg-[#3B5BDB]`}
          aria-hidden
        />
        <h3
          id={id}
          className={
            mobile
              ? "font-display text-[13.5px] font-extrabold text-grass-900"
              : "section-title text-[16px] md:text-[18px]"
          }
        >
          {title}
        </h3>
        <span
          className={
            mobile
              ? "text-[12px] font-bold tabular-nums text-ink-400"
              : "font-mono text-xs tabular-nums text-ink-400"
          }
        >
          ·&nbsp;{count}
        </span>
      </header>
      <p className={`${mobile ? "mb-2.5 text-[11.5px]" : "mb-3 text-xs"} text-ink-500`}>{note}</p>
    </>
  );
}

/**
 * Liga Tennisa cards on /tournaments and /m/tournaments, rendered inside the
 * matching status group. `registration` cards link off-site to sign-up (in
 * the Capacitor shell NativeBridge routes external anchors to the system
 * browser); `in_progress` cards open our results page. Renders nothing when
 * there are no rows.
 */
export async function ExternalTournamentsSection({
  rows,
  locale,
  variant,
  mode = "registration",
}: {
  rows: ExternalTournamentRow[];
  locale: string;
  variant: Variant;
  mode?: "registration" | "in_progress";
}) {
  if (rows.length === 0) return null;
  const t = await getTranslations("externalTournaments");
  const mobile = variant === "mobile";
  const live = mode === "in_progress";
  const dateLabel = makeDateLabel(locale);
  const titleId = `external-tournaments-${mode}-title`;

  return (
    <section aria-labelledby={titleId}>
      <SectionHeader
        id={titleId}
        title={live ? t("section_title_live") : t("section_title")}
        count={rows.length}
        note={live ? t("disclaimer_live") : t("disclaimer")}
        mobile={mobile}
      />

      <ul className={mobile ? "space-y-[12px]" : "grid grid-cols-1 gap-4 lg:grid-cols-2"}>
        {rows.map((row) => {
          const place = [row.venue, row.city].filter(Boolean).join(" · ") || t("place_tba");
          const cardCls = `relative flex h-full flex-col overflow-hidden text-white shadow-[0_10px_24px_rgba(11,19,43,0.22)] transition-opacity active:opacity-90 ${
            mobile ? "rounded-[20px]" : "lift-on-hover rounded-xl2"
          }`;
          const body = (
            <div className={`relative flex h-full flex-col ${mobile ? "p-[14px]" : "p-5 md:p-6"}`}>
              <div className="flex items-start justify-between gap-3">
                {row.image_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={row.image_url}
                    alt=""
                    loading="lazy"
                    className={`${mobile ? "h-[52px] w-[52px]" : "h-14 w-14"} shrink-0 rounded-[14px] border-2 border-white/55 bg-white/95 object-contain`}
                  />
                ) : (
                  <span
                    className={`${mobile ? "h-[52px] w-[52px] text-[15px]" : "h-14 w-14 text-[16px]"} grid shrink-0 place-items-center rounded-[14px] border-2 border-white/55 bg-white/10 font-display font-extrabold`}
                    aria-hidden
                  >
                    LT
                  </span>
                )}
                <div className="flex flex-col items-end gap-1.5">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-[10px] py-[5px] text-[10.5px] font-extrabold leading-none ${
                      live ? "bg-ball-500 text-[#0B132B]" : "bg-grass-500 text-white"
                    }`}
                  >
                    <span
                      className={`pulse-dot ${live ? "text-[#0B132B]" : "text-ball-500"}`}
                      aria-hidden
                    />
                    {live ? t("status_live") : t("status_open")}
                  </span>
                  <span className="rounded-full bg-white/15 px-[9px] py-[4px] text-[10px] font-bold uppercase leading-none tracking-wide text-white/90">
                    {t("badge")}
                  </span>
                </div>
              </div>

              <h4
                className={`font-display font-extrabold leading-[1.15] tracking-[-0.3px] ${
                  mobile ? "mt-3 text-[17px]" : "mt-4 text-[19px] md:text-[21px]"
                }`}
              >
                {row.name}
              </h4>

              <div
                className={`mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold text-white/85 ${
                  mobile ? "text-[11.5px]" : "text-[12.5px]"
                }`}
              >
                <span className="inline-flex items-center gap-1">
                  <CalendarDays className="h-[13px] w-[13px] shrink-0" strokeWidth={2} />
                  <span className="tabular-nums">{dateLabel(row)}</span>
                </span>
                <span className="inline-flex min-w-0 items-center gap-1">
                  <MapPin className="h-[13px] w-[13px] shrink-0" strokeWidth={2} />
                  <span className="truncate">{place}</span>
                </span>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                {row.category ? (
                  <span className="rounded-full bg-black/30 px-[9px] py-[5px] text-[10.5px] font-bold leading-none text-white/90">
                    {row.category}
                  </span>
                ) : null}
                {row.discipline ? (
                  <span className="rounded-full bg-black/30 px-[9px] py-[5px] text-[10.5px] font-bold leading-none text-white/90">
                    {t(`discipline_${row.discipline}`)}
                  </span>
                ) : null}
                {row.participants_count != null ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-black/30 px-[9px] py-[5px] text-[10.5px] font-bold tabular-nums leading-none text-white/90">
                    <Users className="h-[11px] w-[11px]" strokeWidth={2.2} />
                    {row.max_participants
                      ? `${row.participants_count} / ${row.max_participants}`
                      : t("participants", { count: row.participants_count })}
                  </span>
                ) : null}
              </div>

              <div className={`mt-auto ${mobile ? "pt-3" : "pt-4"}`}>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full bg-white font-bold text-[#0B132B] ${
                    mobile ? "px-3.5 py-2 text-[12px]" : "px-4 py-2 text-[13px]"
                  }`}
                >
                  {live ? t("cta_results") : t("cta")}
                  {live ? (
                    <ChevronRight className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden />
                  ) : (
                    <ExternalLink className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden />
                  )}
                </span>
              </div>
            </div>
          );
          return (
            <li key={row.id} className="list-none">
              {live ? (
                <Link
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  href={externalDetailHref(row, variant) as any}
                  className={cardCls}
                  style={{ background: LT_GRADIENT }}
                >
                  {body}
                </Link>
              ) : (
                <a
                  href={row.registration_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${row.name} — ${t("cta")} (${t("opens_new_tab")})`}
                  className={cardCls}
                  style={{ background: LT_GRADIENT }}
                >
                  {body}
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const FINISHED_PREVIEW = 6;

/**
 * Finished Liga Tennisa tournaments of the season — one compact dark panel
 * (date · name · winner) instead of ~200 cards; the tail folds into
 * <details>. Each row opens our results page.
 */
export async function ExternalFinishedList({
  rows,
  locale,
  variant,
}: {
  rows: ExternalTournamentRow[];
  locale: string;
  variant: Variant;
}) {
  if (rows.length === 0) return null;
  const t = await getTranslations("externalTournaments");
  const mobile = variant === "mobile";
  const dateLabel = makeDateLabel(locale);
  const year = rows[0]?.starts_on.slice(0, 4) ?? "";
  const head = rows.slice(0, FINISHED_PREVIEW);
  const tail = rows.slice(FINISHED_PREVIEW);

  const item = (row: ExternalTournamentRow) => (
    <li key={row.id} className="list-none">
      <Link
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        href={externalDetailHref(row, variant) as any}
        className={`flex items-center gap-3 transition-colors hover:bg-white/[0.06] active:bg-white/[0.08] ${
          mobile ? "px-3.5 py-3" : "px-4 py-3 md:px-5"
        }`}
      >
        <span
          className={`w-[58px] shrink-0 font-semibold tabular-nums leading-tight text-white/70 ${
            mobile ? "text-[11px]" : "text-[12px]"
          }`}
        >
          {dateLabel(row)}
        </span>
        <span className="min-w-0 flex-1">
          <span
            className={`block truncate font-display font-extrabold leading-tight ${
              mobile ? "text-[13.5px]" : "text-[14.5px]"
            }`}
          >
            {row.name}
          </span>
          <span
            className={`mt-0.5 flex items-center gap-1 truncate text-white/70 ${
              mobile ? "text-[11px]" : "text-[12px]"
            }`}
          >
            {row.winner_name ? (
              <>
                <Trophy className="h-3 w-3 shrink-0 text-ball-500" strokeWidth={2.2} aria-hidden />
                <span className="truncate">{t("winner_short", { name: row.winner_name })}</span>
              </>
            ) : (
              <span className="truncate">
                {row.matches_count
                  ? t("matches_count", { count: row.matches_count })
                  : t("no_winner")}
              </span>
            )}
          </span>
        </span>
        {row.category && !mobile ? (
          <span className="hidden shrink-0 rounded-full bg-black/30 px-[9px] py-[5px] text-[10.5px] font-bold leading-none text-white/90 sm:inline">
            {row.category}
          </span>
        ) : null}
        <ChevronRight className="h-4 w-4 shrink-0 text-white/50" strokeWidth={2.2} aria-hidden />
      </Link>
    </li>
  );

  return (
    <section aria-labelledby="external-tournaments-finished-title">
      <SectionHeader
        id="external-tournaments-finished-title"
        title={t("section_title_finished", { year })}
        count={rows.length}
        note={t("disclaimer_finished")}
        mobile={mobile}
      />
      <div
        className={`overflow-hidden text-white shadow-[0_10px_24px_rgba(11,19,43,0.18)] ${
          mobile ? "rounded-[20px]" : "rounded-xl2"
        }`}
        style={{ background: LT_GRADIENT }}
      >
        <ul className="divide-y divide-white/10">{head.map(item)}</ul>
        {tail.length > 0 ? (
          <details className="group border-t border-white/10">
            <summary
              className={`flex cursor-pointer list-none items-center justify-center gap-1.5 font-bold text-white/90 hover:bg-white/[0.06] [&::-webkit-details-marker]:hidden ${
                mobile ? "py-3 text-[12px]" : "py-3 text-[13px]"
              }`}
            >
              {t("show_all", { count: rows.length })}
              <ChevronRight
                className="h-3.5 w-3.5 rotate-90 transition-transform group-open:-rotate-90"
                strokeWidth={2.4}
                aria-hidden
              />
            </summary>
            <ul className="divide-y divide-white/10 border-t border-white/10">{tail.map(item)}</ul>
          </details>
        ) : null}
      </div>
    </section>
  );
}
