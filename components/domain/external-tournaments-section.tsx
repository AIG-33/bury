import { getTranslations } from "next-intl/server";
import { CalendarDays, ExternalLink, MapPin, Users } from "lucide-react";
import type { ExternalTournamentRow } from "@/lib/validators/external-tournaments";

/**
 * «Турниры Лиги тенниса · идёт запись» — partner-league announcements on
 * /tournaments and /m/tournaments. Cards link off-site; inside the Capacitor
 * shell NativeBridge routes external anchors to the system browser.
 * Renders nothing when there are no rows.
 */
export async function ExternalTournamentsSection({
  rows,
  locale,
  variant,
}: {
  rows: ExternalTournamentRow[];
  locale: string;
  variant: "web" | "mobile";
}) {
  if (rows.length === 0) return null;
  const t = await getTranslations("externalTournaments");
  const mobile = variant === "mobile";

  const dateFmt = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "Europe/Minsk",
  });
  const toDate = (iso: string) => new Date(`${iso}T12:00:00Z`);
  const dateLabel = (row: ExternalTournamentRow) =>
    (row.ends_on
      ? dateFmt.formatRange(toDate(row.starts_on), toDate(row.ends_on))
      : dateFmt.format(toDate(row.starts_on))
    ).replace(/\./gu, "");

  return (
    <section aria-labelledby="external-tournaments-title">
      <header
        className={mobile ? "mb-2.5 flex items-baseline gap-2" : "mb-3 flex items-center gap-2"}
      >
        <span
          className={`${mobile ? "h-[7px] w-[7px] self-center" : "h-2 w-2"} inline-block shrink-0 rounded-full bg-[#3B5BDB]`}
          aria-hidden
        />
        <h2
          id="external-tournaments-title"
          className={
            mobile
              ? "font-display text-[13.5px] font-extrabold text-grass-900"
              : "section-title text-[18px] md:text-[20px]"
          }
        >
          {t("section_title")}
        </h2>
        <span
          className={
            mobile
              ? "text-[12px] font-bold tabular-nums text-ink-400"
              : "font-mono text-xs tabular-nums text-ink-400"
          }
        >
          ·&nbsp;{rows.length}
        </span>
      </header>
      <p className={`${mobile ? "mb-2.5 text-[11.5px]" : "mb-3 text-xs"} text-ink-500`}>
        {t("disclaimer")}
      </p>

      <ul className={mobile ? "space-y-[12px]" : "grid grid-cols-1 gap-4 lg:grid-cols-2"}>
        {rows.map((row) => {
          const place = [row.venue, row.city].filter(Boolean).join(" · ") || t("place_tba");
          return (
            <li key={row.id} className="list-none">
              <a
                href={row.registration_url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`${row.name} — ${t("cta")} (${t("opens_new_tab")})`}
                className={`relative flex h-full flex-col overflow-hidden text-white shadow-[0_10px_24px_rgba(11,19,43,0.22)] transition-opacity active:opacity-90 ${
                  mobile ? "rounded-[20px]" : "lift-on-hover rounded-xl2"
                }`}
                style={{
                  background: "linear-gradient(150deg,#0B132B 0%,#1C2541 55%,#3A506B 100%)",
                }}
              >
                <div
                  className={`relative flex h-full flex-col ${mobile ? "p-[14px]" : "p-5 md:p-6"}`}
                >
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
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-grass-500 px-[10px] py-[5px] text-[10.5px] font-extrabold leading-none text-white">
                        <span className="pulse-dot text-ball-500" aria-hidden />
                        {t("status_open")}
                      </span>
                      <span className="rounded-full bg-white/15 px-[9px] py-[4px] text-[10px] font-bold uppercase leading-none tracking-wide text-white/90">
                        {t("badge")}
                      </span>
                    </div>
                  </div>

                  <h3
                    className={`font-display font-extrabold leading-[1.15] tracking-[-0.3px] ${
                      mobile ? "mt-3 text-[17px]" : "mt-4 text-[19px] md:text-[21px]"
                    }`}
                  >
                    {row.name}
                  </h3>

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
                      {t("cta")}
                      <ExternalLink className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden />
                    </span>
                  </div>
                </div>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
