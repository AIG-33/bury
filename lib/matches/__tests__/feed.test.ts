import { describe, expect, it } from "vitest";
import {
  DEFAULT_FEED_FILTERS,
  addDaysIso,
  feedPlayerHref,
  feedQueryString,
  groupFeedByDay,
  hasActiveFilters,
  parseFeedFilters,
  parseFeedRows,
  parseIsoDate,
  playerInitials,
  resolveDateRange,
} from "../feed";

// 2026-12-01 11:16 in Minsk (UTC+3).
const NOW = new Date("2026-12-01T08:16:00Z");

const BASE_ROW = {
  id: "11111111-1111-4111-8111-111111111111",
  source: "playtennis",
  status: "played",
  event_at: "2026-12-01T07:00:00+00:00",
  is_doubles: false,
  sets: [
    { p1: 6, p2: 4, tb_p1: null, tb_p2: null },
    { p1: 7, p2: 6, tb_p1: 7, tb_p2: 5 },
  ],
  score_note: null,
  winner_side: 1,
  walkover: false,
  retired: false,
  dsq: false,
  s1_p1_id: "22222222-2222-4222-8222-222222222222",
  s1_p1_name: "Иван Петров",
  s1_p1_avatar: "https://cdn.example.com/a.png",
  s1_p1_url: null,
  s1_p2_id: null,
  s1_p2_name: null,
  s1_p2_avatar: null,
  s1_p2_url: null,
  s2_p1_id: "33333333-3333-4333-8333-333333333333",
  s2_p1_name: "Пётр Иванов",
  s2_p1_avatar: null,
  s2_p1_url: null,
  s2_p2_id: null,
  s2_p2_name: null,
  s2_p2_avatar: null,
  s2_p2_url: null,
  tournament_id: "44444444-4444-4444-8444-444444444444",
  tournament_external_id: null,
  tournament_name: "Кубок осени",
  round_code: "final",
  city: "Минск",
};

describe("parseIsoDate / addDaysIso", () => {
  it("accepts real dates only", () => {
    expect(parseIsoDate("2026-02-28")).toBe("2026-02-28");
    expect(parseIsoDate("2026-02-30")).toBeNull();
    expect(parseIsoDate("01.12.2026")).toBeNull();
    expect(parseIsoDate(undefined)).toBeNull();
  });

  it("crosses month and year boundaries", () => {
    expect(addDaysIso("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysIso("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("parseFeedFilters", () => {
  it("returns defaults for empty params", () => {
    expect(parseFeedFilters({})).toEqual(DEFAULT_FEED_FILTERS);
  });

  it("whitelists enums and trims the query", () => {
    const f = parseFeedFilters({
      period: "week",
      source: "liga_tennisa",
      status: "upcoming",
      q: "  Иван   Петров ",
      city: " Минск ",
    });
    expect(f).toMatchObject({
      period: "week",
      source: "liga_tennisa",
      status: "upcoming",
      q: "Иван Петров",
      city: "Минск",
    });
    expect(parseFeedFilters({ period: "decade", source: "atp", status: "soon" })).toMatchObject({
      period: "all",
      source: "all",
      status: "all",
    });
    expect(parseFeedFilters({ status: "live" }).status).toBe("live");
  });

  it("infers a custom period from bounds and swaps reversed ranges", () => {
    const f = parseFeedFilters({ from: "2026-11-30", to: "2026-11-01" });
    expect(f).toMatchObject({ period: "custom", from: "2026-11-01", to: "2026-11-30" });
  });

  it("drops bounds for presets and falls back when custom has no bounds", () => {
    expect(parseFeedFilters({ period: "month", from: "2026-01-01" })).toMatchObject({
      period: "month",
      from: null,
      to: null,
    });
    expect(parseFeedFilters({ period: "custom", from: "garbage" }).period).toBe("all");
  });

  it("maps old rolling presets onto calendar ones", () => {
    expect(parseFeedFilters({ period: "7d" }).period).toBe("week");
    expect(parseFeedFilters({ period: "30d" }).period).toBe("month");
    expect(parseFeedFilters({ period: "year" }).period).toBe("all");
  });

  it("caps the query length", () => {
    expect(parseFeedFilters({ q: "x".repeat(500) }).q).toHaveLength(80);
  });

  it("takes the first value of repeated params", () => {
    expect(parseFeedFilters({ source: ["playtennis", "liga_tennisa"] }).source).toBe("playtennis");
  });
});

describe("feedQueryString / hasActiveFilters", () => {
  it("omits defaults", () => {
    expect(feedQueryString(DEFAULT_FEED_FILTERS)).toBe("");
    expect(hasActiveFilters(DEFAULT_FEED_FILTERS)).toBe(false);
  });

  it("round-trips through parseFeedFilters", () => {
    const f = parseFeedFilters({
      period: "custom",
      from: "2026-11-01",
      to: "2026-11-30",
      q: "Иван",
      source: "playtennis",
    });
    const qs = feedQueryString(f);
    const back = parseFeedFilters(Object.fromEntries(new URLSearchParams(qs.slice(1))));
    expect(back).toEqual(f);
    expect(hasActiveFilters(f)).toBe(true);
  });

  it("applies overrides", () => {
    const f = parseFeedFilters({ q: "Анна" });
    expect(feedQueryString(f, { status: "played" })).toBe(
      "?q=%D0%90%D0%BD%D0%BD%D0%B0&status=played",
    );
    expect(feedQueryString(f, { q: null })).toBe("");
  });
});

describe("resolveDateRange", () => {
  it("is unbounded for «all»", () => {
    expect(resolveDateRange(DEFAULT_FEED_FILTERS, NOW)).toEqual({ gte: null, lt: null });
  });

  it("uses Minsk calendar days", () => {
    expect(resolveDateRange({ period: "today", from: null, to: null }, NOW)).toEqual({
      gte: "2026-11-30T21:00:00.000Z",
      lt: "2026-12-01T21:00:00.000Z",
    });
    // Tue 1 Dec 2026 → the Mon 30 Nov … Sun 6 Dec week, the whole of December.
    expect(resolveDateRange({ period: "week", from: null, to: null }, NOW)).toEqual({
      gte: "2026-11-29T21:00:00.000Z",
      lt: "2026-12-06T21:00:00.000Z",
    });
    expect(resolveDateRange({ period: "month", from: null, to: null }, NOW)).toEqual({
      gte: "2026-11-30T21:00:00.000Z",
      lt: "2026-12-31T21:00:00.000Z",
    });
    const sunday = new Date("2026-12-06T10:00:00Z");
    expect(resolveDateRange({ period: "week", from: null, to: null }, sunday).gte).toBe(
      "2026-11-29T21:00:00.000Z",
    );
  });

  it("treats Minsk midnight correctly right after UTC midnight", () => {
    const lateEvening = new Date("2026-12-01T22:30:00Z"); // 02.12 01:30 Minsk
    expect(resolveDateRange({ period: "today", from: null, to: null }, lateEvening).gte).toBe(
      "2026-12-01T21:00:00.000Z",
    );
  });

  it("makes the custom «to» day inclusive and allows open ends", () => {
    expect(
      resolveDateRange({ period: "custom", from: "2026-11-01", to: "2026-11-30" }, NOW),
    ).toEqual({ gte: "2026-10-31T21:00:00.000Z", lt: "2026-11-30T21:00:00.000Z" });
    expect(
      resolveDateRange({ period: "custom", from: null, to: "2026-11-30" }, NOW).gte,
    ).toBeNull();
  });
});

describe("parseFeedRows", () => {
  it("keeps the time-TBD flag for upcoming matches only", () => {
    const [tbd, played, legacy] = parseFeedRows([
      { ...BASE_ROW, status: "upcoming", sets: [], winner_side: null, time_tbd: true },
      { ...BASE_ROW, time_tbd: true },
      BASE_ROW,
    ]);
    expect(tbd.timeTbd).toBe(true);
    expect(played.timeTbd).toBe(false);
    expect(legacy.timeTbd).toBe(false);
  });

  it("normalises a PlayTennis tournament match", () => {
    const [m] = parseFeedRows([BASE_ROW]);
    expect(m.source).toBe("playtennis");
    expect(m.tournament).toEqual({
      name: "Кубок осени",
      href: "/tournaments/44444444-4444-4444-8444-444444444444",
    });
    expect(m.sets).toEqual([
      { p1: 6, p2: 4, tb_p1: null, tb_p2: null },
      { p1: 7, p2: 6, tb_p1: 7, tb_p2: 5 },
    ]);
    expect(m.sides[0]).toHaveLength(1);
    expect(m.sides[0][0]).toMatchObject({ name: "Иван Петров", ourId: BASE_ROW.s1_p1_id });
    expect(m.winnerSide).toBe(1);
  });

  it("normalises a Liga Tennisa doubles walkover with external links", () => {
    const [m] = parseFeedRows([
      {
        ...BASE_ROW,
        source: "liga_tennisa",
        is_doubles: true,
        sets: [],
        walkover: true,
        winner_side: 2,
        s1_p1_id: null,
        s1_p1_avatar: null,
        s1_p1_url: "https://www.ligatennisa.com/players/1",
        s1_p2_name: "Анна Смирнова",
        s1_p2_url: "https://www.ligatennisa.com/players/2",
        s2_p1_url: "javascript:alert(1)",
        tournament_id: null,
        tournament_external_id: "4321",
        round_code: "semifinal",
      },
    ]);
    expect(m.isDoubles).toBe(true);
    expect(m.walkover).toBe(true);
    expect(m.sides[0].map((p) => p.name)).toEqual(["Иван Петров", "Анна Смирнова"]);
    expect(m.tournament?.href).toBe("/tournaments/lt/4321");
    expect(feedPlayerHref(m.sides[0][0])).toEqual({
      href: "https://www.ligatennisa.com/players/1",
      external: true,
    });
    // Linked to our account → our profile, unsafe upstream URLs are dropped.
    expect(feedPlayerHref(m.sides[1][0])).toEqual({
      href: `/players/${BASE_ROW.s2_p1_id}`,
      external: false,
    });
    expect(m.sides[1][0].externalUrl).toBeNull();
  });

  it("friendly match has no tournament; malformed rows are dropped", () => {
    const rows = parseFeedRows([
      { ...BASE_ROW, tournament_id: null, tournament_name: null, round_code: null },
      { ...BASE_ROW, id: "not-a-uuid" },
      { ...BASE_ROW, source: "atp" },
      null,
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].tournament).toBeNull();
  });

  it("tolerates broken sets json", () => {
    const [m] = parseFeedRows([{ ...BASE_ROW, sets: "6-4" }]);
    expect(m.sets).toEqual([]);
  });
});

describe("playerInitials", () => {
  it("builds up to two letters", () => {
    expect(playerInitials("Иван Петров")).toBe("ИП");
    expect(playerInitials("anna maria smith")).toBe("AS");
    expect(playerInitials("Cher")).toBe("C");
    expect(playerInitials(null)).toBe("?");
  });
});

describe("groupFeedByDay", () => {
  it("buckets by Minsk day with relative kinds, keeping order", () => {
    const groups = groupFeedByDay(
      [
        { id: "a", eventAt: "2026-12-02T10:00:00Z" },
        { id: "b", eventAt: "2026-12-01T20:30:00Z" }, // 23:30 Minsk → today
        { id: "c", eventAt: "2026-11-30T22:00:00Z" }, // 01:00 on 01.12 → today
        { id: "d", eventAt: "2026-11-30T10:00:00Z" },
        { id: "e", eventAt: "2026-11-20T10:00:00Z" },
        { id: "f", eventAt: null },
      ],
      NOW,
    );
    expect(groups.map((g) => [g.day, g.kind, g.items.map((i) => i.id).join("")])).toEqual([
      ["2026-12-02", "tomorrow", "a"],
      ["2026-12-01", "today", "bc"],
      ["2026-11-30", "yesterday", "d"],
      ["2026-11-20", "date", "e"],
      [null, "unknown", "f"],
    ]);
  });
});
