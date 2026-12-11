import { cache } from "react";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadAttentionCounts, type AttentionCounts } from "./attention";

/** Current user's attention counts, computed once per request (layout + header share it). */
export const loadMyAttention = cache(async (): Promise<AttentionCounts | null> => {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  return loadAttentionCounts(supabase, user.id);
});
