import { NextResponse, type NextRequest } from "next/server";
import { PlayerSearchQuery } from "@/lib/matches/player-search";
import { searchFeedPlayers } from "@/lib/matches/feed-query";

// Suggestions for the player search on /matches and /m/matches. Public data
// only (names, own avatars, match counts) — safe to cache at the CDN per query.
export async function GET(req: NextRequest) {
  const parsed = PlayerSearchQuery.safeParse({ q: req.nextUrl.searchParams.get("q") ?? "" });
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "invalid_query" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  const players = await searchFeedPlayers(parsed.data.q);
  if (!players) {
    return NextResponse.json(
      { ok: false, error: "search_failed" },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
  return NextResponse.json(
    { ok: true, players },
    {
      headers: {
        "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=3600",
      },
    },
  );
}
