import { describe, expect, it } from "vitest";
import type { FeedMatch, FeedPlayer } from "../feed";
import { myUpcomingFromFeed, pickLiveMatches, pickTodayMatches } from "../home";

const NOW = new Date("2026-12-05T12:00:00.000Z");

function player(name: string, ourId: string | null = null): FeedPlayer {
  return {
    name,
    ourId,
    avatarUrl: null,
    externalUrl: null,
    ltId: null,
    eloDelta: null,
    eloBefore: null,
    ltEloDelta: null,
    ltEloBefore: null,
  } as FeedPlayer;
}

function match(id: string, at: string, over: Partial<FeedMatch> = {}): FeedMatch {
  return {
    id,
    source: "liga_tennisa",
    status: Date.parse(at) >= NOW.getTime() ? "upcoming" : "played",
    eventAt: at,
    sortAt: at,
    timeTbd: false,
    isDoubles: false,
    sets: [],
    scoreNote: null,
    winnerSide: null,
    walkover: false,
    retired: false,
    dsq: false,
    sides: [[player("Me", "u1")], [player("Иван")]],
    tournament: { name: "Minsk Open", href: "/tournaments/lt/1" },
    roundCode: "final",
    city: null,
    ...over,
  };
}

describe("myUpcomingFromFeed", () => {
  it("keeps my upcoming matches in time order with the opponent side", () => {
    const rows = myUpcomingFromFeed(
      [
        match("b", "2026-12-07T10:00:00.000Z"),
        match("a", "2026-12-06T10:00:00.000Z", {
          isDoubles: true,
          sides: [
            [player("Петр"), player("Олег")],
            [player("Me", "u1"), player("Анна")],
          ],
        }),
        match("p", "2026-12-04T10:00:00.000Z"),
        match("x", "2026-12-08T10:00:00.000Z", { sides: [[player("A")], [player("B")]] }),
      ],
      "u1",
      NOW,
    );
    expect(rows.map((r) => r.id)).toEqual(["a", "b"]);
    expect(rows[0]).toMatchObject({ opponents: ["Петр", "Олег"], partner: "Анна" });
  });

  it("drops stale upcoming rows and TBD opponents", () => {
    const stale = match("s", "2026-12-05T01:00:00.000Z", { status: "upcoming" });
    const tbd = match("t", "2026-12-06T10:00:00.000Z", { sides: [[player("Me", "u1")], []] });
    expect(myUpcomingFromFeed([stale, tbd], "u1", NOW)).toEqual([]);
  });
});

describe("pickLiveMatches", () => {
  const past = ["01", "02", "03", "04"].map((d) => match(`p${d}`, `2026-12-${d}T10:00:00.000Z`));
  const future = ["06", "07", "08"].map((d) => match(`f${d}`, `2026-12-${d}T10:00:00.000Z`));

  it("takes the nearest upcoming first, then the latest finished", () => {
    const ids = pickLiveMatches([...past, ...future], NOW).map((m) => m.id);
    expect(ids).toEqual(["f06", "f07", "p04", "p03", "p02"]);
  });

  it("fills from the other side when one is short", () => {
    expect(pickLiveMatches([past[0], ...future], NOW).map((m) => m.id)).toEqual([
      "f06",
      "f07",
      "f08",
      "p01",
    ]);
    expect(pickLiveMatches(past, NOW, { total: 3 }).map((m) => m.id)).toEqual([
      "p04",
      "p03",
      "p02",
    ]);
  });
});

describe("pickTodayMatches", () => {
  // NOW is 15:00 in Minsk; today there runs 2026-12-04T21:00Z … 2026-12-05T21:00Z.
  const live = match("l", "2026-12-05T11:30:00.000Z", { status: "upcoming" });
  const rows = [
    match("y", "2026-12-04T20:00:00.000Z"),
    match("e", "2026-12-04T21:30:00.000Z"),
    match("p1", "2026-12-05T09:00:00.000Z"),
    match("p2", "2026-12-05T10:00:00.000Z"),
    live,
    match("u1", "2026-12-05T13:00:00.000Z"),
    match("u2", "2026-12-05T15:00:00.000Z"),
    match("u3", "2026-12-05T17:00:00.000Z"),
    match("u4", "2026-12-05T20:30:00.000Z"),
    match("t", "2026-12-05T21:30:00.000Z"),
  ];

  it("keeps only today's Minsk day: live, then upcoming, then latest finished", () => {
    const { matches, counts } = pickTodayMatches(rows, NOW, 6);
    expect(matches.map((m) => m.id)).toEqual(["l", "u1", "u2", "u3", "p2", "p1"]);
    expect(counts).toEqual({ live: 1, upcoming: 4, played: 3 });
  });

  it("skips never-scored rows that started long ago", () => {
    const stale = match("s", "2026-12-05T02:00:00.000Z", { status: "upcoming" });
    const tbd = match("tbd", "2026-12-04T21:00:00.000Z", { status: "upcoming", timeTbd: true });
    const { matches, counts } = pickTodayMatches([stale, tbd], NOW);
    expect(matches).toEqual([]);
    expect(counts).toEqual({ live: 0, upcoming: 0, played: 0 });
  });

  it("is empty when nothing is scheduled today", () => {
    expect(pickTodayMatches([rows[0], rows[9]], NOW).matches).toEqual([]);
  });
});
