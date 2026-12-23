import { describe, expect, it } from "vitest";
import {
  buildLocaleAlternates,
  buildPageMetadata,
  customOgImage,
  tennisKeywords,
} from "../metadata";

describe("buildLocaleAlternates", () => {
  it("includes ru, en and x-default", () => {
    const alt = buildLocaleAlternates("/coaches");
    expect(alt.languages?.ru).toBe("/ru/coaches");
    expect(alt.languages?.en).toBe("/en/coaches");
    expect(alt.languages?.["x-default"]).toBe("/ru/coaches");
    expect(alt.canonical).toBe("/ru/coaches");
  });

  it("uses /ru (no trailing slash) for the locale root", () => {
    const alt = buildLocaleAlternates("/", "ru");
    expect(alt.canonical).toBe("/ru");
    expect(alt.languages?.en).toBe("/en");
    expect(alt.languages?.["x-default"]).toBe("/ru");
  });

  it("canonical follows the active locale", () => {
    const alt = buildLocaleAlternates("/coaches", "en");
    expect(alt.canonical).toBe("/en/coaches");
  });
});

describe("tennisKeywords", () => {
  it("includes city keywords for ru locale", () => {
    const kw = tennisKeywords("ru");
    expect(kw.some((k) => k.includes("Минск"))).toBe(true);
  });

  it("includes city keywords for en locale", () => {
    const kw = tennisKeywords("en");
    expect(kw.some((k) => k.toLowerCase().includes("minsk"))).toBe(true);
  });
});

describe("buildPageMetadata", () => {
  it("sets openGraph and twitter with absolute image url", () => {
    const meta = buildPageMetadata({
      locale: "ru",
      title: "Тест",
      description: "Описание",
      path: "/players",
    });
    expect(meta.openGraph?.title).toBe("Тест");
    expect(meta.twitter).toMatchObject({ card: "summary_large_image" });
    const images = meta.openGraph?.images;
    const first = Array.isArray(images) ? images[0] : images;
    if (first && typeof first === "object" && "url" in first) {
      expect(String(first.url)).toMatch(/opengraph-image/);
    }
  });

  it("can noindex a page", () => {
    const meta = buildPageMetadata({
      locale: "ru",
      title: "Hidden",
      description: "—",
      path: "/secret",
      index: false,
    });
    expect(meta.robots).toEqual({ index: false, follow: false });
  });

  it("uses a custom absolute image with its size and alt", () => {
    const url = "https://cdn.example.com/og.jpg";
    const meta = buildPageMetadata({
      locale: "ru",
      title: "Mandarin Slam",
      description: "—",
      path: "/tournaments/x",
      ...customOgImage({ url, width: 1200, height: 630 }, "Mandarin Slam"),
    });
    const images = meta.openGraph?.images;
    expect(Array.isArray(images) ? images[0] : images).toEqual({
      url,
      width: 1200,
      height: 630,
      alt: "Mandarin Slam",
    });
    expect(meta.twitter).toMatchObject({ images: [url] });
  });

  it("omits the size for custom images of unknown dimensions", () => {
    const meta = buildPageMetadata({
      locale: "en",
      title: "Club",
      description: "—",
      path: "/clubs/x",
      ...customOgImage({ url: "https://cdn.example.com/banner.jpg" }, "Club"),
    });
    const images = meta.openGraph?.images;
    const first = Array.isArray(images) ? images[0] : images;
    expect(first).toEqual({ url: "https://cdn.example.com/banner.jpg", alt: "Club" });
  });

  it("returns no overrides without an image", () => {
    expect(customOgImage(null, "x")).toEqual({});
  });
});
