import { describe, expect, it } from "vitest";
import type { LtCardMatch } from "@/lib/external-tournaments/player-card";
import type { RatingMatchRow } from "@/lib/rating/history";
import {
  combineHeaderStats,
  ltClubFeedHref,
  ltEloTiles,
  mergeMyMatches,
  mobilePersonHref,
  myMatchFromLt,
  myMatchFromPt,
  myMatchRecord,
  newestFirst,
  viewerSets,
  type MyMatch,
} from "../my-matches";

const pt = (over: Partial<RatingMatchRow> = {}): RatingMatchRow => ({
  id: "pt-1",
  played_at: "2026-08-03T10:00:00Z",
  is_p1: false,
  is_doubles: false,
  my_partner_name: null,
  opponent_partner_name: null,
  i_am_winner: false,
  outcome: "completed",
  sets: [
    { p1_games: 7, p2_games: 1 },
    { p1_games: 6, p2_games: 7 },
  ],
  opponent: { id: "opp-uuid", display_name: "Владислав", avatar_url: null, current_elo: 1500 },
  tournament_id: "t-uuid",
  tournament_name: "ZUMENTS OPEN",
  delta: -7,
  new_elo: 1513,
  ...over,
});

const lt = (over: Partial<LtCardMatch> = {}): LtCardMatch => ({
  id: "lt-1",
  playedAt: "2026-08-05T09:00:00Z",
  tournament: { externalId: "777", name: "Лига · Минск" },
  discipline: "singles",
  side: 2,
  partner: null,
  opponents: [{ name: "Пётр", href: "/players/lt/123" }],
  winnerSide: 2,
  sets: [
    { p1: 4, p2: 6 },
    { p1: 3, p2: 6 },
  ],
  walkover: false,
  retired: false,
  scoreText: null,
  ltDelta: 9,
  ...over,
});

describe("myMatchFromPt", () => {
  it("puts the viewer's games first and links the tournament per surface", () => {
    const row = myMatchFromPt(pt(), "mobile");
    expect(row?.sets).toEqual([
      { p1: 1, p2: 7 },
      { p1: 7, p2: 6 },
    ]);
    expect(row?.tournament).toEqual({
      key: "pt:t-uuid",
      name: "ZUMENTS OPEN",
      href: "/m/tournaments/t-uuid",
    });
    expect(myMatchFromPt(pt(), "web")?.tournament?.href).toBe("/tournaments/t-uuid");
    expect(row?.ptDelta).toBe(-7);
    expect(row?.ltDelta).toBeNull();
  });

  it("reads tournament-shaped sets ({p1, p2}) too", () => {
    const row = myMatchFromPt(
      pt({ is_p1: true, sets: [{ p1: 10, p2: 9 }] as unknown as RatingMatchRow["sets"] }),
      "web",
    );
    expect(row?.sets).toEqual([{ p1: 10, p2: 9 }]);
    expect(viewerSets([{ p1: 3 }, null, { p1_games: 6, p2_games: 4 }], false)).toEqual([
      { p1: 4, p2: 6 },
    ]);
  });

  it("drops cancelled matches", () => {
    expect(myMatchFromPt(pt({ outcome: "cancelled" }), "web")).toBeNull();
  });
});

describe("myMatchFromLt", () => {
  it("flips sets for side 2, derives the result and keeps both deltas", () => {
    const row = myMatchFromLt(lt(), 12, "web");
    expect(row?.won).toBe(true);
    expect(row?.sets).toEqual([
      { p1: 6, p2: 4 },
      { p1: 6, p2: 3 },
    ]);
    expect(row?.ptDelta).toBe(12);
    expect(row?.ltDelta).toBe(9);
    expect(row?.tournament).toEqual({
      key: "lt:777",
      name: "Лига · Минск",
      href: "/tournaments/lt/777",
    });
  });

  it("skips matches without a result and marks walkovers", () => {
    expect(myMatchFromLt(lt({ winnerSide: null, sets: [] }), null, "web")).toBeNull();
    expect(myMatchFromLt(lt({ walkover: true, sets: [] }), null, "web")?.note).toBe("walkover");
  });
});

describe("mergeMyMatches", () => {
  it("sorts both sources newest first, undated last, without duplicates", () => {
    const a = myMatchFromPt(pt(), "web") as MyMatch;
    const b = myMatchFromLt(lt(), null, "web") as MyMatch;
    const undated = { ...b, id: "lt-2", playedAt: null };
    const merged = mergeMyMatches([a], [undated, b, b]);
    expect(merged.map((m) => `${m.source}:${m.id}`)).toEqual(["lt:lt-1", "pt:pt-1", "lt:lt-2"]);
  });

  it("keeps a PT and an LT row that happen to share an id", () => {
    const a = myMatchFromPt(pt({ id: "same" }), "web") as MyMatch;
    const b = myMatchFromLt(lt({ id: "same" }), null, "web") as MyMatch;
    expect(mergeMyMatches([a], [b])).toHaveLength(2);
  });
});

describe("records", () => {
  it("counts wins and losses across sources, walkovers and unknown results excluded", () => {
    const rows = [
      myMatchFromPt(pt(), "web"),
      myMatchFromLt(lt(), null, "web"),
      myMatchFromLt(lt({ id: "wo", walkover: true }), null, "web"),
      myMatchFromPt(pt({ id: "x", i_am_winner: null }), "web"),
    ].filter((m): m is MyMatch => m != null);
    expect(myMatchRecord(rows)).toEqual({ played: 2, wins: 1, losses: 1, winrate: 50 });
    expect(myMatchRecord([])).toEqual({ played: 0, wins: 0, losses: 0, winrate: null });
  });

  it("adds the league record to the header tiles", () => {
    expect(combineHeaderStats({ matches_total: 4, wins: 2 }, { wins: 3, losses: 1 })).toEqual({
      matches_total: 8,
      wins: 5,
      winrate: 63,
    });
    expect(combineHeaderStats({ matches_total: 0, wins: 0 }, null)).toEqual({
      matches_total: 0,
      wins: 0,
      winrate: null,
    });
  });
});

describe("ltEloTiles", () => {
  it("takes the current league Elo and the last match move per discipline", () => {
    const tiles = ltEloTiles({
      player: {
        id: "p",
        external_id: "1",
        display_name: "X",
        profile_url: "https://ligatennisa.com/players/1",
        lt_elo: 1450,
        lt_doubles_elo: null,
        lt_rank: null,
        lt_doubles_rank: null,
        lt_elo_checked_at: null,
      },
      series: {
        singles: [
          { at: "2026-08-01T00:00:00Z", elo: 1430, delta: null, source: "snapshot", matchId: null },
          { at: "2026-08-05T00:00:00Z", elo: 1450, delta: 20, source: "match", matchId: "m" },
        ],
        doubles: [],
      },
    });
    expect(tiles.singles.elo).toBe(1450);
    expect(tiles.singles.move).toMatchObject({ delta: 20, trend: "up" });
    expect(tiles.doubles).toEqual({ elo: null, move: null });
  });
});

describe("newestFirst", () => {
  it("orders mixed rows by date, undated last, ties keep input order", () => {
    const rows = [
      { k: "a", at: "2026-08-01T00:00:00Z" },
      { k: "b", at: null },
      { k: "c", at: "2026-08-03T00:00:00Z" },
      { k: "d", at: "2026-08-01T00:00:00Z" },
    ];
    expect(newestFirst(rows, (r) => r.at).map((r) => r.k)).toEqual(["c", "a", "d", "b"]);
  });
});

describe("ltClubFeedHref", () => {
  it("narrows the feed to the league and the player", () => {
    const id = "cbc64828-ec5e-4c74-ac88-aa3538ed5b33";
    expect(ltClubFeedHref("web", id)).toBe(`/matches?player=pt%3A${id}&source=liga_tennisa`);
    expect(ltClubFeedHref("mobile", id).startsWith("/m/matches?")).toBe(true);
  });
});

describe("mobilePersonHref", () => {
  it("routes league cards to the mobile mirror and keeps our profiles", () => {
    expect(mobilePersonHref("/players/lt/5")).toBe("/m/players/lt/5");
    expect(mobilePersonHref("/players/abc")).toBe("/players/abc");
    expect(mobilePersonHref(null)).toBeNull();
  });
});
