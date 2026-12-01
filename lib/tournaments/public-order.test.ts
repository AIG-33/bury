import { describe, it, expect } from "vitest";
import { sortPublicTournaments, type PublicOrderRow } from "./public-order";

type Row = PublicOrderRow & { id: string };

const r = (id: string, over: Partial<Row>): Row => ({
  id,
  status: "registration",
  starts_on: "2026-12-10",
  start_time: null,
  ends_on: null,
  ...over,
});

const ids = (rows: Row[]) => rows.map((x) => x.id);

describe("sortPublicTournaments", () => {
  it("groups upcoming → in progress → finished → cancelled", () => {
    const rows = [
      r("fin", { status: "finished", starts_on: "2026-11-01" }),
      r("live", { status: "in_progress", starts_on: "2026-11-28" }),
      r("canc", { status: "cancelled", starts_on: "2026-12-20" }),
      r("reg", { status: "registration", starts_on: "2026-12-15" }),
    ];
    expect(ids(sortPublicTournaments(rows))).toEqual(["reg", "live", "fin", "canc"]);
  });

  it("treats draft as upcoming", () => {
    const rows = [
      r("live", { status: "in_progress" }),
      r("draft", { status: "draft", starts_on: "2027-01-01" }),
    ];
    expect(ids(sortPublicTournaments(rows))).toEqual(["draft", "live"]);
  });

  it("upcoming: nearest start first, start_time breaks same-day ties", () => {
    const rows = [
      r("late", { starts_on: "2026-12-20" }),
      r("soon-evening", { starts_on: "2026-12-05", start_time: "18:00:00" }),
      r("soon-morning", { starts_on: "2026-12-05", start_time: "09:30:00" }),
    ];
    expect(ids(sortPublicTournaments(rows))).toEqual(["soon-morning", "soon-evening", "late"]);
  });

  it("in progress: by start date ascending", () => {
    const rows = [
      r("b", { status: "in_progress", starts_on: "2026-11-30" }),
      r("a", { status: "in_progress", starts_on: "2026-11-20" }),
    ];
    expect(ids(sortPublicTournaments(rows))).toEqual(["a", "b"]);
  });

  it("finished: most recent first, using ends_on when present", () => {
    const rows = [
      r("old", { status: "finished", starts_on: "2026-09-01" }),
      r("long", { status: "finished", starts_on: "2026-10-01", ends_on: "2026-11-25" }),
      r("recent", { status: "finished", starts_on: "2026-11-10" }),
    ];
    expect(ids(sortPublicTournaments(rows))).toEqual(["long", "recent", "old"]);
  });

  it("does not mutate the input", () => {
    const rows = [r("fin", { status: "finished" }), r("reg", {})];
    const copy = [...rows];
    sortPublicTournaments(rows);
    expect(rows).toEqual(copy);
  });
});
