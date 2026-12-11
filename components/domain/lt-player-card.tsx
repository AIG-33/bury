import { getTranslations } from "next-intl/server";
import { ExternalLink, Trophy, Users } from "lucide-react";
import { Link } from "@/i18n/routing";
import { HelpTooltip } from "@/components/help/help-tooltip";
import { MatchScoreTiles } from "@/components/domain/match-score";
import { MPhotoHero } from "@/components/mobile/m-photo-hero";
import { EloDeltaBadge, RatingAtMatch } from "@/components/match/elo-delta-badge";
import { ExternalEloChart, type ExternalEloPoint } from "@/components/rating/external-elo-chart";
import { getChartPointCopy } from "@/components/rating/chart-point-copy";
import { loadLtChartPointInfo, ltChartPointId } from "@/lib/rating/chart-points-query";
import type {
  LtCardMatch,
  LtCardPerson,
  LtPlayerCard,
} from "@/lib/external-tournaments/player-card";
import type { LtDiscipline, LtEloPoint } from "@/lib/external-tournaments/lt-elo";

type Variant = "web" | "mobile";
type T = Awaited<ReturnType<typeof getTranslations<"ltPlayer">>>;

const LT_GRADIENT = "linear-gradient(150deg,#0B132B 0%,#1C2541 55%,#3A506B 100%)";

function toChartPoints(points: LtEloPoint[], discipline: LtDiscipline): ExternalEloPoint[] {
  return points.map((p, i) => ({
    id: ltChartPointId(discipline, i),
    created_at: p.at,
    old_elo: null,
    new_elo: p.elo,
    delta: p.delta ?? 0,
    discipline,
    display_tier_old: null,
    display_tier_new: "",
    is_calibrating: false,
    reason: p.source === "match" ? "lt_match" : "lt_snapshot",
  }));
}

/** League Elo chart (singles + doubles); before two points: «collecting since …». */
export async function LtEloChartBlock({ card, locale }: { card: LtPlayerCard; locale: string }) {
  const [t, pointInfo, pointCopy] = await Promise.all([
    getTranslations("ltPlayer"),
    loadLtChartPointInfo(card),
    getChartPointCopy(),
  ]);
  const day = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Europe/Minsk",
  });
  const since = card.firstObservedAt
    ? t("chart_since", { date: day.format(new Date(card.firstObservedAt)) })
    : t("chart_never");
  return (
    <ExternalEloChart
      singles={toChartPoints(card.series.singles, "singles")}
      doubles={toChartPoints(card.series.doubles, "doubles")}
      locale={locale === "en" ? "en" : "ru"}
      copy={{
        empty: since,
        not_enough_points: since,
        elo_axis: t("axis"),
        delta: t("delta"),
        singles_label: t("singles"),
        doubles_label: t("doubles"),
        calibrating_label: "",
        reason_initial: t("reason_snapshot"),
        reason_refresh: t("reason_snapshot"),
        reason_admin: t("reason_snapshot"),
        reason_lt_match: t("reason_match"),
        reason_lt_snapshot: t("reason_snapshot"),
      }}
      pointInfo={pointInfo}
      pointCopy={pointCopy}
    />
  );
}

/**
 * Current league Elo per discipline with the place in the league ranking.
 * Sits next to the photo, so it stays compact until there is room (md+, web).
 */
export function LtEloNumbers({
  card,
  t,
  compact,
}: {
  card: LtPlayerCard;
  t: T;
  compact?: boolean;
}) {
  const p = card.player;
  const cells = [
    { label: t("singles"), elo: p.lt_elo, rank: p.lt_rank },
    { label: t("doubles"), elo: p.lt_doubles_elo, rank: p.lt_doubles_rank },
  ];
  const wide = (cls: string) => (compact ? "" : cls);
  return (
    <dl className={`grid grid-cols-2 gap-1.5 ${wide("md:gap-2")}`}>
      {cells.map((c) => (
        <div
          key={c.label}
          className={`min-w-0 rounded-[14px] bg-white/10 px-2 py-1.5 ${wide("md:px-3 md:py-2")}`}
        >
          <dt
            className={`truncate text-[9.5px] font-bold uppercase tracking-normal opacity-75 ${wide(
              "md:text-[10.5px] md:tracking-wide",
            )}`}
          >
            {c.label}
          </dt>
          <dd
            className={`font-display text-[20px] font-extrabold tabular-nums ${wide("md:text-[26px]")}`}
          >
            {c.elo ?? "—"}
          </dd>
          <dd
            className={`truncate text-[10.5px] font-semibold tabular-nums opacity-75 ${wide("md:text-[11px]")}`}
          >
            {c.rank ? t("rank", { n: c.rank }) : c.elo == null ? t("no_elo") : "\u00a0"}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function PersonLink({ p, atMatch }: { p: LtCardPerson; atMatch?: string }) {
  const elo = <RatingAtMatch elo={p.elo} title={atMatch} className="font-medium" />;
  if (!p.href)
    return (
      <span>
        {p.name}
        {elo}
      </span>
    );
  return (
    <>
      <Link
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        href={p.href as any}
        rel={p.href.startsWith("/players/lt/") ? "nofollow" : undefined}
        className="underline-offset-2 hover:text-[#3B5BDB] hover:underline"
      >
        {p.name}
      </Link>
      {elo}
    </>
  );
}

/** One row of the player's match list: result, opponents, score, league delta. */
export function LtCardMatchRow({
  m,
  t,
  dateFmt,
  mobile,
  ptDelta,
  ptBefore,
  clubLabel,
}: {
  m: LtCardMatch;
  t: T;
  dateFmt: Intl.DateTimeFormat;
  mobile: boolean;
  /** Our own change for a linked player (secondary «PT +16» pill). */
  ptDelta?: number | null;
  /** Their PlayTennis rating at match time. */
  ptBefore?: number | null;
  /** «Лига тенниса» chip when the row sits among PlayTennis matches. */
  clubLabel?: string;
}) {
  const won = m.winnerSide != null && m.winnerSide === m.side;
  const lost = m.winnerSide != null && !won;
  const sets = m.side === 1 ? m.sets : m.sets.map((s) => ({ p1: s.p2, p2: s.p1 }));
  return (
    <li
      className={`list-none rounded-[14px] border border-[rgba(20,60,30,0.08)] bg-white ${
        mobile ? "px-3 py-2.5" : "px-4 py-3"
      }`}
    >
      <div className="flex min-w-0 items-center gap-1.5 text-[11.5px] font-semibold text-ink-500">
        {clubLabel ? (
          <span className="shrink-0 rounded-full bg-[#1C2541] px-1.5 py-[2px] text-[10px] font-extrabold leading-none text-white">
            {clubLabel}
          </span>
        ) : null}
        {m.tournament ? (
          <Link
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            href={`/tournaments/lt/${m.tournament.externalId}` as any}
            rel="nofollow"
            className="inline-flex min-w-0 items-center gap-1 font-bold text-ink-700 hover:text-grass-800"
          >
            <Trophy className="h-3 w-3 shrink-0 text-ball-600" aria-hidden />
            <span className="truncate">{m.tournament.name}</span>
          </Link>
        ) : null}
        {m.discipline === "doubles" ? <Users className="h-3 w-3 shrink-0" aria-hidden /> : null}
        {m.playedAt ? (
          <span className="ml-auto shrink-0 tabular-nums text-ink-400">
            {dateFmt.format(new Date(m.playedAt))}
          </span>
        ) : null}
      </div>
      <div className="mt-1.5 flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {won || lost ? (
              <span
                className={`rounded-full px-1.5 py-px text-[10.5px] font-extrabold ${
                  won ? "bg-grass-100 text-grass-800" : "bg-ink-100 text-ink-600"
                }`}
              >
                {won ? t("won") : t("lost")}
              </span>
            ) : null}
            <EloDeltaBadge
              delta={m.ltDelta}
              before={m.ltBefore}
              aria={(delta) => t("lt_delta_aria", { delta })}
              hint={t("lt_delta_hint")}
              atMatch={(before, after) => t("lt_at_match", { before, after })}
            />
            <EloDeltaBadge
              delta={ptDelta}
              before={ptBefore}
              aria={(delta) => t("pt_delta_aria", { delta })}
              hint={t("pt_delta_hint")}
              atMatch={(before, after) => t("pt_at_match", { before, after })}
              variant="pill"
              label={t("pt_short")}
            />
            {m.walkover ? (
              <span className="text-[10.5px] font-bold text-ink-500">{t("walkover")}</span>
            ) : null}
            {m.retired ? (
              <span className="text-[10.5px] font-bold text-ink-500">{t("retired")}</span>
            ) : null}
          </div>
          <p className={`mt-1 min-w-0 text-ink-800 ${mobile ? "text-[13px]" : "text-[14px]"}`}>
            <span className="text-ink-400">{t("vs")} </span>
            {m.opponents.map((p, i) => (
              <span key={`${p.name}-${i}`} className="font-bold">
                {i > 0 ? " / " : null}
                <PersonLink p={p} atMatch={t("at_match")} />
              </span>
            ))}
          </p>
          {m.partner ? (
            <p className="text-[12px] text-ink-500">
              {t("with_partner", { name: m.partner.name })}
            </p>
          ) : null}
        </div>
        <div className="shrink-0">
          {sets.length > 0 ? (
            <MatchScoreTiles sets={sets} size={mobile ? "sm" : "md"} />
          ) : (
            <span className="text-[11px] font-semibold text-ink-400">
              {m.scoreText ?? (m.walkover ? t("walkover") : t("no_score"))}
            </span>
          )}
        </div>
      </div>
    </li>
  );
}

/** /players/lt/[externalId] and the /m twin. */
export async function LtPlayerCardView({
  card,
  locale,
  variant,
}: {
  card: LtPlayerCard;
  locale: string;
  variant: Variant;
}) {
  const t = await getTranslations("ltPlayer");
  const mobile = variant === "mobile";
  const radius = mobile ? "rounded-[20px]" : "rounded-xl2";
  const p = card.player;
  const dateFmt = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Europe/Minsk",
  });
  const checked = p.lt_elo_checked_at
    ? new Intl.DateTimeFormat(locale, {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Europe/Minsk",
      }).format(new Date(p.lt_elo_checked_at))
    : null;
  const played = card.matches.filter((m) => m.winnerSide != null || m.sets.length > 0);
  const stats = [
    { label: t("wins"), value: card.record.wins },
    { label: t("losses"), value: card.record.losses },
    { label: t("walkovers"), value: card.record.walkovers },
    { label: t("tournaments"), value: card.tournaments },
  ];

  return (
    <div className={mobile ? "space-y-4" : "space-y-6"}>
      <header
        className={`relative overflow-hidden text-white shadow-[0_10px_24px_rgba(11,19,43,0.22)] ${radius} ${
          mobile ? "p-4" : "p-6 md:p-8"
        }`}
        style={{ background: LT_GRADIENT }}
      >
        <MPhotoHero
          name={p.display_name}
          avatarUrl={p.lt_avatar_url}
          tone="lt"
          size={mobile ? "md" : "lg"}
        >
          <div className="min-w-0">
            <span className="inline-flex max-w-full items-center gap-1 truncate rounded-full bg-white/15 px-[9px] py-[4px] text-[10px] font-bold uppercase leading-none tracking-wide text-white/90">
              {t("badge")}
            </span>
            <h1
              className={`break-words font-display font-extrabold leading-[1.12] tracking-[-0.4px] ${
                mobile
                  ? "mt-2 line-clamp-3 text-[19px] min-[390px]:text-[20px]"
                  : "mt-2 text-[22px] md:mt-4 md:text-[34px]"
              }`}
            >
              {p.display_name}
            </h1>
          </div>
          <div className={`mt-auto ${mobile ? "" : "md:max-w-[460px]"}`}>
            <p className="mb-1.5 inline-flex items-center gap-1 text-[12px] font-bold text-white/85">
              {t("elo_title")}
              <HelpTooltip term="lt_elo" />
            </p>
            <LtEloNumbers card={card} t={t} compact={mobile} />
            {checked ? (
              <p className="mt-1.5 text-[11px] font-semibold tabular-nums text-white/65">
                {t("checked", { date: checked })}
              </p>
            ) : null}
          </div>
        </MPhotoHero>
        <a
          href={p.profile_url}
          target="_blank"
          rel="noopener noreferrer"
          className={`mt-4 inline-flex items-center gap-1.5 rounded-full bg-white font-bold text-[#0B132B] transition-opacity hover:opacity-90 ${
            mobile ? "px-3.5 py-2 text-[12px]" : "px-4 py-2 text-[13px]"
          }`}
        >
          {t("open_on_lt")}
          <ExternalLink className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden />
        </a>
      </header>

      <section
        className={`border border-[rgba(20,60,30,0.08)] bg-white ${radius} ${mobile ? "p-3.5" : "p-5 md:p-6"}`}
      >
        <h2
          className={`inline-flex items-center gap-1 font-display font-extrabold text-grass-900 ${
            mobile ? "text-[16px]" : "text-[20px]"
          }`}
        >
          {t("chart_title")}
          <HelpTooltip term="lt_elo" />
        </h2>
        <p className={`mb-3 mt-1 text-ink-500 ${mobile ? "text-[12px]" : "text-[13px]"}`}>
          {t("chart_subtitle")}
        </p>
        <LtEloChartBlock card={card} locale={locale} />
      </section>

      <section
        className={`border border-[rgba(20,60,30,0.08)] bg-white ${radius} ${mobile ? "p-3.5" : "p-5"}`}
      >
        <h2 className="mb-3 font-display text-[15px] font-extrabold text-grass-900">
          {t("stats_title")}
        </h2>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {stats.map((s) => (
            <div key={s.label} className="rounded-[12px] bg-ink-50 px-3 py-2">
              <dt className="text-[11px] font-bold text-ink-500">{s.label}</dt>
              <dd className="font-display text-[20px] font-extrabold tabular-nums text-ink-900">
                {s.value}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="space-y-2.5">
        <div>
          <h2
            className={`flex items-baseline gap-2 font-display font-extrabold text-grass-900 ${
              mobile ? "text-[16px]" : "text-[20px]"
            }`}
          >
            {t("matches_title")}
            <span className="font-mono text-xs font-bold tabular-nums text-ink-400">
              ·&nbsp;{played.length}
            </span>
          </h2>
          <p className="text-[12px] text-ink-500">{t("matches_note")}</p>
        </div>
        {played.length === 0 ? (
          <div
            className={`border border-dashed border-[rgba(20,60,30,0.15)] bg-white/60 p-6 text-center ${radius}`}
          >
            <p className="font-display text-[15px] font-extrabold text-ink-900">
              {t("matches_empty_title")}
            </p>
            <p className="mx-auto mt-1 max-w-[460px] text-[13px] text-ink-500">
              {t("matches_empty_body")}
            </p>
            <a
              href={p.profile_url}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 inline-flex h-10 items-center gap-1.5 rounded-[14px] bg-pt-primary px-5 font-display text-[13px] font-extrabold text-white"
            >
              {t("open_on_lt")}
              <ExternalLink className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden />
            </a>
          </div>
        ) : (
          <ul className={mobile ? "space-y-2" : "grid grid-cols-1 gap-2.5 lg:grid-cols-2"}>
            {played.map((m) => (
              <LtCardMatchRow key={m.id} m={m} t={t} dateFmt={dateFmt} mobile={mobile} />
            ))}
          </ul>
        )}
      </section>

      <footer
        className={`border border-[rgba(20,60,30,0.08)] bg-white/70 text-ink-600 ${radius} ${
          mobile ? "p-4 text-[12px]" : "p-5 text-[13px]"
        }`}
      >
        <p className="inline-flex items-center gap-1 leading-snug">
          {t("source_note")}
          <HelpTooltip term="liga_tennisa" />
        </p>
      </footer>
    </div>
  );
}
