import { describe, expect, it, vi } from "vitest";
import { localizeNextPath, nextTarget, postAuthPath, stripNextLocale, withNext } from "./next-path";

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

describe("nextTarget", () => {
  it("returns a localized same-site page", () => {
    expect(nextTarget("/tournaments/abc", "en")).toBe("/en/tournaments/abc");
    expect(nextTarget("/ru/m/tournaments/abc?x=1#apply", "en")).toBe(
      "/ru/m/tournaments/abc?x=1#apply",
    );
    expect(nextTarget(["/a", "/b"], "ru")).toBe("/ru/a");
  });

  it("is null for nothing, the root, off-site targets and sign-in screens", () => {
    for (const next of [
      null,
      undefined,
      "",
      "/",
      "/ru",
      "/ru?x=1",
      "//evil.example",
      "/\\evil.example",
      "https://evil.example",
      "javascript:alert(1)",
      "/login?next=/x",
      "/ru/onboarding",
      "/onboarding/quiz",
    ]) {
      expect(nextTarget(next, "ru")).toBeNull();
    }
  });
});

describe("withNext", () => {
  it("appends an encoded target", () => {
    expect(withNext("/ru/onboarding", "/ru/t/1?a=b")).toBe(
      "/ru/onboarding?next=%2Fru%2Ft%2F1%3Fa%3Db",
    );
    expect(withNext("/ru/login?error=x", "/ru/t")).toBe("/ru/login?error=x&next=%2Fru%2Ft");
    expect(withNext("/ru/onboarding", null)).toBe("/ru/onboarding");
  });
});

describe("postAuthPath", () => {
  const base = { locale: "ru", onboarded: true, isCoach: false };
  const next = "/ru/m/tournaments/abc";

  it("sends a new player through onboarding and keeps the target", () => {
    expect(postAuthPath({ ...base, onboarded: false, next })).toBe(
      "/ru/onboarding?next=%2Fru%2Fm%2Ftournaments%2Fabc",
    );
    expect(postAuthPath({ ...base, onboarded: false, next: "//evil.example" })).toBe(
      "/ru/onboarding",
    );
  });

  it("sends an onboarded player straight to the target", () => {
    expect(postAuthPath({ ...base, next, appShell: true })).toBe(next);
  });

  it("never puts onboarding before password recovery or an invitation", () => {
    expect(postAuthPath({ ...base, onboarded: false, next: "/auth/update-password" })).toBe(
      "/ru/auth/update-password",
    );
    expect(postAuthPath({ ...base, onboarded: false, next: "/invite/tok" })).toBe("/ru/invite/tok");
  });

  it("falls back to the usual home screens", () => {
    expect(postAuthPath({ ...base, next: "/" })).toBe("/ru/me/rating");
    expect(postAuthPath({ ...base, next: null, isCoach: true })).toBe("/ru/coach/dashboard");
    expect(postAuthPath({ ...base, next: null, isCoach: true, appShell: true })).toBe("/ru/m");
  });
});
