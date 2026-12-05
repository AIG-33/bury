import { describe, expect, it } from "vitest";
import type { LtCardMatch } from "@/lib/external-tournaments/player-card";
import type { RatingLtMatchRow, RatingMatchRow } from "../history";
import { ltHistoryMatches, ptHistoryMatches } from "../history-matches";

const own: RatingMatchRow = {
  id: "m1",
  played_at: "2026-12-01T10:00:00Z",
  is_p1: false,
  is_doubles: false,
  my_partner_name: null,
  opponent_partner_name: null,
  i_am_winner: true,
  outcome: "completed",
  sets: [{ p1_games: 3, p2_games: 6 }],
  opponent: { id: "o1", display_name: "Олег", avatar_url: null, current_elo: 1200 },
  tournament_id: null,
  tournament_name: null,
  delta: 14,
  new_elo: 1214,
};

const league: RatingLtMatchRow = {
  id: "l1",
  played_at: "2026-12-03T10:00:00Z",
  is_p1: true,
  is_doubles: false,
  i_am_winner: false,
  sets: [{ p1_games: 4, p2_games: 6 }],
  opponent: { name: "Иван", profile_id: null, profile_url: null, external_id: "42" },
  opponent_partner_name: null,
  my_partner_name: null,
  tournament: { external_id: "77", name: "Cup" },
  delta: -9,
  new_elo: 1205,
};

describe("ptHistoryMatches", () => {
  it("merges both sources newest first, viewer-first sets, drops cancelled", () => {
    const rows = ptHistoryMatches([own, { ...own, id: "c", outcome: "cancelled" }], [league]);
    expect(rows.map((r) => [r.id, r.source, r.delta])).toEqual([
      ["l1", "lt", -9],
      ["m1", "pt", 14],
    ]);
    expect(rows[1].sets).toEqual([{ p1: 6, p2: 3 }]);
    expect(rows[0].tournament?.href).toBe("/m/tournaments/lt/77");
    expect(rows[0].opponents[0].href).toBe("/players/lt/42");
  });
});

describe("ltHistoryMatches", () => {
  const base: LtCardMatch = {
    id: "x",
    playedAt: "2026-12-02T10:00:00Z",
    tournament: { externalId: "5", name: "Open" },
    discipline: "singles",
    side: 2,
    partner: null,
    opponents: [{ name: "Пётр", href: "/players/lt/9" }],
    winnerSide: 2,
    sets: [{ p1: 2, p2: 6 }],
    walkover: false,
    retired: false,
    scoreText: null,
    ltDelta: 11,
  };

  it("keeps played matches of the discipline with the league delta", () => {
    const rows = ltHistoryMatches(
      [
        base,
        { ...base, id: "d", discipline: "doubles" },
        { ...base, id: "u", winnerSide: null, sets: [] },
      ],
      "singles",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ won: true, delta: 11, sets: [{ p1: 6, p2: 2 }] });
  });
});
