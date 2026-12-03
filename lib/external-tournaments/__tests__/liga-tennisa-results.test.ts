import { describe, expect, it } from "vitest";
import pages from "./fixtures/liga-tennisa-tournament-pages.json";
import played from "./fixtures/liga-tennisa-played.json";
import {
  LT_RECENT_DAYS,
  LT_REFRESH_AFTER_HOURS,
  diffExternalMatches,
  ltRoundOf,
  ltWinnerSide,
  mapLtTournamentResults,
  parseLtPlayedPage,
  parseLtScore,
  parseLtTournamentPage,
  pickLtResultCandidates,
  type ExternalMatchRowUpsert,
  type LtTournamentPage,
  type StoredExternalMatch,
} from "../liga-tennisa-results";

const page = (id: keyof typeof pages): LtTournamentPage => {
  const parsed = parseLtTournamentPage(pages[id]);
  if (!parsed) throw new Error(`fixture ${id} does not parse`);
  return parsed;
};
const results = (id: keyof typeof pages, fallback?: string) => {
  const mapped = mapLtTournamentResults(page(id), { winnerNameFallback: fallback });
  if (!mapped) throw new Error(`fixture ${id} does not map`);
  return mapped;
};

describe("parseLtTournamentPage", () => {
  it("keeps only id + name of entrants", () => {
    for (const p of page("1831").players) {
      expect(Object.keys(p).sort()).toEqual(["first_name", "id", "last_name"]);
    }
  });

  it("returns null for a not-found payload", () => {
    expect(parseLtTournamentPage({ notFound: true })).toBeNull();
    expect(parseLtTournamentPage({ pageProps: {} })).toBeNull();
    expect(parseLtTournamentPage(null)).toBeNull();
  });

  it("skips malformed matches but keeps the rest", () => {
    const raw = structuredClone(pages["1831"]);
    raw.pageProps.tournamentMatches.push({ id: "x" } as never);
    const parsed = parseLtTournamentPage(raw);
    expect(parsed?.matches).toHaveLength(23);
    expect(parsed?.complete).toBe(false);
    expect(page("1831").complete).toBe(true);
  });
});

describe("mapLtTournamentResults — scheduled matches", () => {
  it("keeps an unplayed match with both players, its slot time and no score", () => {
    const raw = structuredClone(pages["1831"]);
    const target = raw.pageProps.tournamentMatches.find(
      (m: { player1_id: unknown; player2_id: unknown }) => m.player1_id && m.player2_id,
    ) as { id: number; score: unknown; winner_id: unknown; time: unknown };
    target.score = null;
    target.winner_id = null;
    target.time = "2026-12-03T18:00:00.000Z";
    const parsed = parseLtTournamentPage(raw);
    const mapped = parsed ? mapLtTournamentResults(parsed) : null;
    const m = mapped?.matches.find((x) => x.external_id === String(target.id));
    expect(m).toMatchObject({
      played_at: "2026-12-03T18:00:00.000Z",
      score_text: null,
      score: null,
      winner_side: null,
    });
    expect(mapped?.complete).toBe(true);
  });
});

describe("diffExternalMatches", () => {
  const row = (
    id: string,
    patch: Partial<ExternalMatchRowUpsert> = {},
  ): ExternalMatchRowUpsert => ({
    source: "liga_tennisa",
    external_id: id,
    external_tournament_id: "00000000-0000-4000-8000-000000000001",
    round: "semifinal",
    stage_index: 3,
    position: 0,
    played_at: "2026-12-03T18:00:00.000Z",
    side1_player1_id: "00000000-0000-4000-8000-0000000000a1",
    side1_player2_id: null,
    side2_player1_id: "00000000-0000-4000-8000-0000000000b1",
    side2_player2_id: null,
    score_text: null,
    score: null,
    winner_side: null,
    ...patch,
  });
  const stored = (r: ExternalMatchRowUpsert): StoredExternalMatch => {
    const copy: Partial<ExternalMatchRowUpsert> = { ...r };
    delete copy.source;
    delete copy.external_tournament_id;
    return copy as StoredExternalMatch;
  };

  it("is a no-op for an identical draw (DB timestamp format and jsonb key order ignored)", () => {
    const next = [
      row("1", { score: { sets: [{ p1: 6, p2: 4 }], walkover: false, retired: false } }),
    ];
    const prev = [
      {
        ...stored(next[0]!),
        played_at: "2026-12-03 18:00:00+00",
        score: { retired: false, walkover: false, sets: [{ p2: 4, p1: 6 }] },
      },
    ];
    expect(diffExternalMatches(prev, next, { allowRemoval: true })).toEqual({
      added: [],
      updated: [],
      unchanged: 1,
      removed: [],
    });
  });

  it("adds new matches, updates rescheduled / scored ones, removes dropped ids", () => {
    const prev = [stored(row("1")), stored(row("2")), stored(row("3"))];
    const next = [
      row("1", { played_at: "2026-12-04T09:00:00.000Z" }),
      row("2", {
        score_text: "6-4 6-3",
        score: {
          sets: [
            { p1: 6, p2: 4 },
            { p1: 6, p2: 3 },
          ],
          walkover: false,
          retired: false,
        },
        winner_side: 1,
      }),
      row("4"),
    ];
    const diff = diffExternalMatches(prev, next, { allowRemoval: true });
    expect(diff.added.map((r) => r.external_id)).toEqual(["4"]);
    expect(diff.updated.map((r) => r.external_id)).toEqual(["1", "2"]);
    expect(diff.removed).toEqual(["3"]);
    expect(diff.unchanged).toBe(0);
  });

  it("never removes on a partial page or an empty draw", () => {
    const prev = [stored(row("1")), stored(row("2"))];
    expect(diffExternalMatches(prev, [row("1")], { allowRemoval: false }).removed).toEqual([]);
    expect(diffExternalMatches(prev, [], { allowRemoval: true }).removed).toEqual([]);
  });
});

describe("parseLtPlayedPage", () => {
  it("parses archive rows and throws on a schema change", () => {
    expect(parseLtPlayedPage(played).map((r) => r.id)).toContain(1833);
    expect(() => parseLtPlayedPage({})).toThrow();
    expect(() => parseLtPlayedPage([{ foo: 1 }])).toThrow();
  });
});

describe("parseLtScore", () => {
  it("parses sets, a super tie-break and stray whitespace", () => {
    expect(parseLtScore("3-6 6-2 10-3 ")).toEqual({
      sets: [
        { p1: 3, p2: 6 },
        { p1: 6, p2: 2 },
        { p1: 10, p2: 3 },
      ],
      walkover: false,
      retired: false,
    });
  });

  it("flags walkovers in both upstream spellings", () => {
    expect(parseLtScore("w/o")).toEqual({ sets: [], walkover: true, retired: false });
    expect(parseLtScore("0-1 W")).toEqual({ sets: [], walkover: true, retired: false });
  });

  it("reads «1-0 W» as a real point in one-point events", () => {
    expect(parseLtScore("1-0 W", { pointFormat: true })).toEqual({
      sets: [{ p1: 1, p2: 0 }],
      walkover: false,
      retired: false,
    });
  });

  it("keeps the partial score of a retirement", () => {
    expect(parseLtScore("6-1 5-6 ret.")).toEqual({
      sets: [
        { p1: 6, p2: 1 },
        { p1: 5, p2: 6 },
      ],
      walkover: false,
      retired: true,
    });
  });

  it("returns null for empty or unknown text", () => {
    expect(parseLtScore(null)).toBeNull();
    expect(parseLtScore("  ")).toBeNull();
    expect(parseLtScore("6:3 6:4")).toBeNull();
  });
});

describe("ltRoundOf", () => {
  const ctx = { bracketSizes: [8, 8, 4, 2, 1], qualStageCount: 1, thirdPlaceMatchId: 99 };
  it("counts rounds back from the final", () => {
    expect(ltRoundOf(1, 0, ctx)).toBe("qualification");
    expect(ltRoundOf(1, 1, ctx)).toBe("round_of_16");
    expect(ltRoundOf(1, 2, ctx)).toBe("quarterfinal");
    expect(ltRoundOf(1, 3, ctx)).toBe("semifinal");
    expect(ltRoundOf(1, 4, ctx)).toBe("final");
    expect(ltRoundOf(99, null, ctx)).toBe("third_place");
  });

  it("treats stage-less and over-wide columns as group play", () => {
    expect(ltRoundOf(1, null, ctx)).toBe("group");
    expect(
      ltRoundOf(1, 0, { bracketSizes: [50], qualStageCount: 0, thirdPlaceMatchId: null }),
    ).toBe("group");
  });
});

describe("ltWinnerSide", () => {
  const base = {
    id: 1,
    player1_id: 10,
    player2_id: 20,
    player3_id: 11,
    player4_id: 21,
    stage: 0,
    score: null,
    time: null,
  };
  it("maps the winner id to a side, doubles partners included", () => {
    expect(ltWinnerSide({ ...base, winner_id: 10 })).toBe(1);
    expect(ltWinnerSide({ ...base, winner_id: 21 })).toBe(2);
    expect(ltWinnerSide({ ...base, winner_id: null })).toBeNull();
    expect(ltWinnerSide({ ...base, winner_id: 77 })).toBeNull();
  });
});

describe("mapLtTournamentResults", () => {
  it("maps a finished singles draw with qualification, winner and finalist", () => {
    const r = results("1831");
    expect(r.tournament).toMatchObject({
      external_id: "1831",
      status: "finished",
      registration_status: "closed",
      discipline: "singles",
      category: "Rookies",
      matches_count: 23,
      ends_on: "2026-11-05",
    });
    const final = r.matches.find((m) => m.round === "final");
    expect(final).toMatchObject({ external_id: "38775", winner_side: 1, side1: ["2862"] });
    expect(r.tournament.winner_name).toBe(
      r.players.find((p) => p.external_id === "2862")?.display_name,
    );
    expect(r.tournament.finalist_name).toBe(
      r.players.find((p) => p.external_id === "3061")?.display_name,
    );
    expect(r.matches.filter((m) => m.round === "qualification")).toHaveLength(8);
  });

  it("stores only id, public name and LT profile link per player", () => {
    const r = results("1831");
    for (const p of r.players) {
      expect(Object.keys(p).sort()).toEqual([
        "display_name",
        "external_id",
        "profile_url",
        "source",
      ]);
      expect(p.profile_url).toBe(`https://www.ligatennisa.com/players/${p.external_id}`);
    }
    const ids = new Set(r.matches.flatMap((m) => [...m.side1, ...m.side2]));
    expect(new Set(r.players.map((p) => p.external_id))).toEqual(ids);
  });

  it("pairs doubles partners and labels the 3rd-place match", () => {
    const r = results("1840");
    expect(r.tournament.discipline).toBe("doubles");
    const bronze = r.matches.find((m) => m.round === "third_place");
    expect(bronze).toMatchObject({
      external_id: "39130",
      stage_index: null,
      side1: ["1914", "2400"],
      side2: ["2891", "1441"],
    });
    expect(r.tournament.winner_name).toContain(" / ");
  });

  it("reads one-point events as points, not walkovers", () => {
    const r = results("1848");
    const final = r.matches.find((m) => m.round === "final");
    expect(final?.score).toEqual({ sets: [{ p1: 1, p2: 0 }], walkover: false, retired: false });
  });

  it("derives the round from the bracket column when upstream leaves stage empty", () => {
    const r = results("1637");
    expect(r.matches.map((m) => m.round).sort()).toEqual([
      "final",
      "quarterfinal",
      "quarterfinal",
      "quarterfinal",
      "quarterfinal",
      "semifinal",
      "semifinal",
    ]);
    expect(r.matches.find((m) => m.round === "final")?.stage_index).toBe(5);
    expect(r.tournament.winner_name).not.toBeNull();
  });

  it("falls back to the archive winner for team events without a final", () => {
    const r = results("1704", "  Команда   LT ");
    expect(r.matches.every((m) => m.round === "group")).toBe(true);
    expect(r.tournament.winner_name).toBe("Команда LT");
    expect(r.tournament.finalist_name).toBeNull();
  });
});

describe("pickLtResultCandidates", () => {
  const archive = parseLtPlayedPage(played);
  const now = Date.parse("2026-12-01T10:00:00Z");
  const opts = {
    since: "2026-01-01",
    today: "2026-12-01",
    now,
    recentDays: 14,
    refreshAfterHours: 20,
  };

  it("takes in-progress rows, unknown archive rows and skips pre-season ones", () => {
    const ids = pickLtResultCandidates(
      archive,
      [{ external_id: "2200", status: "in_progress", ends_on: null, results_synced_at: null }],
      opts,
    );
    expect(ids[0]).toBe("2200");
    expect(ids).toContain("1833");
    expect(archive.some((r) => r.start_date < "2026")).toBe(true);
    for (const r of archive.filter((a) => a.start_date < "2026")) {
      expect(ids).not.toContain(String(r.id));
    }
  });

  it("re-checks recently finished rows once the refresh window passes", () => {
    const synced = (at: string, endsOn: string) => ({
      external_id: "2161",
      status: "finished",
      ends_on: endsOn,
      results_synced_at: at,
    });
    const fresh = pickLtResultCandidates(
      archive,
      [synced("2026-12-01T05:00:00Z", "2026-11-28")],
      opts,
    );
    expect(fresh).not.toContain("2161");
    const stale = pickLtResultCandidates(
      archive,
      [synced("2026-11-30T05:00:00Z", "2026-11-28")],
      opts,
    );
    expect(stale).toContain("2161");
    const old = pickLtResultCandidates(
      archive,
      [synced("2026-11-01T05:00:00Z", "2026-10-01")],
      opts,
    );
    expect(old).not.toContain("2161");
  });

  it("with the cron defaults re-reads every tournament finished within 7 days on each run", () => {
    const cron = { ...opts, recentDays: LT_RECENT_DAYS, refreshAfterHours: LT_REFRESH_AFTER_HOURS };
    const lastRun = "2026-12-01T07:00:00Z";
    const row = (endsOn: string) => ({
      external_id: "2161",
      status: "finished",
      ends_on: endsOn,
      results_synced_at: lastRun,
    });
    expect(pickLtResultCandidates(archive, [row("2026-11-26")], cron)).toContain("2161");
    expect(pickLtResultCandidates(archive, [row("2026-11-20")], cron)).not.toContain("2161");
  });

  it("re-reads a tournament that left the live feed until it is stored as finished", () => {
    const ids = pickLtResultCandidates(
      archive,
      [
        {
          external_id: "2161",
          status: "in_progress",
          ends_on: "2026-01-10",
          results_synced_at: "2026-12-01T09:00:00Z",
        },
      ],
      opts,
    );
    expect(ids).toEqual(expect.arrayContaining(["2161"]));
  });
});
