import { describe, expect, it } from "vitest";
import fixture from "./fixtures/liga-tennisa-tournaments.json";
import {
  countLtEntries,
  ltTournamentCategory,
  ltVenue,
  mapLtTournament,
  parseLtTournamentFeed,
} from "../liga-tennisa";

const feed = parseLtTournamentFeed(fixture);
const byId = (id: number) => {
  const item = feed.find((t) => t.id === id);
  if (!item) throw new Error(`fixture is missing tournament ${id}`);
  return item;
};

describe("parseLtTournamentFeed", () => {
  it("parses every real row and strips draw / match / player payloads", () => {
    expect(feed).toHaveLength(fixture.length);
    for (const item of feed) {
      expect(item).not.toHaveProperty("draw");
      expect(item).not.toHaveProperty("match");
      expect(item).not.toHaveProperty("unregistered_players");
    }
  });

  it("skips malformed rows but keeps valid ones", () => {
    const parsed = parseLtTournamentFeed([{ id: "x" }, fixture[0]]);
    expect(parsed).toHaveLength(1);
  });

  it("throws when the payload is not an array or every row is broken", () => {
    expect(() => parseLtTournamentFeed({ tournaments: [] })).toThrow();
    expect(() => parseLtTournamentFeed([{ foo: 1 }])).toThrow();
    expect(parseLtTournamentFeed([])).toEqual([]);
  });
});

describe("mapLtTournament", () => {
  it("maps an open singles tournament to card fields", () => {
    expect(mapLtTournament(byId(2164))).toEqual({
      source: "liga_tennisa",
      external_id: "2164",
      name: "ИТОГОВЫЙ LEGGER 2026",
      starts_on: "2026-12-05",
      ends_on: "2026-12-14",
      city: "Минск",
      venue: "Теннисные корты Аква-Минск",
      category: "Legger",
      discipline: "singles",
      registration_status: "open",
      registration_url: "https://www.ligatennisa.com/tournaments/2164",
      participants_count: 18,
      max_participants: null,
      fee_byn: null,
      image_url: "https://www.ligatennisa.com/api/tournament-logos/13",
      status: "registration",
    });
  });

  it("counts doubles entries as pairs plus solo players", () => {
    const row = mapLtTournament(byId(2170));
    expect(row?.discipline).toBe("doubles");
    expect(row?.participants_count).toBe(19);
    expect(row?.category).toBe("Satellite");
  });

  it("marks in-progress tournaments as closed", () => {
    expect(mapLtTournament(byId(1854))?.registration_status).toBe("closed");
  });

  it("drops a free-form description posing as the address", () => {
    const row = mapLtTournament(byId(2178));
    expect(row?.venue).toBeNull();
    expect(row?.category).toBeNull();
  });

  it("capitalises the venue and falls back to null logo", () => {
    const row = mapLtTournament(byId(1853));
    expect(row?.venue).toBe("Теннисные корты Аква-Минск");
    expect(row?.image_url).toBeNull();
    expect(row?.category).toBe("Rookies");
  });

  it("never carries player ids", () => {
    for (const item of feed) {
      expect(JSON.stringify(mapLtTournament(item))).not.toMatch(/players|pairs/u);
    }
  });
});

describe("helpers", () => {
  it("prefers the tier in the name over the numeric level", () => {
    expect(ltTournamentCategory("ИТОГОВЫЙ ROOKIES 2026", 1)).toBe("Rookies");
    expect(ltTournamentCategory("CHRISTMAS SUPER FUTURES", 2)).toBe("Futures");
    expect(ltTournamentCategory("Some Cup", 4)).toBe("Challenger");
    expect(ltTournamentCategory("Laver Cup D1", 8)).toBeNull();
  });

  it("returns null entries for missing or broken players_order", () => {
    expect(countLtEntries(null, false)).toBeNull();
    expect(countLtEntries("{not json", false)).toBeNull();
    expect(countLtEntries('{"players":[1,2,3]}', false)).toBe(3);
    expect(countLtEntries('{"players":[1,2,3],"pairs":[[1,2]]}', true)).toBe(2);
  });

  it("keeps only short single-line venues", () => {
    expect(ltVenue("ГЦОР")).toBe("ГЦОР");
    expect(ltVenue("line1\nline2")).toBeNull();
    expect(ltVenue("x".repeat(121))).toBeNull();
    expect(ltVenue(null)).toBeNull();
  });
});
