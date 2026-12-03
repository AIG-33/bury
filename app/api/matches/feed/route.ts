import { NextResponse, type NextRequest } from "next/server";
import { parseFeedFilters } from "@/lib/matches/feed";
import { loadMatchTimeline } from "@/lib/matches/feed-query";
import { parseTimelineRequest } from "@/lib/matches/timeline";

// One more chunk of the /matches timeline for infinite scroll in both
// directions: `?before=<cursor>` or `?after=<cursor>` plus the page's filters.
// Public data only (the feed view) — cached briefly at the CDN per URL.
export async function GET(req: NextRequest) {
  const sp = Object.fromEntries(req.nextUrl.searchParams.entries());
  const request = parseTimelineRequest(sp);
  if (request.kind === "around") {
    return NextResponse.json(
      { ok: false, error: "cursor_required" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  const result = await loadMatchTimeline(parseFeedFilters(sp), request, new Date(), {
    client: "anon",
    withTotal: false,
  });
  if (result.failed) {
    return NextResponse.json(
      { ok: false, error: "load_failed" },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
  return NextResponse.json(
    {
      ok: true,
      matches: result.matches,
      hasMore: request.kind === "before" ? result.hasBefore : result.hasAfter,
    },
    { headers: { "Cache-Control": "public, max-age=30, s-maxage=60, stale-while-revalidate=300" } },
  );
}
