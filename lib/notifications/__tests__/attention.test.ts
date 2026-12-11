import { describe, expect, it } from "vitest";
import {
  ACTIONABLE_SOURCES,
  ATTENTION_HREFS,
  ATTENTION_SOURCES,
  EMPTY_ATTENTION,
  attentionTotal,
  countUnreadNotifications,
  dedupeOutboxRows,
  isUnreadNotification,
  loadAttentionCounts,
} from "../attention";

const NOW = new Date("2026-12-11T14:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();

type Filter = [op: string, ...args: unknown[]];
type Query = { table: string; head: boolean; filters: Filter[] };
type Result = { data?: unknown; count?: number | null };

/** Minimal chainable stand-in for the PostgREST builder: answers by table + filters. */
function fakeSupabase(answer: (q: Query) => Result) {
  const queries: Query[] = [];
  const from = (table: string) => {
    const q: Query = { table, head: false, filters: [] };
    queries.push(q);
    const builder: Record<string, unknown> = {};
    const chain =
      (op: string) =>
      (...args: unknown[]) => {
        q.filters.push([op, ...args]);
        return builder;
      };
    for (const op of ["eq", "is", "in", "not", "or", "gte", "gt", "order", "limit"]) {
      builder[op] = chain(op);
    }
    builder.select = (_cols: string, opts?: { head?: boolean }) => {
      q.head = !!opts?.head;
      return builder;
    };
    builder.maybeSingle = () => Promise.resolve(answer(q));
    builder.then = (resolve: (v: Result) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve()
        .then(() => answer(q))
        .then(resolve, reject);
    return builder;
  };
  return { client: { from }, queries };
}

const has = (q: Query, op: string, ...args: unknown[]) =>
  q.filters.some((f) => f[0] === op && args.every((a, i) => f[i + 1] === a));

describe("dedupeOutboxRows", () => {
  it("collapses one event queued to email + telegram into one entry", () => {
    const payload = { match_id: "m1", kind: "new" };
    const rows = [
      { template: "my_match_scheduled", payload, created_at: hoursAgo(17) },
      { template: "my_match_scheduled", payload: { ...payload }, created_at: hoursAgo(17) },
      { template: "my_match_elo", payload, created_at: hoursAgo(90) },
    ];
    expect(dedupeOutboxRows(rows)).toHaveLength(2);
  });
});

describe("isUnreadNotification", () => {
  const row = (template: string, h: number) => ({ template, payload: {}, created_at: hoursAgo(h) });

  it("is unread when newer than the last visit", () => {
    expect(isUnreadNotification(row("my_match_scheduled", 2), hoursAgo(5), NOW)).toBe(true);
    expect(isUnreadNotification(row("my_match_scheduled", 6), hoursAgo(5), NOW)).toBe(false);
  });

  it("treats never-opened feeds as unread only inside the 14-day window", () => {
    expect(isUnreadNotification(row("my_match_result", 24 * 13), null, NOW)).toBe(true);
    expect(isUnreadNotification(row("my_match_result", 24 * 15), null, NOW)).toBe(false);
  });

  it("never counts templates tracked live by an actionable source", () => {
    for (const tpl of ["match_proposal", "match_result_reported", "club_ownership_offered"]) {
      expect(isUnreadNotification(row(tpl, 1), null, NOW)).toBe(false);
    }
  });
});

describe("countUnreadNotifications", () => {
  it("reproduces the prod case: 2 channel rows of one event → 1 unread", () => {
    const payload = { match_id: "cadfc8c5", source: "lt" };
    const rows = [
      { template: "my_match_scheduled", payload, created_at: hoursAgo(16.7) },
      { template: "my_match_scheduled", payload, created_at: hoursAgo(16.7) },
    ];
    expect(countUnreadNotifications(rows, null, NOW)).toBe(1);
    expect(countUnreadNotifications(rows, hoursAgo(1), NOW)).toBe(0);
  });
});

describe("attentionTotal", () => {
  it("sums every source by default and a subset on request", () => {
    const counts = { ...EMPTY_ATTENTION, proposals: 1, notifications: 2, club_requests: 3 };
    expect(attentionTotal(counts)).toBe(6);
    expect(attentionTotal(counts, ACTIONABLE_SOURCES)).toBe(4);
  });

  it("gives every source a destination", () => {
    for (const s of ATTENTION_SOURCES) expect(ATTENTION_HREFS[s]).toMatch(/^\//);
  });
});

describe("loadAttentionCounts", () => {
  const ME = "u1";

  it("returns per-source counts whose sum is the badge", async () => {
    const { client } = fakeSupabase((q) => {
      switch (q.table) {
        case "profiles":
          return { data: { is_admin: true, notifications_seen_at: hoursAgo(48) } };
        case "matches":
          if (has(q, "eq", "outcome", "proposed")) return { count: 2 };
          if (has(q, "eq", "outcome", "scheduled")) return { count: 1 };
          return { data: [{ id: "tm1", tournament_id: "t1" }] };
        case "tournament_admins":
          return { data: [] };
        case "tournaments":
          return { data: [{ id: "t1" }] };
        case "tournament_participants":
          return { count: 4 };
        case "match_live_scores":
          return { data: [{ match_id: "tm1" }] };
        case "clubs":
          if (has(q, "eq", "owner_id", ME)) return { data: [{ id: "c1" }] };
          return { count: 1 };
        case "club_members":
          if (q.head) return { count: 3 };
          return { data: [] };
        case "coach_applications":
          return { count: 5 };
        case "notifications_outbox":
          return {
            data: [
              { template: "my_match_scheduled", payload: { m: 1 }, created_at: hoursAgo(10) },
              { template: "my_match_scheduled", payload: { m: 1 }, created_at: hoursAgo(10) },
              { template: "match_proposal", payload: { m: 2 }, created_at: hoursAgo(3) },
            ],
          };
        default:
          return { data: null, count: null };
      }
    });

    const counts = await loadAttentionCounts(client, ME, NOW);
    expect(counts).toEqual({
      proposals: 2,
      score_confirmations: 1,
      live_score_approvals: 1,
      tournament_applications: 4,
      club_requests: 3,
      club_ownership_offers: 1,
      coach_applications: 5,
      notifications: 1,
    });
    expect(attentionTotal(counts)).toBe(18);
  });

  it("only counts proposals still awaiting the user's answer", async () => {
    const { client, queries } = fakeSupabase(() => ({ data: null, count: 0 }));
    await loadAttentionCounts(client, ME, NOW);
    const proposals = queries.find(
      (q) => q.table === "matches" && has(q, "eq", "outcome", "proposed"),
    );
    expect(proposals && has(proposals, "eq", "p2_id", ME)).toBe(true);
    expect(proposals && has(proposals, "is", "proposal_responded_at", null)).toBe(true);
    expect(proposals && has(proposals, "is", "tournament_id", null)).toBe(true);
  });

  it("skips admin-only and organizer sources for a plain player", async () => {
    const { client, queries } = fakeSupabase((q) =>
      q.table === "profiles"
        ? { data: { is_admin: false, notifications_seen_at: null } }
        : { data: [], count: 0 },
    );
    const counts = await loadAttentionCounts(client, ME, NOW);
    expect(counts).toEqual(EMPTY_ATTENTION);
    expect(queries.some((q) => q.table === "coach_applications")).toBe(false);
    expect(queries.some((q) => q.table === "tournament_participants")).toBe(false);
  });

  it("degrades a failing source to 0 instead of failing the badge", async () => {
    const { client } = fakeSupabase((q) => {
      if (q.table === "clubs") throw new Error("boom");
      if (q.table === "matches" && has(q, "eq", "outcome", "proposed")) return { count: 1 };
      return { data: [], count: 0 };
    });
    const counts = await loadAttentionCounts(client, ME, NOW);
    expect(counts.proposals).toBe(1);
    expect(counts.club_ownership_offers).toBe(0);
  });
});
