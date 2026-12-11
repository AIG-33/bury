"use server";

import { createSupabaseServerClient } from "@/lib/supabase/server";

export type MarkSeenResult = { ok: true; data: { seenAt: string } } | { ok: false; error: string };

/** The user opened the feed: everything up to now stops counting as unread. */
export async function markNotificationsSeen(): Promise<MarkSeenResult> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "not_authenticated" };

  const seenAt = new Date().toISOString();
  const { error } = await supabase
    .from("profiles")
    .update({ notifications_seen_at: seenAt } as never)
    .eq("id", user.id);
  if (error) {
    console.error("markNotificationsSeen failed", { code: error.code });
    return { ok: false, error: "db_error" };
  }
  return { ok: true, data: { seenAt } };
}
