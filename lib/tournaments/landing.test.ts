import { describe, expect, it } from "vitest";
import {
  mixLandingTournaments,
  pickOpenTournaments,
  type OpenTournamentCandidate,
} from "./landing";

type Row = OpenTournamentCandidate & { id: string };

// 15:00 in Minsk on 2026-12-05.
const NOW = new Date("2026-12-05T12:00:00.000Z");

const r = (id: string, over: Partial<Row> = {}): Row => ({
  id,
  status: "registration",
  starts_on: "2026-12-12",
  start_time: null,
  ends_on: null,
  registration_deadline: null,
  max_participants: null,
  participants_count: 0,
  ...over,
});

const ids = (tiles: Array<{ tn: Row }>) => tiles.map((x) => x.tn.id);

describe("pickOpenTournaments", () => {
  it("keeps only tournaments a player can still apply to, soonest first", () => {
    const tiles = pickOpenTournaments(
      [
        r("later", { starts_on: "2026-12-20" }),
        r("soon", { starts_on: "2026-12-07" }),
        r("running", { status: "in_progress" }),
        r("finished", { status: "finished" }),
        r("over", { starts_on: "2026-12-01", ends_on: "2026-12-02" }),
        r("deadline-gone", { registration_deadline: "2026-12-04" }),
        r("full", { max_participants: 8, participants_count: 8 }),
      ],
      NOW,
    );
    expect(ids(tiles)).toEqual(["soon", "later"]);
  });

  it("treats the deadline as open through the end of its Minsk day", () => {
    const tiles = pickOpenTournaments(
      [r("today", { registration_deadline: "2026-12-05T00:00:00+00:00" })],
      NOW,
    );
    expect(ids(tiles)).toEqual(["today"]);
  });

  it("reports spots left and respects the limit", () => {
    const tiles = pickOpenTournaments(
      [
        r("a", { starts_on: "2026-12-08", max_participants: 16, participants_count: 11 }),
        r("b", { starts_on: "2026-12-09" }),
        r("c", { starts_on: "2026-12-10" }),
      ],
      NOW,
      2,
    );
    expect(tiles.map((x) => [x.tn.id, x.spotsLeft])).toEqual([
      ["a", 5],
      ["b", null],
    ]);
  });
});

describe("mixLandingTournaments", () => {
  const lt = (name: string, starts_on: string, registration_status = "open") => ({
    name,
    starts_on,
    registration_status,
  });

  it("puts ours first and fills the rest with open league tournaments, soonest first", () => {
    const ours = pickOpenTournaments([r("a"), r("b", { starts_on: "2026-12-20" })], NOW);
    const tiles = mixLandingTournaments(
      ours,
      [
        lt("Legger", "2026-12-17"),
        lt("Satellite", "2026-12-10"),
        lt("Started", "2026-12-04"),
        lt("Closed", "2026-12-11", "closed"),
        lt("Futures", "2026-12-10"),
      ],
      NOW,
      4,
    );
    expect(tiles.map((x) => (x.kind === "pt" ? x.tn.id : x.row.name))).toEqual([
      "a",
      "b",
      "Futures",
      "Satellite",
    ]);
  });

  it("never lets league tiles push ours out", () => {
    const ours = pickOpenTournaments([r("a"), r("b"), r("c")], NOW);
    const tiles = mixLandingTournaments(ours, [lt("X", "2026-12-10")], NOW, 2);
    expect(tiles.map((x) => x.kind)).toEqual(["pt", "pt"]);
  });
});
