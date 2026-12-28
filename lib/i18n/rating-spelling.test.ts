import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { COPY } from "@/lib/notifications/templates";

// The rating has one spelling per language: «Эло» in Russian, "Elo" in English.

function strings(node: unknown, path = ""): Array<[string, string]> {
  if (typeof node === "string") return [[path, node]];
  if (typeof node !== "object" || node === null) return [];
  return Object.entries(node).flatMap(([key, value]) => strings(value, `${path}.${key}`));
}

const LATIN = /(?<![A-Za-z_{.])(?:ELO|Elo)(?![A-Za-z_])/;
const read = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return entry.name.endsWith(".tsx") ? [path] : [];
  });
}

describe("rating spelling", () => {
  it("is «Эло» in Russian copy", () => {
    const wrong = ["app", "help"]
      .flatMap((name) => strings(read(`messages/ru/${name}.json`)))
      .concat(strings(COPY.ru))
      .filter(([, text]) => LATIN.test(text) || text.includes("ЭЛО"));
    expect(wrong).toEqual([]);
  });

  it('is "Elo" in English copy', () => {
    const wrong = ["app", "help"]
      .flatMap((name) => strings(read(`messages/en/${name}.json`)))
      .concat(strings(COPY.en))
      .filter(([, text]) => /\bELO\b|Эло/.test(text));
    expect(wrong).toEqual([]);
  });

  it("is never hardcoded in JSX", () => {
    const wrong = ["app", "components"].flatMap(sources).filter((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .some((line) => /^\s*(?:ELO|Elo|Эло)\b|>\s*(?:ELO|Elo|Эло)\s|\((?:ELO|Elo) \{/.test(line)),
    );
    expect(wrong).toEqual([]);
  });
});
