import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadScoreCandidates } from "@/lib/matches/score-target-query";

// The signed-in player's matches the centre «Счёт» button may open
// (components/mobile/score-target.ts fetches it after the page has rendered).
export async function GET() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const matches = user
    ? await loadScoreCandidates(supabase as unknown as SupabaseClient, user.id)
    : [];
  return NextResponse.json({ matches }, { headers: { "Cache-Control": "private, no-store" } });
}
