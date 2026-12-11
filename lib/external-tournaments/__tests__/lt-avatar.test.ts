import { describe, expect, it } from "vitest";
import {
  avatarSrc,
  parseLtPlayerAvatar,
  safeLtAvatarUrl,
} from "@/lib/external-tournaments/lt-avatar";
import { normalizeFeedRow, MatchFeedRow } from "@/lib/matches/feed";

const IMPG =
  "https://sun9-47.userapi.com/impg/NIqHYsK2Zw7O/DO2QBfICbq8.jpg?size=1619x2160&quality=95&sign=e6ef91c8&type=album";
const V1 =
  "https://sun9-7.userapi.com/s/v1/ig2/VxjQ.jpg?quality=95&as=32x43,48x64,72x96,108x144,160x213,240x320,360x480,480x640,1559x2079&from=bu&cs=1559x0";

const page = (player: Record<string, unknown>) => ({
  pageProps: {
    player: {
      id: 2472,
      first_name: "Анна",
      last_name: "Кулеш",
      date_of_birth: "1990-01-01",
      instagram: "@anna",
      ...player,
    },
    eloPoints: 1018,
  },
});

describe("safeLtAvatarUrl", () => {
  it("accepts https photos on VK's CDN and the league", () => {
    expect(safeLtAvatarUrl(IMPG)).toBe(IMPG);
    expect(safeLtAvatarUrl(V1)).toBe(V1);
    expect(safeLtAvatarUrl("https://sun9-70.vkuserphoto.ru/s/v1/ig2/a.jpg?cs=834x0")).toBe(
      "https://sun9-70.vkuserphoto.ru/s/v1/ig2/a.jpg?cs=834x0",
    );
    expect(safeLtAvatarUrl("https://www.ligatennisa.com/uploads/a.png")).toBe(
      "https://www.ligatennisa.com/uploads/a.png",
    );
    expect(safeLtAvatarUrl(`  ${IMPG}  `)).toBe(IMPG);
  });

  it("rejects http, other hosts, look-alikes, credentials and junk", () => {
    expect(safeLtAvatarUrl(IMPG.replace("https:", "http:"))).toBeNull();
    expect(safeLtAvatarUrl("https://evil.example.com/a.jpg")).toBeNull();
    expect(safeLtAvatarUrl("https://userapi.com.evil.io/a.jpg")).toBeNull();
    expect(safeLtAvatarUrl("https://notuserapi.com/a.jpg")).toBeNull();
    expect(safeLtAvatarUrl("https://u:p@sun9-1.userapi.com/a.jpg")).toBeNull();
    expect(safeLtAvatarUrl("javascript:alert(1)")).toBeNull();
    expect(safeLtAvatarUrl("")).toBeNull();
    expect(safeLtAvatarUrl(null)).toBeNull();
    expect(safeLtAvatarUrl(42)).toBeNull();
    expect(safeLtAvatarUrl(`https://sun9-1.userapi.com/${"a".repeat(2100)}`)).toBeNull();
  });
});

describe("parseLtPlayerAvatar", () => {
  it("reads only the avatar URL", () => {
    expect(parseLtPlayerAvatar(page({ avatar: IMPG }))).toBe(IMPG);
  });

  it("null when the league has no (usable) photo — the stored one gets cleared", () => {
    expect(parseLtPlayerAvatar(page({ avatar: null }))).toBeNull();
    expect(parseLtPlayerAvatar(page({ avatar: "" }))).toBeNull();
    expect(parseLtPlayerAvatar(page({}))).toBeNull();
    expect(parseLtPlayerAvatar(page({ avatar: "https://evil.example.com/a.jpg" }))).toBeNull();
  });

  it("undefined when the page shape is unknown — keep what we stored", () => {
    expect(parseLtPlayerAvatar({ pageProps: {} })).toBeUndefined();
    expect(parseLtPlayerAvatar({ notFound: true })).toBeUndefined();
    expect(parseLtPlayerAvatar(null)).toBeUndefined();
  });
});

describe("avatarSrc", () => {
  it("picks the smallest pre-rendered VK width covering 2× the slot", () => {
    expect(avatarSrc(V1, 34)).toBe(V1.replace("cs=1559x0", "cs=72x0"));
    expect(avatarSrc(V1, 148)).toBe(V1.replace("cs=1559x0", "cs=360x0"));
    expect(avatarSrc(V1, 2000)).toBe(V1);
  });

  it("adds cs= when the URL has none", () => {
    const noCs = V1.replace("&cs=1559x0", "");
    expect(avatarSrc(noCs, 30)).toBe(`${noCs}&cs=72x0`);
  });

  it("sends signed VK links through the image optimizer at a covering width", () => {
    const enc = encodeURIComponent(IMPG);
    expect(avatarSrc(IMPG, 30)).toBe(`/_next/image?url=${enc}&w=64&q=75`);
    expect(avatarSrc(IMPG, 34)).toBe(`/_next/image?url=${enc}&w=96&q=75`);
    expect(avatarSrc(IMPG, 148)).toBe(`/_next/image?url=${enc}&w=384&q=75`);
    expect(avatarSrc(IMPG, 5000)).toBe(`/_next/image?url=${enc}&w=1080&q=75`);
  });

  it("leaves non-VK, http and unparsable URLs alone", () => {
    expect(avatarSrc(IMPG.replace("https:", "http:"), 30)).toBe(IMPG.replace("https:", "http:"));
    expect(avatarSrc("https://x.supabase.co/storage/v1/a.jpg", 30)).toBe(
      "https://x.supabase.co/storage/v1/a.jpg",
    );
    expect(avatarSrc("https://sun9-7.userapi.com/s/v1/ig2/a.jpg?cs=834x0", 30)).toBe(
      "https://sun9-7.userapi.com/s/v1/ig2/a.jpg?cs=834x0",
    );
    expect(avatarSrc("not a url", 30)).toBe("not a url");
  });
});

describe("feed avatars", () => {
  const row = (avatar: string | null) =>
    MatchFeedRow.parse({
      id: "00000000-0000-4000-8000-000000000001",
      source: "liga_tennisa",
      status: "played",
      event_at: "2026-12-10T10:00:00Z",
      is_doubles: false,
      sets: [],
      score_note: null,
      winner_side: 1,
      walkover: false,
      retired: false,
      dsq: false,
      s1_p1_id: null,
      s1_p1_name: "Анна Кулеш",
      s1_p1_avatar: avatar,
      s1_p1_url: "https://www.ligatennisa.com/players/2472",
      s1_p2_id: null,
      s1_p2_name: null,
      s1_p2_avatar: null,
      s1_p2_url: null,
      s2_p1_id: null,
      s2_p1_name: "Соперник",
      s2_p1_avatar: null,
      s2_p1_url: null,
      s2_p2_id: null,
      s2_p2_name: null,
      s2_p2_avatar: null,
      s2_p2_url: null,
      tournament_id: null,
      tournament_external_id: "1",
      tournament_name: "T",
      round_code: null,
      city: null,
      s1_p1_lt: "2472",
      sort_at: "2026-12-10T10:00:00Z",
    });

  it("carries https avatars of LT players, drops anything else (initials then)", () => {
    expect(normalizeFeedRow(row(IMPG)).sides[0][0].avatarUrl).toBe(IMPG);
    expect(normalizeFeedRow(row("http://x/a.jpg")).sides[0][0].avatarUrl).toBeNull();
    expect(normalizeFeedRow(row(null)).sides[0][0].avatarUrl).toBeNull();
  });
});
