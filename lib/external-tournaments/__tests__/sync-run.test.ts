import { describe, expect, it } from "vitest";
import { buildSyncStats } from "../sync-run";

const tournaments = { fetched: 30, upserted: 30, added: 2, open: 19, closed_missing: 1 };
const results = {
  archive_rows: 100,
  candidates: 9,
  synced: 9,
  failed: 0,
  matches: 300,
  matches_added: 4,
  matches_updated: 7,
  matches_removed: 1,
  players: 250,
  errors: [] as string[],
};

describe("buildSyncStats", () => {
  it("is ok when both steps ran", () => {
    const { ok, stats } = buildSyncStats(tournaments, results, []);
    expect(ok).toBe(true);
    expect(stats.results).not.toHaveProperty("errors");
    expect(stats.results?.matches_added).toBe(4);
    expect(stats.errors).toEqual([]);
  });

  it("keeps per-tournament failures as warnings without failing the run", () => {
    const { ok, stats } = buildSyncStats(
      tournaments,
      { ...results, synced: 8, failed: 1, errors: ["1842: page_unavailable"] },
      [],
    );
    expect(ok).toBe(true);
    expect(stats.errors).toEqual(["1842: page_unavailable"]);
  });

  it("fails when a step threw or nothing could be synced", () => {
    expect(buildSyncStats(null, results, ["tournaments: liga_tennisa_unreachable"]).ok).toBe(false);
    expect(buildSyncStats(tournaments, null, ["results: boom"]).ok).toBe(false);
    expect(buildSyncStats(tournaments, { ...results, synced: 0, failed: 9 }, []).ok).toBe(false);
  });

  it("journals the Elo replay summary; a replay failure is only a warning", () => {
    const ratings = {
      skipped: false,
      players_changed: 3,
      lt_rated: 4630,
      run_id: "00000000-0000-4000-8000-000000000001",
    };
    expect(buildSyncStats(tournaments, results, [], ratings).stats.ratings).toEqual(ratings);
    const failed = buildSyncStats(tournaments, results, ["ratings: timeout"], null);
    expect(failed.ok).toBe(true);
    expect(failed.stats.ratings).toBeNull();
  });

  it("caps the error list", () => {
    const many = Array.from({ length: 50 }, (_, i) => `${i}: ${"x".repeat(900)}`);
    const { stats } = buildSyncStats(tournaments, { ...results, errors: many }, []);
    expect(stats.errors).toHaveLength(20);
    expect(stats.errors[0]!.length).toBeLessThanOrEqual(500);
  });
});
