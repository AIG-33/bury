import { describe, expect, it } from "vitest";
import {
  LT_CLUB_KEY,
  NO_CLUB_KEY,
  groupTournamentsByClub,
  parseClubKey,
  parseListView,
  parseStoredSections,
  sectionWindow,
} from "./club-groups";
import type { PublicOrderRow } from "./public-order";

type Row = PublicOrderRow & { id: string; club: string };

const TODAY = "2026-12-28";

const row = (
  id: string,
  club: string,
  starts_on: string,
  status: Row["status"] = "registration",
  ends_on: string | null = null,
): Row => ({ id, club, starts_on, ends_on, start_time: null, status });

const ids = (rows: Row[]) => rows.map((r) => r.id);
const group = (rows: Row[]) => groupTournamentsByClub(rows, (r) => r.club, TODAY);

describe("groupTournamentsByClub", () => {
  it("splits each club into past / current / upcoming in chronological order", () => {
    const [g] = group([
      row("up2", "my4", "2027-02-01"),
      row("old", "my4", "2026-01-10", "finished"),
      row("live", "my4", "2026-12-27", "in_progress"),
      row("up1", "my4", "2027-01-05"),
      row("older", "my4", "2025-12-01", "finished"),
    ]);
    expect(g.key).toBe("my4");
    expect(ids(g.past)).toEqual(["older", "old"]);
    expect(ids(g.current)).toEqual(["live"]);
    expect(ids(g.upcoming)).toEqual(["up1", "up2"]);
  });

  it("treats a registration tournament already over by date as past", () => {
    const [g] = group([row("stale", "my4", "2026-12-20", "registration", "2026-12-21")]);
    expect(ids(g.past)).toEqual(["stale"]);
    expect(g.current).toEqual([]);
  });

  it("orders active clubs first (running, then soonest), LT after them, past-only clubs last", () => {
    const groups = group([
      row("lt-up", LT_CLUB_KEY, "2027-01-02"),
      row("lt-live", LT_CLUB_KEY, "2026-12-28", "in_progress"),
      row("past-only", "nochnaya", "2026-11-01", "finished"),
      row("soon", "my4", "2027-01-03"),
      row("later", NO_CLUB_KEY, "2027-03-01"),
      row("live", "playtennis", "2026-12-26", "in_progress", "2026-12-30"),
    ]);
    expect(groups.map((g) => g.key)).toEqual([
      "playtennis",
      "my4",
      NO_CLUB_KEY,
      LT_CLUB_KEY,
      "nochnaya",
    ]);
  });

  it("puts LT after past-only clubs when LT itself has nothing ahead", () => {
    const groups = group([
      row("lt-old", LT_CLUB_KEY, "2026-12-01", "finished"),
      row("a-old", "a", "2026-10-01", "finished"),
      row("b-up", "b", "2027-01-10"),
    ]);
    expect(groups.map((g) => g.key)).toEqual(["b", "a", LT_CLUB_KEY]);
  });

  it("opens active clubs by default, keeps LT and past-only clubs collapsed", () => {
    const groups = group([
      row("lt-up", LT_CLUB_KEY, "2027-01-02"),
      row("up", "my4", "2027-01-03"),
      row("old", "nochnaya", "2026-11-01", "finished"),
    ]);
    const open = Object.fromEntries(groups.map((g) => [g.key, g.defaultOpen]));
    expect(open).toEqual({ my4: true, [LT_CLUB_KEY]: false, nochnaya: false });
  });

  it("opens every non-LT club when no club has anything ahead (e.g. «Завершённые»)", () => {
    const groups = group([
      row("lt-old", LT_CLUB_KEY, "2026-12-01", "finished"),
      row("old", "my4", "2026-11-01", "finished"),
    ]);
    const open = Object.fromEntries(groups.map((g) => [g.key, g.defaultOpen]));
    expect(open).toEqual({ my4: true, [LT_CLUB_KEY]: false });
  });

  it("previews the next running/upcoming rows, or the latest past ones", () => {
    const [lt, onlyPast] = group([
      row("l1", LT_CLUB_KEY, "2026-12-27", "in_progress"),
      row("l2", LT_CLUB_KEY, "2027-01-02"),
      row("l3", LT_CLUB_KEY, "2027-01-03"),
      row("l4", LT_CLUB_KEY, "2027-01-04"),
      row("l0", LT_CLUB_KEY, "2026-12-01", "finished"),
      row("p1", "my4", "2026-10-01", "finished"),
      row("p2", "my4", "2026-11-01", "finished"),
    ]);
    expect(ids(lt.preview)).toEqual(["l1", "l2", "l3"]);
    expect(ids(onlyPast.preview)).toEqual(["p2", "p1"]);
  });
});

describe("sectionWindow", () => {
  it("keeps the most recent past rows and caps the rows ahead", () => {
    const [g] = group([
      ...Array.from({ length: 5 }, (_, i) => row(`p${i}`, "x", `2026-0${i + 1}-01`, "finished")),
      ...Array.from({ length: 4 }, (_, i) => row(`u${i}`, "x", `2027-0${i + 1}-01`)),
    ]);
    const w = sectionWindow(g, { maxPast: 2, maxAhead: 3 });
    expect(ids(w.past)).toEqual(["p3", "p4"]);
    expect(w.pastMore).toBe(3);
    expect(ids(w.ahead)).toEqual(["u0", "u1", "u2"]);
    expect(w.aheadMore).toBe(1);
  });

  it("renders everything when under the limits", () => {
    const [g] = group([row("p", "x", "2026-01-01", "finished"), row("u", "x", "2027-01-01")]);
    expect(sectionWindow(g, { maxPast: 20, maxAhead: 12 })).toMatchObject({
      pastMore: 0,
      aheadMore: 0,
    });
  });
});

describe("URL and storage parsing", () => {
  it("defaults the list view to clubs", () => {
    expect(parseListView(undefined)).toBe("clubs");
    expect(parseListView("date")).toBe("date");
    expect(parseListView("weird")).toBe("clubs");
  });

  it("accepts slug-like club keys only", () => {
    expect(parseClubKey("lt")).toBe("lt");
    expect(parseClubKey("nochnaya-liga")).toBe("nochnaya-liga");
    expect(parseClubKey("../x")).toBeNull();
    expect(parseClubKey("")).toBeNull();
    expect(parseClubKey(undefined)).toBeNull();
  });

  it("reads the stored open/closed map defensively", () => {
    expect(parseStoredSections('{"lt":true,"my4":false}')).toEqual({ lt: true, my4: false });
    expect(parseStoredSections('{"lt":"yes"}')).toEqual({});
    expect(parseStoredSections("not json")).toEqual({});
    expect(parseStoredSections(null)).toEqual({});
  });
});
