import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// next-intl prints the key path instead of the text when a message with a
// `{placeholder}` is requested without values. Templates that the client fills
// in with `.replace("{n}", …)` must be read with `t.raw("key")`.

const messages: unknown = JSON.parse(readFileSync("messages/ru/app.json", "utf8"));

function lookup(path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (node, key) =>
        typeof node === "object" && node !== null
          ? (node as Record<string, unknown>)[key]
          : undefined,
      messages,
    );
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function findBareTemplates(file: string): string[] {
  const source = readFileSync(file, "utf8");
  const translators = [
    ...source.matchAll(
      /const (\w+) = (?:await )?(?:use|get)Translations\(\s*(?:"([\w.]+)"|\{[^}]*namespace: "([\w.]+)"[^}]*\})?\s*,?\s*\)/g,
    ),
  ];
  const found = new Set<string>();
  for (const [, name, short, long] of translators) {
    const namespace = short ?? long;
    for (const call of source.matchAll(
      new RegExp(`\\b${name}\\(\\s*"([\\w.]+)"\\s*,?\\s*\\)`, "g"),
    )) {
      const key = namespace ? `${namespace}.${call[1]}` : call[1];
      const message = lookup(key);
      if (typeof message === "string" && /\{\w+/.test(message)) found.add(`${file}: ${key}`);
    }
  }
  return [...found];
}

describe("messages with placeholders", () => {
  it("are never requested without values", () => {
    expect(["app", "components"].flatMap(sourceFiles).flatMap(findBareTemplates)).toEqual([]);
  });
});
