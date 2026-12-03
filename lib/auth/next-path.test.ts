import { describe, expect, it, vi } from "vitest";
import { localizeNextPath, stripNextLocale } from "./next-path";

vi.mock("@/i18n/routing", () => ({ routing: { locales: ["ru", "en"], defaultLocale: "ru" } }));

describe("localizeNextPath", () => {
  it("keeps an explicit locale and prefixes locale-less paths", () => {
    expect(localizeNextPath("/en/tournaments/abc", "ru")).toBe("/en/tournaments/abc");
    expect(localizeNextPath("/ru/m/tournaments/abc?tab=draw", "en")).toBe(
      "/ru/m/tournaments/abc?tab=draw",
    );
    expect(localizeNextPath("/invite/tok", "en")).toBe("/en/invite/tok");
    expect(localizeNextPath("auth/update-password", "ru")).toBe("/ru/auth/update-password");
    expect(localizeNextPath("/ru", "en")).toBe("/ru");
  });

  it("does not mistake look-alike segments for a locale", () => {
    expect(localizeNextPath("/runner", "en")).toBe("/en/runner");
  });

  it("falls back to the locale root for empty or off-site targets", () => {
    expect(localizeNextPath(null, "ru")).toBe("/ru");
    expect(localizeNextPath("/", "en")).toBe("/en");
    expect(localizeNextPath("//evil.example", "ru")).toBe("/ru");
    expect(localizeNextPath("/\\evil.example", "ru")).toBe("/ru");
    expect(localizeNextPath("https://evil.example", "ru")).toBe("/ru");
  });
});

describe("stripNextLocale", () => {
  it("drops the locale prefix only", () => {
    expect(stripNextLocale("/ru/invite/tok")).toBe("/invite/tok");
    expect(stripNextLocale("/invite/tok")).toBe("/invite/tok");
    expect(stripNextLocale("/en")).toBe("/");
  });
});
