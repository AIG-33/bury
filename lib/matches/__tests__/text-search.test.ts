import { describe, expect, it } from "vitest";
import {
  SEARCH_MAX_TOKENS,
  feedTextOrFilter,
  highlightTokens,
  matchesAllTokens,
  normalizeSearchText,
  searchTokens,
  tokenMatchRank,
} from "../text-search";

describe("searchTokens", () => {
  it("lower-cases, maps ё→е, splits on non-alphanumerics and dedupes", () => {
    expect(searchTokens("  Иванов,  Ёлкин-Ив (Test) 50%_ иванов ")).toEqual([
      "иванов",
      "елкин",
      "ив",
      "test",
      "50",
    ]);
  });

  it("drops wildcard / filter syntax and caps the token count", () => {
    expect(searchTokens("*),or(id.eq.1")).toEqual(["or", "id", "eq", "1"]);
    expect(searchTokens("%%__")).toEqual([]);
    expect(searchTokens(null)).toEqual([]);
    expect(searchTokens("a b c d e f g h")).toHaveLength(SEARCH_MAX_TOKENS);
  });

  it("keeps string indexes aligned with the source", () => {
    expect(normalizeSearchText("Пётр ЁЛКИН")).toBe("петр елкин");
    expect(normalizeSearchText("Пётр ЁЛКИН")).toHaveLength("Пётр ЁЛКИН".length);
  });
});

describe("matchesAllTokens / tokenMatchRank", () => {
  it("matches in any word order, by partial words, ё/е and case-insensitively", () => {
    const name = "Иван Иванов";
    expect(matchesAllTokens(name, searchTokens("Иванов Иван"))).toBe(true);
    expect(matchesAllTokens(name, searchTokens("иван ив"))).toBe(true);
    expect(matchesAllTokens("Пётр Ёлкин", searchTokens("елкин петр"))).toBe(true);
    expect(matchesAllTokens(name, searchTokens("иван петров"))).toBe(false);
    expect(matchesAllTokens(name, [])).toBe(false);
  });

  it("ranks start-of-name, word prefixes, substrings", () => {
    expect(tokenMatchRank("Максим Кладко", searchTokens("макс кл"))).toBe(0);
    expect(tokenMatchRank("Максим Кладко", searchTokens("кладко макс"))).toBe(1);
    expect(tokenMatchRank("Анна Римская-Корсакова", searchTokens("корс анна"))).toBe(1);
    expect(tokenMatchRank("Максим Кладко", searchTokens("макс ладк"))).toBe(2);
    expect(tokenMatchRank("Максим Кладко", searchTokens("макс zz"))).toBe(3);
    expect(tokenMatchRank("Одиночки Laver Cup D1", searchTokens("cup laver"))).toBe(1);
  });
});

describe("highlightTokens", () => {
  it("marks every token, preferring separate word starts", () => {
    expect(highlightTokens("Иван Иванов", searchTokens("иван ив"))).toEqual([
      { text: "Иван", match: true },
      { text: " ", match: false },
      { text: "Ив", match: true },
      { text: "анов", match: false },
    ]);
    expect(highlightTokens("Одиночки Laver Cup D1", searchTokens("cup лав laver"))).toEqual([
      { text: "Одиночки ", match: false },
      { text: "Laver", match: true },
      { text: " ", match: false },
      { text: "Cup", match: true },
      { text: " D1", match: false },
    ]);
  });

  it("merges overlapping marks and falls back to plain text", () => {
    expect(highlightTokens("Ёлкин", searchTokens("ел лк"))).toEqual([
      { text: "Ёлк", match: true },
      { text: "ин", match: false },
    ]);
    expect(highlightTokens("Иван", searchTokens("zz"))).toEqual([{ text: "Иван", match: false }]);
    expect(highlightTokens("Иван", [])).toEqual([{ text: "Иван", match: false }]);
  });
});

describe("feedTextOrFilter", () => {
  it("ANDs tokens within names or within the tournament name", () => {
    expect(feedTextOrFilter("Laver Ёлкин")).toBe(
      "and(names_norm.ilike.*laver*,names_norm.ilike.*елкин*)," +
        "and(tournament_norm.ilike.*laver*,tournament_norm.ilike.*елкин*)",
    );
  });

  it("returns null when nothing searchable is left", () => {
    expect(feedTextOrFilter("  %_* ")).toBeNull();
    expect(feedTextOrFilter(null)).toBeNull();
  });
});
