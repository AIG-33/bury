import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  EMPTY_ATTENTION,
  attentionTotal,
  loadAttentionCounts,
} from "@/lib/notifications/attention";

// Feeds the badge on the mobile tab bar («Ещё»): `count` is the sum of the
// per-source `counts` that the «Ещё» items show individually.
export async function GET() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ count: 0, counts: EMPTY_ATTENTION });

  const counts = await loadAttentionCounts(supabase, user.id);
  return NextResponse.json(
    { count: attentionTotal(counts), counts },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
