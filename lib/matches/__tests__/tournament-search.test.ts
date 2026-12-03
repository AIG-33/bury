import { describe, expect, it } from "vitest";
import {
  MatchSuggestResponse,
  formatTournamentDates,
  parseTournamentKey,
  parseTournamentRows,
  rankTournaments,
  tournamentFeedFilters,
  type TournamentSuggestion,
} from "../tournament-search";
import { DEFAULT_FEED_FILTERS, feedQueryString, hasActiveFilters, parseFeedFilters } from "../feed";

const UUID = "310478a3-1950-4f7b-b03e-3bef565edd2a";

function tr(
  key: string,
  name: string,
  startsOn: string | null,
  matches: number,
): TournamentSuggestion {
  return {
    key,
    name,
    source: key.startsWith("pt:") ? "playtennis" : "liga_tennisa",
    startsOn,
    endsOn: startsOn,
    matches,
  };
}

describe("parseTournamentKey / tournamentFeedFilters", () => {
  it("accepts pt:<uuid> and lt:<digits> only", () => {
    expect(parseTournamentKey(`pt:${UUID.toUpperCase()}`)).toEqual({ kind: "pt", id: UUID });
    expect(parseTournamentKey(" lt:2175 ")).toEqual({ kind: "lt", id: "2175" });
    for (const bad of [null, "", "2175", "lt:", "lt:1,source.eq.x", "pt:nope", "xx:1"]) {
      expect(parseTournamentKey(bad)).toBeNull();
    }
  });

  it("narrows the feed by our id or by the League id + source", () => {
    expect(tournamentFeedFilters({ kind: "pt", id: UUID })).toEqual([["tournament_id", UUID]]);
    expect(tournamentFeedFilters({ kind: "lt", id: "2175" })).toEqual([
      ["source", "liga_tennisa"],
      ["tournament_external_id", "2175"],
    ]);
  });

  it("is part of the feed filters and URL, next to the player", () => {
    const f = parseFeedFilters({ tournament: "lt:2175", player: "lt:2078" });
    expect(f.tournament).toBe("lt:2175");
    expect(hasActiveFilters({ ...DEFAULT_FEED_FILTERS, tournament: "lt:2175" })).toBe(true);
    expect(feedQueryString(f)).toBe("?player=lt%3A2078&tournament=lt%3A2175");
    expect(parseFeedFilters({ tournament: "lt:../x" }).tournament).toBeNull();
  });
});

describe("parseTournamentRows", () => {
  it("maps rows and drops broken or inconsistent ones", () => {
    const rows = parseTournamentRows([
      {
        tournament_key: `pt:${UUID}`,
        source: "playtennis",
        name: " LabU ZUMENTS OPEN 2026 (Men) ",
        starts_on: "2026-06-01",
        ends_on: null,
        matches_count: 31,
      },
      {
        tournament_key: "lt:2175",
        source: "liga_tennisa",
        name: "Одиночки Laver Cup D1",
        starts_on: "2026-11-28",
        ends_on: "2026-12-07",
        matches_count: 50,
      },
      {
        tournament_key: "lt:1",
        source: "playtennis",
        name: "X",
        starts_on: null,
        ends_on: null,
        matches_count: 1,
      },
      {
        tournament_key: "lt:2",
        source: "liga_tennisa",
        name: null,
        starts_on: null,
        ends_on: null,
        matches_count: 1,
      },
      {
        tournament_key: "lt:3",
        source: "liga_tennisa",
        name: "Y",
        starts_on: "2026-1-1",
        ends_on: null,
        matches_count: 1,
      },
    ]);
    expect(rows).toEqual([
      {
        key: `pt:${UUID}`,
        name: "LabU ZUMENTS OPEN 2026 (Men)",
        source: "playtennis",
        startsOn: "2026-06-01",
        endsOn: "2026-06-01",
        matches: 31,
      },
      {
        key: "lt:2175",
        name: "Одиночки Laver Cup D1",
        source: "liga_tennisa",
        startsOn: "2026-11-28",
        endsOn: "2026-12-07",
        matches: 50,
      },
    ]);
    expect(
      MatchSuggestResponse.safeParse({ ok: true, players: [], tournaments: rows }).success,
    ).toBe(true);
  });
});

describe("rankTournaments", () => {
  it("puts word-prefix matches first, then newest, drops non-matches and caps", () => {
    const ranked = rankTournaments(
      [
        tr("lt:1", "Кубок Минска", "2026-05-01", 10),
        tr("lt:2", "Открытый кубок", "2026-11-01", 3),
        tr("lt:3", "Суперкубок", "2026-12-01", 40), // substring only
        tr("lt:2", "Открытый кубок", "2026-11-01", 3), // duplicate
        tr("lt:4", "Летний турнир", "2026-12-02", 9), // no match
        tr("lt:5", "Кубок Гомеля", "2025-05-01", 99),
      ],
      "кубок",
      3,
    );
    expect(ranked.map((t) => t.key)).toEqual(["lt:2", "lt:1", "lt:5"]);
  });

  it("requires every query word, in any order", () => {
    const list = [
      tr("lt:1", "Пары #1 Laver Cup D1", "2026-11-29", 25),
      tr("lt:2", "Laver Cup D2", null, 5),
    ];
    expect(rankTournaments(list, "cup пары").map((t) => t.key)).toEqual(["lt:1"]);
  });
});

describe("formatTournamentDates", () => {
  const fmt = (...args: Parameters<typeof formatTournamentDates>) =>
    formatTournamentDates(...args).replace(/\s/gu, " ");

  it("formats a range, a single day and nothing", () => {
    expect(fmt("2026-11-28", "2026-12-07", "en")).toBe("Nov 28 – Dec 7, 2026");
    expect(fmt("2026-11-28", "2026-11-28", "en")).toBe("Nov 28, 2026");
    expect(fmt(null, "2026-11-28", "en")).toBe("Nov 28, 2026");
    expect(fmt(null, null, "ru")).toBe("");
    expect(fmt("2026-11-28", "2026-12-07", "ru")).toMatch(/28.*7.*2026/u);
  });
});
