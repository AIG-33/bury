import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { PlayerSearchQuery } from "@/lib/matches/player-search";
import {
  loadFeedTournament,
  searchFeedPlayers,
  searchFeedTournaments,
} from "@/lib/matches/feed-query";
import { parseTournamentKey, type MatchSuggestResponse } from "@/lib/matches/tournament-search";

const CACHE = "public, max-age=60, s-maxage=300, stale-while-revalidate=3600";

const SuggestQuery = z.union([
  z.object({ tournament: z.string().refine((v) => parseTournamentKey(v) != null) }),
  PlayerSearchQuery,
]);

function fail(error: string, status: number) {
  return NextResponse.json(
    { ok: false, error },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

// Suggestions for the «Игрок или турнир» search on /matches and /m/matches:
// `?q=` → players + tournaments; `?tournament=<key>` → that one tournament
// (chip label on the mobile screen). Public data only (names, avatar URLs,
// dates, match counts) — safe to cache at the CDN per query.
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const tournamentParam = sp.get("tournament");
  const parsed = SuggestQuery.safeParse(
    tournamentParam != null ? { tournament: tournamentParam } : { q: sp.get("q") ?? "" },
  );
  if (!parsed.success) return fail("invalid_query", 400);

  let body: MatchSuggestResponse;
  if ("tournament" in parsed.data) {
    const one = await loadFeedTournament(parsed.data.tournament, "anon");
    body = { ok: true, players: [], tournaments: one ? [one] : [] };
  } else {
    const [players, tournaments] = await Promise.all([
      searchFeedPlayers(parsed.data.q),
      searchFeedTournaments(parsed.data.q),
    ]);
    if (!players || !tournaments) return fail("search_failed", 502);
    body = { ok: true, players, tournaments };
  }
  return NextResponse.json(body, { headers: { "Cache-Control": CACHE } });
}
