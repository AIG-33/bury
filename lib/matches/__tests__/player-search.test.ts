import { describe, expect, it } from "vitest";
import {
  PlayerSearchQuery,
  PlayerSuggestionsResponse,
  highlightParts,
  matchRank,
  parsePlayerKey,
  parseSuggestionRows,
  playerFeedOrFilter,
  rankSuggestions,
  type PlayerSuggestion,
} from "../player-search";
import { feedQueryString, hasActiveFilters, parseFeedFilters } from "../feed";

const UUID = "cbc64828-ec5e-4c74-ac88-aa3538ed5b33";

function s(key: string, name: string, matches: number, isOurs = false): PlayerSuggestion {
  return { key, name, avatarUrl: null, isOurs, matches, ptMatches: 0, ltMatches: matches };
}

describe("parsePlayerKey / playerFeedOrFilter", () => {
  it("accepts pt:<uuid> and lt:<digits>", () => {
    expect(parsePlayerKey(`pt:${UUID.toUpperCase()}`)).toEqual({ kind: "pt", id: UUID });
    expect(parsePlayerKey("lt:2078")).toEqual({ kind: "lt", id: "2078" });
  });

  it("rejects anything else (no filter injection)", () => {
    for (const bad of [
      null,
      "",
      "2078",
      "lt:",
      "lt:20a",
      "lt:1,s1_p1_id.neq.x",
      "pt:not-a-uuid",
      "xx:2078",
      `pt:${UUID})`,
    ]) {
      expect(parsePlayerKey(bad)).toBeNull();
    }
  });

  it("builds the four-slot OR filter for the right columns", () => {
    expect(playerFeedOrFilter({ kind: "lt", id: "2078" })).toBe(
      "s1_p1_lt.eq.2078,s1_p2_lt.eq.2078,s2_p1_lt.eq.2078,s2_p2_lt.eq.2078",
    );
    expect(playerFeedOrFilter({ kind: "pt", id: UUID })).toBe(
      `s1_p1_id.eq.${UUID},s1_p2_id.eq.${UUID},s2_p1_id.eq.${UUID},s2_p2_id.eq.${UUID}`,
    );
  });

  it("is part of the feed filters and URL", () => {
    const f = parseFeedFilters({ player: "lt:2078", q: "макс" });
    expect(f.player).toBe("lt:2078");
    expect(hasActiveFilters(f)).toBe(true);
    expect(feedQueryString(f)).toBe("?q=%D0%BC%D0%B0%D0%BA%D1%81&player=lt%3A2078");
    expect(parseFeedFilters({ player: "lt:../../etc" }).player).toBeNull();
  });
});

describe("PlayerSearchQuery", () => {
  it("trims, collapses spaces and enforces 2..80 chars", () => {
    expect(PlayerSearchQuery.parse({ q: "  Макс   Кл " }).q).toBe("Макс Кл");
    expect(PlayerSearchQuery.safeParse({ q: " м " }).success).toBe(false);
    expect(PlayerSearchQuery.safeParse({ q: "x".repeat(81) }).success).toBe(false);
  });
});

describe("parseSuggestionRows", () => {
  it("keeps a league avatar of an LT-only player from the league's CDN", () => {
    const [row] = parseSuggestionRows([
      {
        player_key: "lt:2472",
        player_id: null,
        lt_external_id: "2472",
        display_name: "Анна Кулеш",
        avatar_url: "https://sun9-47.userapi.com/impg/a/b.jpg?size=1619x2160&sign=x",
        matches_count: 3,
        pt_matches: 0,
        lt_matches: 3,
      },
    ]);
    expect(row.avatarUrl).toBe("https://sun9-47.userapi.com/impg/a/b.jpg?size=1619x2160&sign=x");
  });

  it("maps rows, keeps https avatars (LT-only: league CDN hosts), drops broken rows", () => {
    const rows = parseSuggestionRows([
      {
        player_key: `pt:${UUID}`,
        player_id: UUID,
        lt_external_id: "2220",
        display_name: "Максим Горбацевич",
        avatar_url: "https://cdn.example.com/a.jpg",
        matches_count: 59,
        pt_matches: 4,
        lt_matches: 55,
      },
      {
        player_key: "lt:2078",
        player_id: null,
        lt_external_id: "2078",
        display_name: "Максим Кладко",
        avatar_url: "https://evil.example.com/x.jpg",
        matches_count: 44,
        pt_matches: 0,
        lt_matches: 44,
      },
      { player_key: "lt:1", display_name: null },
      {
        player_key: "bogus",
        player_id: null,
        lt_external_id: null,
        display_name: "X",
        avatar_url: null,
        matches_count: 1,
        pt_matches: 1,
        lt_matches: 0,
      },
    ]);
    expect(rows).toEqual([
      {
        key: `pt:${UUID}`,
        name: "Максим Горбацевич",
        avatarUrl: "https://cdn.example.com/a.jpg",
        isOurs: true,
        matches: 59,
        ptMatches: 4,
        ltMatches: 55,
      },
      {
        key: "lt:2078",
        name: "Максим Кладко",
        avatarUrl: null,
        isOurs: false,
        matches: 44,
        ptMatches: 0,
        ltMatches: 44,
      },
    ]);
    expect(PlayerSuggestionsResponse.safeParse({ ok: true, players: rows }).success).toBe(true);
  });
});

describe("matchRank / rankSuggestions", () => {
  it("ranks whole-name prefix, word prefix, substring", () => {
    expect(matchRank("Максим Кладко", "макс")).toBe(0);
    expect(matchRank("Максим Кладко", "клад")).toBe(1);
    expect(matchRank("Анна Римская-Корсакова", "корс")).toBe(1);
    expect(matchRank("Максим Кладко", "ладк")).toBe(2);
    expect(matchRank("Максим Кладко", "zzz")).toBe(3);
    expect(matchRank("Пётр Ёлкин", "елк")).toBe(1);
    expect(matchRank("Иван Иванов", "Иванов Иван")).toBe(1);
    expect(matchRank("Иван Иванов", "иванов петр")).toBe(3);
  });

  it("puts name/surname prefix matches first, then by matches played, and caps the list", () => {
    const ranked = rankSuggestions(
      [
        s("lt:1", "Иван Смаков", 90), // substring "мак"
        s("lt:2", "Макар Белый", 3), // prefix
        s("lt:3", "Олег Макаров", 10), // word prefix
        s("lt:2", "Макар Белый", 3), // duplicate
        s("lt:4", "Макс Ал", 10),
      ],
      "мак",
      3,
    );
    expect(ranked.map((p) => p.key)).toEqual(["lt:4", "lt:3", "lt:2"]);
  });
});

describe("highlightParts", () => {
  it("highlights a word-start match, preserving the original case", () => {
    expect(highlightParts("Иван Иванов", "ива")).toEqual([
      { text: "Ива", match: true },
      { text: "н Иванов", match: false },
    ]);
    expect(highlightParts("Максим Кладко", "клад")).toEqual([
      { text: "Максим ", match: false },
      { text: "Клад", match: true },
      { text: "ко", match: false },
    ]);
  });

  it("prefers the word start over an earlier substring", () => {
    expect(highlightParts("Ламан Ман", "ман")).toEqual([
      { text: "Ламан ", match: false },
      { text: "Ман", match: true },
    ]);
  });

  it("highlights every word of a multi-word query in any order", () => {
    expect(highlightParts("Максим Кладко", "кладко макс")).toEqual([
      { text: "Макс", match: true },
      { text: "им ", match: false },
      { text: "Кладко", match: true },
    ]);
  });

  it("falls back to plain text", () => {
    expect(highlightParts("Иван", "zz")).toEqual([{ text: "Иван", match: false }]);
    expect(highlightParts("Иван", "  ")).toEqual([{ text: "Иван", match: false }]);
  });
});
