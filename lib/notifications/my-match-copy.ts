/**
 * Copy of the «my match» notifications (my-matches.ts) for e-mail, Telegram
 * and the in-app feed. One composer → every channel says the same thing.
 */

import { roundOfSize } from "@/lib/external-tournaments/rounds";
import {
  MyMatchPayload,
  payloadLineup,
  signedDelta,
  type MyMatchLineup,
  type MyMatchTemplate,
} from "./my-matches";

type Locale = "ru" | "en";

const COPY = {
  ru: {
    sched_new: "Матч назначен",
    sched_time: "Назначено время матча",
    won: "Победа",
    lost: "Поражение",
    result: "Результат матча",
    elo: "Эло Лиги тенниса",
    vs: "Соперник: {opponent}",
    you: "Вы",
    lt_tag: "ЛТ",
    with_partner: "в паре с {partner}",
    time_tbd: "время уточняется",
    date_tbd: "дата и время уточняются",
    lt_elo: "Эло Лиги {delta}",
    pt_elo: "PlayTennis {delta}",
    open_tournament: "Открыть турнир",
    open_matches: "Мои матчи",
    lt: "Лига тенниса",
    rounds: {
      group: "Группа",
      qualification: "Квалификация",
      quarterfinal: "1/4 финала",
      semifinal: "Полуфинал",
      third_place: "Матч за 3-е место",
      final: "Финал",
      round_of: "1/{n} финала",
    },
  },
  en: {
    sched_new: "Match scheduled",
    sched_time: "Match time set",
    won: "Win",
    lost: "Loss",
    result: "Match result",
    elo: "Liga Tennisa Elo",
    vs: "Opponent: {opponent}",
    you: "You",
    lt_tag: "LT",
    with_partner: "partnering {partner}",
    time_tbd: "time TBD",
    date_tbd: "date and time TBD",
    lt_elo: "League Elo {delta}",
    pt_elo: "PlayTennis {delta}",
    open_tournament: "Open tournament",
    open_matches: "My matches",
    lt: "Liga Tennisa",
    rounds: {
      group: "Group",
      qualification: "Qualification",
      quarterfinal: "Quarter-final",
      semifinal: "Semi-final",
      third_place: "Third place",
      final: "Final",
      round_of: "Round of {size}",
    },
  },
} as const;

function fill(s: string, vars: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/gu, (_, k: string) => String(vars[k] ?? ""));
}

export function roundName(code: string | null, locale: Locale): string | null {
  if (!code) return null;
  const r = COPY[locale].rounds;
  if (code in r && code !== "round_of") return r[code as keyof typeof r];
  const size = roundOfSize(code);
  return size ? fill(r.round_of, { n: size / 2, size }) : null;
}

function when(iso: string | null | undefined, locale: Locale): string | null {
  if (!iso) return null;
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Minsk",
  }).format(new Date(iso));
}

export type MyMatchMessage = {
  emoji: string;
  subject: string;
  /** Opponent (and partner) line. */
  intro: string;
  /** Tournament · stage · date, or the Elo line. */
  extra: string | null;
  /** Compact one-liner for the in-app feed. */
  detail: string;
  path: string | null;
  cta: string;
};

function eloLine(p: MyMatchPayload, locale: Locale): string | null {
  const c = COPY[locale];
  const parts: string[] = [];
  if (p.lt_delta != null) parts.push(fill(c.lt_elo, { delta: signedDelta(p.lt_delta) }));
  if (p.pt_delta != null) parts.push(fill(c.pt_elo, { delta: signedDelta(p.pt_delta) }));
  return parts.length > 0 ? parts.join(" · ") : null;
}

function rated(name: string, elo: number | null, tag: string | null): string {
  if (elo == null) return name;
  return `${name} (${tag ? `${tag} ${elo}` : elo})`;
}

/**
 * «Вы (1513) / Партнёр (1500) — Иванов (1490) / Петров (1482)»; league
 * ratings carry a tag: «Вы (ЛТ 1710) — Иванов (ЛТ 1690)».
 */
export function lineupLine(l: MyMatchLineup, locale: Locale, source: "lt" | "pt" = "pt"): string {
  const tag = source === "lt" ? COPY[locale].lt_tag : null;
  const mine = [
    rated(COPY[locale].you, l.me, tag),
    l.partner ? rated(l.partner.name, l.partner.elo, tag) : null,
  ]
    .filter(Boolean)
    .join(" / ");
  const theirs = l.opponents.map((o) => rated(o.name, o.elo, tag)).join(" / ") || "—";
  return `${mine} — ${theirs}`;
}

/** Null when the payload doesn't parse (legacy / foreign rows). */
export function myMatchMessage(
  code: MyMatchTemplate,
  locale: Locale,
  raw: unknown,
): MyMatchMessage | null {
  const parsed = MyMatchPayload.safeParse(raw);
  if (!parsed.success) return null;
  const p = parsed.data;
  const c = COPY[locale];
  const vs = [
    fill(c.vs, { opponent: p.opponent_name }),
    p.partner_name ? fill(c.with_partner, { partner: p.partner_name }) : null,
  ]
    .filter(Boolean)
    .join(", ");
  const place = [
    p.tournament_name ?? (p.source === "lt" ? c.lt : null),
    roundName(p.round, locale),
  ].filter((v): v is string => !!v);
  const path = p.tournament_ref
    ? p.source === "lt"
      ? `/tournaments/lt/${p.tournament_ref}`
      : `/tournaments/${p.tournament_ref}`
    : p.source === "pt"
      ? "/me/matches"
      : null;
  const cta = p.tournament_ref ? c.open_tournament : c.open_matches;

  if (code === "my_match_scheduled") {
    const at = when(p.starts_at, locale) ?? (p.source === "lt" ? c.date_tbd : c.time_tbd);
    const extra = [...place, at].join(" · ");
    return {
      emoji: p.kind === "time" ? "🕒" : "🎾",
      subject: p.kind === "time" ? c.sched_time : c.sched_new,
      intro: vs,
      extra,
      detail: `${p.opponent_name} · ${at}`,
      path,
      cta,
    };
  }

  const elo = eloLine(p, locale);
  const rated = payloadLineup(p);
  const lineup = rated ? lineupLine(rated, locale, p.source) : null;
  const who = lineup ?? vs;
  const whoShort = lineup ?? p.opponent_name;
  if (code === "my_match_result") {
    const verdict = p.won == null ? c.result : p.won ? c.won : c.lost;
    const subject = [verdict, p.score].filter(Boolean).join(" ");
    return {
      emoji: p.won ? "🏆" : "🎾",
      subject,
      intro: [who, ...place].join(" · "),
      extra: elo,
      detail: [whoShort, elo, place[0]].filter(Boolean).join(" · "),
      path,
      cta,
    };
  }

  const head = p.lt_delta != null ? `${c.elo}: ${signedDelta(p.lt_delta)}` : c.elo;
  return {
    emoji: p.lt_delta != null && p.lt_delta < 0 ? "📉" : "📈",
    subject: head,
    intro: [who, ...place].join(" · "),
    extra: elo,
    detail: [whoShort, elo].filter(Boolean).join(" · "),
    path,
    cta,
  };
}
