import { describe, expect, it } from "vitest";
import { scoreEntryAccess } from "./score-access";

const base = { userId: "u", ownerId: "o", isCoAdmin: false, isSiteAdmin: false };

describe("scoreEntryAccess", () => {
  it("lets the owner in", () => {
    expect(scoreEntryAccess({ ...base, ownerId: "u" })).toBe("owner");
  });

  it("lets a co-admin in", () => {
    expect(scoreEntryAccess({ ...base, isCoAdmin: true })).toBe("co_admin");
  });

  it("lets a site admin in when they do not run the tournament", () => {
    expect(scoreEntryAccess({ ...base, isSiteAdmin: true })).toBe("site_admin");
  });

  it("prefers the tournament role over the site-admin flag", () => {
    expect(scoreEntryAccess({ ...base, ownerId: "u", isSiteAdmin: true })).toBe("owner");
    expect(scoreEntryAccess({ ...base, isCoAdmin: true, isSiteAdmin: true })).toBe("co_admin");
  });

  it("refuses everyone else", () => {
    expect(scoreEntryAccess(base)).toBeNull();
  });
});
