import { describe, expect, it } from "vitest";
import type { FeedMatch, FeedPlayer } from "../feed";
import { myUpcomingFromFeed, pickLiveMatches } from "../home";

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
