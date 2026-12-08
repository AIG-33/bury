import type { CSSProperties, ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import {
  ArrowRight,
  CalendarDays,
  Check,
  Clock,
  ExternalLink,
  MapPin,
  Trophy,
  UserPlus,
} from "lucide-react";
import { Link } from "@/i18n/routing";
import { HelpTooltip } from "@/components/help/help-tooltip";
import { buildRoomTheme } from "@/lib/tournaments/branding";
import { initialsOf } from "@/lib/mobile/format";
import type { LandingTournamentTile } from "@/lib/tournaments/landing";
import type { MyApplicationStatus } from "@/lib/tournaments/viewer-query";
import type { ExternalTournamentRow } from "@/lib/validators/external-tournaments";
import type { PublicTournamentRow } from "@/app/[locale]/tournaments/actions";

// «Открыта регистрация» tiles under the landing hero. Our tournaments get a
// «Записаться» CTA into the regular application flow (guests via login with
// `next` back to the tournament); Liga Tennisa tiles say plainly that sign-up
// happens on ligatennisa.com and open it in a new tab.

export type LandingTile = LandingTournamentTile<PublicTournamentRow, ExternalTournamentRow>;

type T = Awaited<ReturnType<typeof getTranslations<"landing.open_now">>>;
type TP = Awaited<ReturnType<typeof getTranslations<"tournamentsPublic">>>;
type TX = Awaited<ReturnType<typeof getTranslations<"externalTournaments">>>;

const PT_GRADIENT = "linear-gradient(150deg,#12331F 0%,#1C6B40 55%,#2A9556 100%)";
const LT_GRADIENT = "linear-gradient(150deg,#0B132B 0%,#1C2541 55%,#3A506B 100%)";

const TILE_CLASS =
  "lift-on-hover relative flex list-none flex-col overflow-hidden rounded-xl2 border border-[rgba(20,60,30,0.08)] bg-white shadow-card";
const STRETCH = "after:absolute after:inset-0 after:content-['']";

function Band({
  style,
  imageStyle,
  scrim,
  logo,
  status,
  badge,
}: {
  style: CSSProperties;
  imageStyle?: string | null;
  scrim?: number;
  logo: ReactNode;
  status: string;
  badge?: string;
}) {
  return (
    <div className="relative h-[84px] shrink-0 text-white" style={style}>
      {imageStyle ? (
        <>
          <div
            aria-hidden
            className="absolute inset-0 bg-cover bg-center"
            style={{ backgroundImage: imageStyle }}
          />
          <div
            aria-hidden
            className="absolute inset-0"
            style={{ background: `rgba(0,0,0,${(scrim ?? 0.5) * 0.7})` }}
          />
        </>
      ) : null}
      <div className="relative flex h-full items-center justify-between gap-3 px-4">
        {logo}
        <div className="flex flex-col items-end gap-1.5">
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-grass-500 px-3 py-1.5 text-[11px] font-extrabold leading-none text-white">
            <span className="pulse-dot text-ball-400" aria-hidden />
            {status}
          </span>
          {badge ? (
            <span className="rounded-full bg-white/15 px-[9px] py-[4px] text-[10px] font-bold uppercase leading-none tracking-wide text-white/90">
              {badge}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function LogoTile({
  url,
  text,
  background,
}: {
  url: string | null;
  text: string;
  background?: string;
}) {
  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt=""
        loading="lazy"
        className="h-12 w-12 shrink-0 rounded-[13px] border-2 border-white/60 bg-white/95 object-contain"
      />
    );
  }
  return (
    <span
      aria-hidden
      className="grid h-12 w-12 shrink-0 place-items-center rounded-[13px] border-2 border-white/55 font-display text-[16px] font-extrabold"
      style={{ background: background ?? "rgba(255,255,255,0.14)" }}
    >
      {text}
    </span>
  );
}

function MetaRow({
  icon,
  children,
  className = "",
}: {
  icon: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <p className={`flex min-w-0 items-center gap-1.5 ${className}`}>
      {icon}
      <span className="min-w-0 truncate tabular-nums">{children}</span>
    </p>
  );
}

const iconCls = "h-3.5 w-3.5 shrink-0 text-ink-400";

function OurTile({
  tile,
  locale,
  authed,
  applied,
  t,
  tp,
  fmt,
}: {
  tile: Extract<LandingTile, { kind: "pt" }>;
  locale: string;
  authed: boolean;
  applied: MyApplicationStatus | undefined;
  t: T;
  tp: TP;
  fmt: Formatters;
}) {
  const { tn, spotsLeft } = tile;
  const theme = buildRoomTheme(tn.branding);
  const venue = tn.venues[0];
  const place = venue
    ? [venue.name, venue.city].filter(Boolean).join(" · ") +
      (tn.venues.length > 1 ? ` +${tn.venues.length - 1}` : "")
    : null;
  const dates = [fmt.range(tn.starts_on, tn.ends_on), tn.start_time?.slice(0, 5)]
    .filter(Boolean)
    .join(" · ");
  const fee =
    tn.entry_fee_byn == null || tn.entry_fee_byn === 0
      ? tp("entry_fee_free")
      : fmt.fee.format(tn.entry_fee_byn);
  const max = tn.max_participants;
  const fill = max != null && max > 0 ? Math.min(100, (tn.participants_count / max) * 100) : null;
  const detailHref = `/tournaments/${tn.id}`;

  return (
    <li className={TILE_CLASS}>
      <Band
        style={
          Object.keys(theme.backgroundStyle).length > 0
            ? theme.backgroundStyle
            : { background: PT_GRADIENT }
        }
        imageStyle={theme.bannerImageStyle}
        scrim={theme.scrimOpacity}
        logo={
          <LogoTile
            url={theme.logoUrl}
            text={initialsOf(tn.name)}
            background={theme.accentColor ?? undefined}
          />
        }
        status={t("status_open")}
      />
      <div className="flex flex-1 flex-col p-4 md:p-5">
        <h3 className="font-display text-[17px] font-extrabold leading-snug tracking-[-0.3px] text-ink-900">
          <Link href={detailHref} className={`${STRETCH} hover:text-grass-800`}>
            {tn.name}
          </Link>
        </h3>
        <div className="mt-2 space-y-1 text-[12.5px] font-semibold text-ink-600">
          <MetaRow icon={<CalendarDays className={iconCls} aria-hidden />}>{dates}</MetaRow>
          {place ? (
            <MetaRow icon={<MapPin className={iconCls} aria-hidden />}>{place}</MetaRow>
          ) : null}
          {tn.registration_deadline ? (
            <MetaRow
              icon={<Clock className="h-3.5 w-3.5 shrink-0" aria-hidden />}
              className="text-clay-600"
            >
              {t("deadline", {
                date: fmt.day.format(new Date(tn.registration_deadline)).replace(/\./gu, ""),
              })}
            </MetaRow>
          ) : null}
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <span className="chip chip-ink">{tp(`format.${tn.format}`)}</span>
          {tn.discipline === "doubles" ? (
            <span className="chip chip-ink">{tp("detail.discipline_doubles")}</span>
          ) : null}
          {tn.surface ? (
            <span className="chip chip-ink">{tp(`surfaces.${tn.surface}`)}</span>
          ) : null}
        </div>
        <div className="mt-3">
          <div className="flex items-baseline justify-between gap-2 text-[12px] font-bold tabular-nums">
            <span className="text-ink-700">
              {t("registered", { count: tn.participants_count })}
              {max != null ? ` / ${max}` : ""}
            </span>
            <span
              className={spotsLeft != null && spotsLeft <= 3 ? "text-clay-600" : "text-grass-700"}
            >
              {spotsLeft != null ? t("spots_left", { count: spotsLeft }) : t("spots_unlimited")}
            </span>
          </div>
          {fill != null ? (
            <div
              role="meter"
              aria-valuemin={0}
              aria-valuemax={max ?? 0}
              aria-valuenow={tn.participants_count}
              aria-label={t("spots_aria", { count: tn.participants_count, max: max ?? 0 })}
              className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-ink-100"
            >
              <div
                className="h-full rounded-full bg-grass-500"
                style={{ width: `${Math.max(fill, 4)}%` }}
              />
            </div>
          ) : null}
        </div>
        <div className="mt-auto flex items-center justify-between gap-3 pt-4">
          <span className="font-mono text-[17px] font-bold tabular-nums leading-none text-ink-900">
            {fee}
          </span>
          {applied ? (
            <span className="relative z-10 inline-flex h-10 items-center gap-1.5 rounded-[13px] border border-grass-200 bg-grass-50 px-3.5 text-[13px] font-bold text-grass-800">
              {applied === "approved" ? (
                <Check className="h-4 w-4" aria-hidden />
              ) : (
                <Clock className="h-4 w-4" aria-hidden />
              )}
              {applied === "approved" ? t("applied_approved") : t("applied_pending")}
            </span>
          ) : authed ? (
            <Link href={`${detailHref}#apply`} className="btn btn-primary btn-sm relative z-10">
              <UserPlus className="h-4 w-4" aria-hidden />
              {t("register")}
            </Link>
          ) : (
            <a
              href={`/${locale}/login?next=${encodeURIComponent(`/${locale}${detailHref}#apply`)}`}
              rel="nofollow"
              className="btn btn-primary btn-sm relative z-10"
            >
              <UserPlus className="h-4 w-4" aria-hidden />
              {t("register")}
            </a>
          )}
        </div>
      </div>
    </li>
  );
}

function LeagueTile({
  row,
  t,
  tx,
  fmt,
}: {
  row: ExternalTournamentRow;
  t: T;
  tx: TX;
  fmt: Formatters;
}) {
  const place = [row.venue, row.city].filter(Boolean).join(" · ") || tx("place_tba");
  return (
    <li className={TILE_CLASS}>
      <Band
        style={{ background: LT_GRADIENT }}
        logo={<LogoTile url={row.image_url} text="LT" />}
        status={t("status_open")}
        badge={tx("badge")}
      />
      <div className="flex flex-1 flex-col p-4 md:p-5">
        <h3 className="font-display text-[17px] font-extrabold leading-snug tracking-[-0.3px] text-ink-900">
          {row.name}
        </h3>
        <div className="mt-2 space-y-1 text-[12.5px] font-semibold text-ink-600">
          <MetaRow icon={<CalendarDays className={iconCls} aria-hidden />}>
            {fmt.range(row.starts_on, row.ends_on)}
          </MetaRow>
          <MetaRow icon={<MapPin className={iconCls} aria-hidden />}>{place}</MetaRow>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {row.category ? (
            <span className="chip relative z-10 bg-[#E8ECF6] text-[#1C2541]">
              {row.category}
              <HelpTooltip term="lt_tier" />
            </span>
          ) : null}
          {row.discipline ? (
            <span className="chip chip-ink">{tx(`discipline_${row.discipline}`)}</span>
          ) : null}
        </div>
        {row.participants_count != null ? (
          <p className="mt-3 text-[12px] font-bold tabular-nums text-ink-700">
            {t("registered", { count: row.participants_count })}
            {row.max_participants != null ? ` / ${row.max_participants}` : ""}
          </p>
        ) : null}
        <div className="mt-auto pt-4">
          <a
            href={row.registration_url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${row.name} — ${tx("cta")} (${tx("opens_new_tab")})`}
            className={`btn btn-sm w-full bg-[#1C2541] text-white hover:bg-[#0B132B] ${STRETCH}`}
          >
            {tx("cta")}
            <ExternalLink className="h-4 w-4" aria-hidden />
          </a>
        </div>
      </div>
    </li>
  );
}

type Formatters = {
  day: Intl.DateTimeFormat;
  fee: Intl.NumberFormat;
  range: (from: string, to: string | null) => string;
};

export async function LandingOpenTournaments({
  locale,
  tiles,
  authed,
  applications,
}: {
  locale: string;
  tiles: LandingTile[];
  authed: boolean;
  applications: Map<string, MyApplicationStatus>;
}) {
  const [t, tp, tx] = await Promise.all([
    getTranslations("landing.open_now"),
    getTranslations("tournamentsPublic"),
    getTranslations("externalTournaments"),
  ]);
  const day = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "Europe/Minsk",
  });
  // `starts_on` / `ends_on` are calendar dates — pin them to Minsk midday.
  const date = (iso: string) => new Date(`${iso}T12:00:00+03:00`);
  const fmt: Formatters = {
    day,
    fee: new Intl.NumberFormat(locale, {
      style: "currency",
      currency: "BYN",
      currencyDisplay: "code",
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }),
    range: (from, to) =>
      (to && to !== from ? day.formatRange(date(from), date(to)) : day.format(date(from))).replace(
        /\./gu,
        "",
      ),
  };

  return (
    <section className="page-shell !py-8 md:!py-10" aria-label={t("title")}>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="label-eyebrow">{t("eyebrow")}</p>
          <h2 className="section-title mt-1">{t("title")}</h2>
          <p className="mt-1 max-w-2xl text-[13px] text-ink-500">{t("subtitle")}</p>
        </div>
        <Link
          href="/tournaments"
          className="inline-flex min-h-[44px] items-center gap-1.5 text-[13px] font-bold text-grass-600 transition-colors hover:text-grass-800"
        >
          {t("all")}
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>

      {tiles.length === 0 ? (
        <div className="surface-soft flex flex-col items-start gap-3 sm:flex-row sm:items-center">
          <span className="icon-preview">
            <Trophy className="h-5 w-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-[16px] font-extrabold text-ink-900">
              {t("empty_title")}
            </h3>
            <p className="mt-0.5 max-w-xl text-[13px] leading-relaxed text-ink-500">
              {t("empty_body")}
            </p>
          </div>
          <Link href="/tournaments" className="btn btn-secondary btn-sm shrink-0">
            {t("empty_cta")}
          </Link>
        </div>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 max-sm:[&>li:nth-child(n+5)]:hidden">
          {tiles.map((tile) =>
            tile.kind === "pt" ? (
              <OurTile
                key={tile.tn.id}
                tile={tile}
                locale={locale}
                authed={authed}
                applied={applications.get(tile.tn.id)}
                t={t}
                tp={tp}
                fmt={fmt}
              />
            ) : (
              <LeagueTile key={tile.row.id} row={tile.row} t={t} tx={tx} fmt={fmt} />
            ),
          )}
        </ul>
      )}
    </section>
  );
}
