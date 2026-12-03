import { describe, expect, it } from "vitest";
import {
  compareTimeline,
  cursorOrFilter,
  formatCursor,
  mergeTimeline,
  nowMarkerIndex,
  parseCursor,
  parseTimelineRequest,
} from "../timeline";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";

const item = (id: string, sortAt: string | null) => ({ id, sortAt });

describe("cursors", () => {
  it("round-trips through the URL, incl. a +00:00 offset", () => {
    const c = { at: "2026-12-03T09:00:00.123456+00:00", id: A };
    const qs = new URLSearchParams({ before: formatCursor(c) }).toString();
    const back = new URLSearchParams(qs).get("before");
    expect(parseCursor(back)).toEqual(c);
    // a hand-typed "+" decodes to a space
    expect(parseCursor(`2026-12-03T09:00:00 00:00~${A}`)).toEqual({
      at: "2026-12-03T09:00:00+00:00",
      id: A,
    });
  });

  it("rejects junk and filter injection", () => {
    for (const bad of [
      null,
      "",
      A,
      `2026-12-03~${A}`,
      `2026-12-03T09:00:00Z~nope`,
      `2026-12-03T09:00:00Z",id.neq.x~${A}`,
      `2026-13-45T99:00:00Z~${A}`,
    ]) {
      expect(parseCursor(bad)).toBeNull();
    }
  });

  it("parses the request direction (before wins, junk → around)", () => {
    const c = formatCursor({ at: "2026-12-03T09:00:00Z", id: A });
    expect(parseTimelineRequest({}).kind).toBe("around");
    expect(parseTimelineRequest({ after: c }).kind).toBe("after");
    expect(parseTimelineRequest({ before: c, after: c }).kind).toBe("before");
    expect(parseTimelineRequest({ before: "x" }).kind).toBe("around");
  });

  it("builds keyset filters on (sort_at, id)", () => {
    const c = { at: "2026-12-03T09:00:00Z", id: A };
    expect(cursorOrFilter("before", c)).toBe(
      `sort_at.lt."2026-12-03T09:00:00Z",and(sort_at.eq."2026-12-03T09:00:00Z",id.lt.${A})`,
    );
    expect(cursorOrFilter("after", c)).toContain(`id.gt.${A}`);
  });
});

describe("ordering", () => {
  it("sorts by time then id, rows without a time last", () => {
    const list = [
      item(C, "2026-12-03T12:00:00Z"),
      item(B, null),
      item(B.replace("2", "0"), "2026-12-03T12:00:00Z"),
      item(A, "2026-12-01T08:00:00Z"),
    ];
    expect(list.sort(compareTimeline).map((i) => i.id)).toEqual([
      A,
      "02222222-2222-4222-8222-222222222222",
      C,
      B,
    ]);
  });

  it("merges chunks ascending without duplicates", () => {
    const past = [item(B, "2026-12-02T10:00:00Z"), item(A, "2026-12-01T10:00:00Z")]; // desc
    const future = [item(C, "2026-12-04T10:00:00Z"), item(B, "2026-12-02T10:00:00Z")];
    expect(mergeTimeline(past, future).map((i) => i.id)).toEqual([A, B, C]);
  });
});

describe("nowMarkerIndex", () => {
  const now = new Date("2026-12-03T10:00:00Z");
  const list = [
    item(A, "2026-12-03T08:00:00Z"),
    item(B, "2026-12-03T10:00:00Z"),
    item(C, "2026-12-03T20:59:59Z"),
  ];

  it("sits before the first match at or after now", () => {
    expect(nowMarkerIndex(list, now, { before: true, after: true })).toBe(1);
  });

  it("goes to the end when everything is past and nothing newer exists", () => {
    const late = new Date("2026-12-04T10:00:00Z");
    expect(nowMarkerIndex(list, late, { before: true, after: false })).toBe(3);
    expect(nowMarkerIndex(list, late, { before: true, after: true })).toBeNull();
  });

  it("goes to the start when everything is upcoming and nothing older exists", () => {
    const early = new Date("2026-12-01T00:00:00Z");
    expect(nowMarkerIndex(list, early, { before: false, after: true })).toBe(0);
    expect(nowMarkerIndex(list, early, { before: true, after: true })).toBeNull();
  });

  it("handles an empty window", () => {
    expect(nowMarkerIndex([], now, { before: false, after: false })).toBe(0);
    expect(nowMarkerIndex([], now, { before: true, after: false })).toBeNull();
  });
});
