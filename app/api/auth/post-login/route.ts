import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { routing } from "@/i18n/routing";
import { postAuthPath } from "@/lib/auth/next-path";

// Post-login redirector — resolves where to send the user after a successful
// sign-in (password or fresh session). Mirrors the logic in
// /api/auth/callback so both flows end up in the same "first run" experience:
//   - no onboarding completed     → /onboarding, carrying `next` along
//   - explicit "next" target      → honour it
//   - app shell                   → /m
//   - coach                       → /coach/dashboard
//   - player (onboarded)          → /me/rating
export async function GET(request: NextRequest) {
  const { origin, searchParams } = new URL(request.url);
  const next = searchParams.get("next");

  // Same locale hint as /api/auth/callback and /api/auth/confirm: the
  // NEXT_LOCALE cookie set by next-intl on previous visits.
  const cookieLocale = request.cookies.get("NEXT_LOCALE")?.value;
  const fallbackLocale = (routing.locales as readonly string[]).includes(cookieLocale ?? "")
    ? (cookieLocale as string)
    : routing.defaultLocale;

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    const q = next ? `?next=${encodeURIComponent(next)}` : "";
    return NextResponse.redirect(`${origin}/${fallbackLocale}/login${q}`);
  }

  const { data: profile } = (await supabase
    .from("profiles")
    .select("onboarding_completed_at, is_coach, locale")
    .eq("id", user.id)
    .single()) as {
    data: {
      onboarding_completed_at: string | null;
      is_coach: boolean;
      locale: "ru" | "en";
    } | null;
  };

  const locale = profile?.locale ?? fallbackLocale;

  const path = postAuthPath({
    next,
    locale,
    onboarded: Boolean(profile?.onboarding_completed_at),
    isCoach: Boolean(profile?.is_coach),
    // The app shell has its own home screen; the web pages would drop the
    // user outside of it right after signing in.
    appShell: request.headers.get("user-agent")?.includes("PlayTennisApp") ?? false,
  });
  return NextResponse.redirect(`${origin}${path}`);
}
