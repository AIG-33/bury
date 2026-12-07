import { describe, expect, it } from "vitest";
import type { FeedMatch } from "../feed";
import { pickLiveMatches } from "../home";
import {
  feedMatchPhase,
  feedStatusFilter,
  isLiveAt,
  isTournamentMatchLive,
  markerBeforeLive,
} from "../live";

const NOW = new Date("2026-12-07T08:30:00.000Z");

function feed(id: string, at: string, over: Partial<FeedMatch> = {}): FeedMatch {
  return {
    id,
    source: "liga_tennisa",
    status: "upcoming",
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
    sides: [[], []],
    tournament: null,
    roundCode: null,
    city: null,
    ...over,
  };
}

describe("isLiveAt", () => {
  it("is live from the scheduled start until a result exists", () => {
    expect(isLiveAt("2026-12-07T08:30:00.000Z", { hasResult: false }, NOW)).toBe(true);
    expect(isLiveAt("2026-12-07T07:00:00.000Z", { hasResult: false }, NOW)).toBe(true);
    expect(isLiveAt("2026-12-07T08:31:00.000Z", { hasResult: false }, NOW)).toBe(false);
    expect(isLiveAt("2026-12-07T07:00:00.000Z", { hasResult: true }, NOW)).toBe(false);
  });

  it("never goes live without a real time slot", () => {
    expect(isLiveAt(null, { hasResult: false }, NOW)).toBe(false);
    expect(isLiveAt("garbage", { hasResult: false }, NOW)).toBe(false);
    expect(isLiveAt("2026-12-07T07:00:00.000Z", { hasResult: false, timeTbd: true }, NOW)).toBe(
      false,
    );
  });
});

describe("feedMatchPhase", () => {
  it("splits upcoming rows by start time", () => {
    expect(feedMatchPhase(feed("a", "2026-12-07T07:00:00.000Z"), NOW)).toBe("live");
    expect(feedMatchPhase(feed("b", "2026-12-07T10:00:00.000Z"), NOW)).toBe("upcoming");
  });

  it("keeps played rows (incl. W/O, retired) and time-TBD rows as they are", () => {
    const at = "2026-12-07T07:00:00.000Z";
    expect(feedMatchPhase(feed("p", at, { status: "played" }), NOW)).toBe("played");
    expect(feedMatchPhase(feed("w", at, { status: "played", walkover: true }), NOW)).toBe("played");
    expect(feedMatchPhase(feed("t", at, { timeTbd: true }), NOW)).toBe("upcoming");
  });
});

describe("isTournamentMatchLive", () => {
  const base = {
    outcome: "scheduled",
    p1_id: "a",
    p2_id: "b",
    sets: [],
    played_at: null,
    scheduled_at: "2026-12-07T08:00:00.000Z",
  };

  it("is live for a scheduled match past its slot", () => {
    expect(isTournamentMatchLive(base, NOW)).toBe(true);
    expect(isTournamentMatchLive({ ...base, outcome: "pending" }, NOW)).toBe(true);
  });

  it("is not live once a result, a missing player or no slot", () => {
    expect(isTournamentMatchLive({ ...base, outcome: "completed" }, NOW)).toBe(false);
    expect(isTournamentMatchLive({ ...base, outcome: "walkover_p1" }, NOW)).toBe(false);
    expect(isTournamentMatchLive({ ...base, sets: [{ p1: 6, p2: 3 }] }, NOW)).toBe(false);
    expect(isTournamentMatchLive({ ...base, p2_id: null }, NOW)).toBe(false);
    expect(isTournamentMatchLive({ ...base, scheduled_at: null }, NOW)).toBe(false);
    expect(isTournamentMatchLive({ ...base, scheduled_at: "2026-12-07T09:00:00.000Z" }, NOW)).toBe(
      false,
    );
  });
});

describe("feedStatusFilter", () => {
  it("maps live to started upcoming rows with a time", () => {
    expect(feedStatusFilter("live", NOW)).toEqual({
      eq: [
        ["status", "upcoming"],
        ["time_tbd", false],
      ],
      lte: ["event_at", NOW.toISOString()],
      or: null,
    });
  });

  it("keeps only not-yet-started (or time-TBD) rows under upcoming", () => {
    expect(feedStatusFilter("upcoming", NOW)).toEqual({
      eq: [["status", "upcoming"]],
      lte: null,
      or: `time_tbd.eq.true,event_at.gt."${NOW.toISOString()}"`,
    });
    expect(feedStatusFilter("played", NOW).eq).toEqual([["status", "played"]]);
  });
});

describe("markerBeforeLive", () => {
  it("steps the «Сейчас» marker back over the live run right above it", () => {
    const items = [
      feed("p", "2026-12-07T05:00:00.000Z", { status: "played" }),
      feed("l1", "2026-12-07T06:00:00.000Z"),
      feed("l2", "2026-12-07T08:00:00.000Z"),
      feed("n", "2026-12-07T12:00:00.000Z"),
    ];
    expect(markerBeforeLive(items, 3, NOW)).toBe(1);
    expect(markerBeforeLive(items, 1, NOW)).toBe(1);
    expect(markerBeforeLive(items, null, NOW)).toBeNull();
    expect(markerBeforeLive([items[1]], 1, NOW)).toBe(0);
  });
});

describe("pickLiveMatches with live rows", () => {
  const played = ["05", "06"].map((d) =>
    feed(`p${d}`, `2026-12-${d}T10:00:00.000Z`, { status: "played" }),
  );
  const next = feed("n", "2026-12-07T12:00:00.000Z");

  it("puts matches being played first, latest start first", () => {
    const ids = pickLiveMatches(
      [
        ...played,
        next,
        feed("l1", "2026-12-07T06:00:00.000Z"),
        feed("l2", "2026-12-07T08:00:00.000Z"),
      ],
      NOW,
    ).map((m) => m.id);
    expect(ids).toEqual(["l2", "l1", "n", "p06", "p05"]);
  });

  it("skips stale live rows (started long ago, never scored)", () => {
    const ids = pickLiveMatches([feed("old", "2026-12-06T08:00:00.000Z"), next], NOW).map(
      (m) => m.id,
    );
    expect(ids).toEqual(["n"]);
  });

  it("caps live rows at the total", () => {
    const live = ["01", "02", "03", "04", "05", "06"].map((m) =>
      feed(`l${m}`, `2026-12-07T08:${m}:00.000Z`),
    );
    expect(pickLiveMatches([...live, next], NOW)).toHaveLength(5);
  });
});
