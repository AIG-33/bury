import { describe, it, expect } from "vitest";
import {
  groupTournamentTimeline,
  sortPublicTournaments,
  todayInMinsk,
  tournamentNowIndex,
  tournamentPhase,
  type PublicOrderRow,
} from "./public-order";

type Row = PublicOrderRow & { id: string };

const TODAY = "2026-12-03";

const r = (id: string, over: Partial<Row>): Row => ({
  id,
  status: "registration",
  starts_on: "2026-12-10",
  start_time: null,
  ends_on: null,
  ...over,
});

const ids = (rows: Row[]) => rows.map((x) => x.id);

describe("tournamentPhase", () => {
  it("uses the status first, then the dates", () => {
    expect(tournamentPhase(r("a", { status: "finished", starts_on: "2027-01-01" }), TODAY)).toBe(
      "past",
    );
    expect(tournamentPhase(r("a", { status: "in_progress", starts_on: "2026-10-01" }), TODAY)).toBe(
      "current",
    );
    expect(tournamentPhase(r("a", { starts_on: "2026-12-01", ends_on: "2026-12-07" }), TODAY)).toBe(
      "current",
    );
    expect(tournamentPhase(r("a", { starts_on: TODAY }), TODAY)).toBe("current");
    expect(tournamentPhase(r("a", { starts_on: "2026-11-01", ends_on: "2026-11-02" }), TODAY)).toBe(
      "past",
    );
    expect(tournamentPhase(r("a", { starts_on: "2026-12-04" }), TODAY)).toBe("upcoming");
  });
});

describe("sortPublicTournaments", () => {
  it("is chronological: past → running at «now» → upcoming", () => {
    const rows = [
      r("next-year", { starts_on: "2027-01-10" }),
      r("old", { status: "finished", starts_on: "2026-09-01" }),
      r("live-long", { status: "in_progress", starts_on: "2026-10-20", ends_on: "2026-12-20" }),
      r("recent", { status: "finished", starts_on: "2026-11-25" }),
      r("soon", { starts_on: "2026-12-05" }),
      r("canc", { status: "cancelled", starts_on: "2026-11-10" }),
    ];
    expect(ids(sortPublicTournaments(rows, TODAY))).toEqual([
      "old",
      "canc",
      "recent",
      "live-long",
      "soon",
      "next-year",
    ]);
  });

  it("breaks same-day ties by start_time, then end date", () => {
    const rows = [
      r("evening", { starts_on: "2026-12-05", start_time: "18:00:00" }),
      r("morning-long", { starts_on: "2026-12-05", start_time: "09:30:00", ends_on: "2026-12-09" }),
      r("morning", { starts_on: "2026-12-05", start_time: "09:30:00", ends_on: "2026-12-05" }),
    ];
    expect(ids(sortPublicTournaments(rows, TODAY))).toEqual(["morning", "morning-long", "evening"]);
  });

  it("does not mutate the input", () => {
    const rows = [r("fin", { status: "finished" }), r("reg", {})];
    const copy = [...rows];
    sortPublicTournaments(rows, TODAY);
    expect(rows).toEqual(copy);
  });
});

describe("tournamentNowIndex / groupTournamentTimeline", () => {
  const sorted = sortPublicTournaments(
    [
      r("oct", { status: "finished", starts_on: "2026-10-05" }),
      r("nov", { status: "finished", starts_on: "2026-11-05" }),
      r("nov2", { status: "finished", starts_on: "2026-11-20" }),
      r("live", { status: "in_progress", starts_on: "2026-11-28" }),
      r("dec", { starts_on: "2026-12-12" }),
    ],
    TODAY,
  );

  it("puts the marker before the first running / upcoming tournament", () => {
    expect(tournamentNowIndex(sorted, TODAY)).toBe(3);
    expect(tournamentNowIndex(sorted.slice(0, 2), TODAY)).toBe(2);
    expect(tournamentNowIndex([], TODAY)).toBe(0);
  });

  it("groups by start month, running ones in their own block", () => {
    expect(
      groupTournamentTimeline(sorted, TODAY).map((g) => [g.key, g.items.map((i) => i.id)]),
    ).toEqual([
      ["2026-10", ["oct"]],
      ["2026-11", ["nov", "nov2"]],
      ["current", ["live"]],
      ["2026-12", ["dec"]],
    ]);
  });

  it("reads today in Minsk", () => {
    expect(todayInMinsk(new Date("2026-12-03T21:30:00Z"))).toBe("2026-12-04");
  });
});
