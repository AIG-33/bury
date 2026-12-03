import { describe, expect, it } from "vitest";
import { dropLateSeedRows } from "./timeline";

describe("dropLateSeedRows", () => {
  it("keeps a seed that starts the timeline", () => {
    const rows = [{ reason: "onboarding" }, { reason: "match" }, { reason: "match" }];
    expect(dropLateSeedRows(rows)).toEqual(rows);
  });

  it("drops an LT-import seed recorded after replayed Liga matches", () => {
    const rows = [
      { id: 1, reason: "match" },
      { id: 2, reason: "external_import" },
      { id: 3, reason: "match" },
    ];
    expect(dropLateSeedRows(rows).map((r) => r.id)).toEqual([1, 3]);
  });

  it("keeps manual adjustments wherever they are", () => {
    const rows = [{ reason: "match" }, { reason: "manual_adjustment" }];
    expect(dropLateSeedRows(rows)).toEqual(rows);
  });
});
