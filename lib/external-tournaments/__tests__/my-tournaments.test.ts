import { describe, expect, it } from "vitest";
import type { LtCardMatch } from "@/lib/external-tournaments/player-card";
import {
  LtTournamentBrief,
  ltTournamentsFromMatches,
  myLtRecordLabel,
  sortMyTournaments,
} from "@/lib/external-tournaments/my-tournaments";

const match = (over: Partial<LtCardMatch> = {}): LtCardMatch => ({
  id: "m",
  playedAt: "2026-11-01T10:00:00Z",
  tournament: { externalId: "10", name: "Cup" },
  discipline: "singles",
  side: 1,
  partner: null,
  opponents: [{ name: "X", href: "/players/lt/1" }],
  winnerSide: 1,
  sets: [{ p1: 6, p2: 3 }],
  walkover: false,
  retired: false,
  scoreText: null,
  ltDelta: null,
  ...over,
});

const brief = (id: string, status: string, starts_on: string) =>
  LtTournamentBrief.parse({
    external_id: id,
    name: `T${id}`,
    starts_on,
    ends_on: null,
    city: "Минск",
    status,
  });

describe("ltTournamentsFromMatches", () => {
  it("groups matches per tournament with wins, losses and scheduled ones", () => {
    const rows = ltTournamentsFromMatches(
      [
        match({ id: "a" }),
        match({ id: "b", winnerSide: 2 }),
        match({ id: "c", winnerSide: 2, walkover: true, sets: [] }),
        match({ id: "d", winnerSide: null, sets: [] }),
        match({ id: "e", tournament: { externalId: "11", name: "Other" }, side: 2, winnerSide: 2 }),
        match({ id: "f", tournament: { externalId: "99", name: "Unknown" } }),
        match({ id: "g", tournament: null }),
      ],
      [brief("10", "in_progress", "2026-11-01"), brief("11", "finished", "2026-10-01")],
    );
    expect(rows).toEqual([
      expect.objectContaining({ externalId: "10", name: "T10", wins: 1, losses: 1, upcoming: 1 }),
      expect.objectContaining({ externalId: "11", status: "finished", wins: 1, losses: 0 }),
    ]);
  });

  it("falls back to registration for an unknown upstream status", () => {
    expect(brief("1", "weird", "2026-01-01").status).toBe("registration");
  });
});

describe("myLtRecordLabel", () => {
  const tr = (key: string, v?: { wins: number; losses: number }) =>
    v ? `${key}:${v.wins}-${v.losses}` : key;
  it("shows the record, else a scheduled match, else nothing", () => {
    expect(myLtRecordLabel({ wins: 2, losses: 1, upcoming: 1 }, tr)).toBe("my_record:2-1");
    expect(myLtRecordLabel({ wins: 0, losses: 0, upcoming: 1 }, tr)).toBe("my_next_match");
    expect(myLtRecordLabel({ wins: 0, losses: 0, upcoming: 0 }, tr)).toBeNull();
  });
});

describe("sortMyTournaments", () => {
  it("puts registration and live first, finished below, withdrawn last, newest first inside", () => {
    const rows = [
      { id: "fin-old", status: "finished", startsOn: "2026-01-01" },
      { id: "live", status: "in_progress", startsOn: "2026-11-01" },
      { id: "wd", status: "registration", startsOn: "2026-12-20", withdrawn: true },
      { id: "fin-new", status: "finished", startsOn: "2026-10-01" },
      { id: "reg", status: "registration", startsOn: "2026-12-10" },
    ];
    expect(sortMyTournaments(rows, (r) => r).map((r) => r.id)).toEqual([
      "reg",
      "live",
      "fin-new",
      "fin-old",
      "wd",
    ]);
  });
});
