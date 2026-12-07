import { getTranslations } from "next-intl/server";
import { ArrowRight, TrendingDown, TrendingUp, Trophy, Users } from "lucide-react";
import { Link } from "@/i18n/routing";
import { HelpTooltip } from "@/components/help/help-tooltip";
import { MatchScoreTiles } from "@/components/domain/match-score";
import { MEmptyState, MSegment } from "@/components/mobile/m-ui";
import { RatingAtMatch } from "@/components/match/elo-delta-badge";
import type { HistoryMatch, HistoryPerson } from "@/lib/rating/history-matches";
import type { EloMove } from "@/lib/rating/last-move";

// «История рейтинга» for one ladder (/m/rating/pt and /m/rating/lt): current
// value with the last-match change, the chart, and every played match with the
// change of THIS ladder. Both screens share the layout so the two ratings read
// the same way.

export type RatingLadder = "pt" | "lt";

const ACCENT: Record<RatingLadder, { bg: string; bar: string }> = {
  pt: { bg: "linear-gradient(135deg,#12331F,#1C6B40 70%,#2A9556)", bar: "#C3E84F" },
  lt: { bg: "linear-gradient(150deg,#0B132B 0%,#1C2541 55%,#3A506B 100%)", bar: "#7FA7FF" },
};

function signed(n: number): string {
  if (n > 0) return `+${n}`;
  if (n < 0) return `\u2212${Math.abs(n)}`;
  return "±0";
}

function personHref(p: HistoryPerson): string | null {
  if (!p.href) return null;
  return p.href.startsWith("/players/lt/") ? `/m${p.href}` : p.href;
}

function DeltaPill({ delta, aria }: { delta: number; aria: string }) {
  const tone =
    delta > 0
      ? "bg-grass-100 text-grass-800"
      : delta < 0
        ? "bg-clay-50 text-clay-700"
        : "bg-ink-100 text-ink-600";
  return (
    <span
      aria-label={aria}
      className={`inline-flex shrink-0 items-center rounded-full px-2 py-[3px] font-mono text-[12px] font-bold tabular-nums leading-none ${tone}`}
    >
      {signed(delta)}
    </span>
  );
}

function MatchRow({
  m,
  t,
  dateFmt,
  showSource,
  atMatch,
  unknownDelta,
}: {
  m: HistoryMatch;
  t: Awaited<ReturnType<typeof getTranslations<"mobile">>>;
  dateFmt: Intl.DateTimeFormat;
  showSource: boolean;
  /** Hint of the numbers: rating at match time. */
  atMatch: string;
  /** Hint of «—»: this ladder's change of the match is not known. */
  unknownDelta: string;
}) {
  return (
    <li className="list-none rounded-[15px] border border-[rgba(20,60,30,0.07)] bg-white px-3 py-2.5 shadow-[0_1px_2px_rgba(20,60,30,0.04)]">
      <div className="flex min-w-0 items-center gap-1.5 text-[11.5px] font-semibold text-ink-500">
        {showSource ? (
          <span
            className={`shrink-0 rounded-full px-1.5 py-[2px] text-[10px] font-extrabold leading-none ${
              m.source === "lt" ? "bg-[#1C2541] text-white" : "bg-grass-50 text-grass-800"
            }`}
          >
            {m.source === "lt" ? t("ratingHistory.source_lt") : t("ratingHistory.source_pt")}
          </span>
        ) : null}
        {m.tournament ? (
          <Link
            href={m.tournament.href as never}
            className="inline-flex min-w-0 items-center gap-1 font-bold text-ink-700"
          >
            <Trophy className="h-3 w-3 shrink-0 text-ball-600" aria-hidden />
            <span className="truncate">{m.tournament.name}</span>
          </Link>
        ) : null}
        {m.partner ? <Users className="h-3 w-3 shrink-0" aria-hidden /> : null}
        {m.playedAt ? (
          <span className="ml-auto shrink-0 tabular-nums text-ink-400">
            {dateFmt.format(new Date(m.playedAt))}
          </span>
        ) : null}
      </div>
      <div className="mt-1.5 flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {m.won != null ? (
              <span
                className={`rounded-full px-1.5 py-px text-[10.5px] font-extrabold ${
                  m.won ? "bg-grass-100 text-grass-800" : "bg-ink-100 text-ink-600"
                }`}
              >
                {m.won ? t("ratingHistory.won") : t("ratingHistory.lost")}
              </span>
            ) : null}
            {m.before != null ? (
              <span
                title={atMatch}
                className="font-mono text-[11.5px] font-semibold tabular-nums text-ink-400"
              >
                {m.before}
              </span>
            ) : null}
            {m.delta != null ? (
              <DeltaPill
                delta={m.delta}
                aria={t("ratingHistory.delta_aria", { delta: signed(m.delta) })}
              />
            ) : m.won != null && m.note !== "walkover" ? (
              <span
                title={unknownDelta}
                aria-label={unknownDelta}
                className="font-mono text-[12px] font-bold leading-none text-ink-300"
              >
                —
              </span>
            ) : null}
            {m.note ? (
              <span className="text-[10.5px] font-bold text-ink-500">
                {t(`ratingHistory.${m.note}`)}
              </span>
            ) : null}
          </div>
          <p className="mt-1 min-w-0 text-[13px] text-ink-800">
            <span className="text-ink-400">{t("ratingHistory.vs")} </span>
            {m.opponents.map((p, i) => {
              const href = personHref(p);
              return (
                <span key={`${p.name}-${i}`} className="font-bold">
                  {i > 0 ? " / " : null}
                  {href ? (
                    <Link
                      href={href as never}
                      rel={href.includes("/players/lt/") ? "nofollow" : undefined}
                    >
                      {p.name}
                    </Link>
                  ) : (
                    p.name
                  )}
                  <RatingAtMatch elo={p.elo} title={atMatch} className="font-medium" />
                </span>
              );
            })}
          </p>
          {m.partner ? (
            <p className="text-[12px] text-ink-500">
              {t("ratingHistory.with_partner", { name: m.partner })}
            </p>
          ) : null}
        </div>
        {m.sets.length > 0 ? (
          <div className="shrink-0">
            <MatchScoreTiles sets={m.sets} size="sm" />
          </div>
        ) : null}
      </div>
    </li>
  );
}

export async function MyRatingHistory({
  ladder,
  locale,
  discipline,
  elo,
  move,
  chart,
  matches,
}: {
  ladder: RatingLadder;
  locale: string;
  discipline: "singles" | "doubles";
  elo: number | null;
  move: EloMove | null;
  chart: React.ReactNode;
  matches: HistoryMatch[];
}) {
  const t = await getTranslations("mobile");
  const tp = await getTranslations("rating.point");
  const base = `/m/rating/${ladder}`;
  const dateFmt = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Europe/Minsk",
  });
  const MoveIcon = move?.trend === "down" ? TrendingDown : TrendingUp;
  const other: RatingLadder = ladder === "pt" ? "lt" : "pt";

  return (
    <div className="space-y-4">
      <MSegment
        items={[
          { label: t("ratingHistory.singles"), href: base, active: discipline === "singles" },
          {
            label: t("ratingHistory.doubles"),
            href: `${base}?d=doubles`,
            active: discipline === "doubles",
          },
        ]}
      />

      <header
        className="relative overflow-hidden rounded-[20px] p-4 text-white shadow-[0_10px_24px_rgba(11,19,43,0.18)]"
        style={{ background: ACCENT[ladder].bg }}
      >
        <p className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-[0.6px] text-white/70">
          {t("ratingHistory.current")}
          <HelpTooltip term={ladder === "lt" ? "lt_elo" : "lt_matches_in_rating"} />
        </p>
        <div className="mt-1 flex items-end gap-3">
          <span className="font-mono text-[40px] font-bold tabular-nums leading-none">
            {elo ?? "—"}
          </span>
          {move ? (
            <span
              className={`mb-1 inline-flex items-center gap-1 rounded-full px-2 py-1 font-mono text-[13px] font-bold tabular-nums leading-none ${
                move.trend === "up"
                  ? "bg-ball-500/20 text-ball-500"
                  : move.trend === "down"
                    ? "bg-[#FF6B5A]/30 text-[#FFD0C8]"
                    : "bg-white/15 text-white/80"
              }`}
            >
              {move.trend === "flat" ? null : <MoveIcon className="h-3.5 w-3.5" aria-hidden />}
              {signed(move.delta)}
            </span>
          ) : null}
        </div>
        <p className="mt-1.5 text-[12px] font-semibold text-white/65">
          {move ? t("ratingHistory.last_match") : t("ratingHistory.no_move")}
        </p>
        <Link
          href={`/m/rating/${other}` as never}
          className="mt-3 inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] bg-white/[0.12] px-3 text-[12.5px] font-extrabold transition-colors active:bg-white/[0.2]"
        >
          {other === "lt" ? t("ratingHistory.to_lt") : t("ratingHistory.to_pt")}
          <ArrowRight className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden />
        </Link>
      </header>

      <section className="rounded-[20px] border border-[rgba(20,60,30,0.08)] bg-white p-3.5">
        <h2 className="mb-3 font-display text-[16px] font-extrabold text-grass-900">
          {t("ratingHistory.chart_title")}
        </h2>
        {chart}
      </section>

      <section className="space-y-2.5">
        <div>
          <h2 className="flex items-baseline gap-2 font-display text-[16px] font-extrabold text-grass-900">
            {t("ratingHistory.matches_title")}
            <span className="font-mono text-xs font-bold tabular-nums text-ink-400">
              ·&nbsp;{matches.length}
            </span>
          </h2>
          <p className="text-[12px] text-ink-500">
            {ladder === "pt"
              ? t("ratingHistory.pt_matches_note")
              : t("ratingHistory.lt_matches_note")}
          </p>
        </div>
        {matches.length === 0 ? (
          <MEmptyState
            title={t("ratingHistory.empty_title")}
            body={
              ladder === "pt" ? t("ratingHistory.pt_empty_body") : t("ratingHistory.lt_empty_body")
            }
            cta={
              ladder === "pt" ? t("ratingHistory.pt_empty_cta") : t("ratingHistory.lt_empty_cta")
            }
            href={ladder === "pt" ? "/m/record" : "/m/tournaments"}
          />
        ) : (
          <ul className="space-y-2">
            {matches.map((m) => (
              <MatchRow
                key={`${m.source}-${m.id}`}
                m={m}
                t={t}
                dateFmt={dateFmt}
                showSource={ladder === "pt"}
                atMatch={tp("at_match")}
                unknownDelta={
                  ladder === "lt"
                    ? t("ratingHistory.delta_unknown_lt")
                    : t("ratingHistory.delta_unknown_pt")
                }
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
