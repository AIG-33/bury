import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { routing } from "@/i18n/routing";
import { localizeNextPath, stripNextLocale } from "@/lib/auth/next-path";

// Post-login redirector — resolves where to send the user after a successful
// sign-in (password or fresh session). Mirrors the logic in
// /api/auth/callback so both flows end up in the same "first run" experience:
//   - no onboarding completed     → /onboarding (chooser: quiz vs. LT import)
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

  // Coach-invite links must survive the first-login onboarding gate: the
  // invite page auto-accepts for authenticated users and then forwards
  // not-yet-onboarded players to /onboarding itself.
  if (next && stripNextLocale(next).startsWith("/invite/")) {
    return NextResponse.redirect(`${origin}${localizeNextPath(next, locale)}`);
  }

  // First login: force the onboarding chooser regardless of `next`. The
  // chooser lets the player pick between the self-eval quiz and importing
  // their existing rating from Liga Tennisa.
  if (!profile?.onboarding_completed_at) {
    return NextResponse.redirect(`${origin}/${locale}/onboarding`);
  }

  if (next && stripNextLocale(next) !== "/") {
    return NextResponse.redirect(`${origin}${localizeNextPath(next, locale)}`);
  }

  // The app shell has its own home screen; the web pages below would drop the
  // user outside of it right after signing in.
  if (request.headers.get("user-agent")?.includes("PlayTennisApp")) {
    return NextResponse.redirect(`${origin}/${locale}/m`);
  }

  if (profile.is_coach) {
    return NextResponse.redirect(`${origin}/${locale}/coach/dashboard`);
  }
  return NextResponse.redirect(`${origin}/${locale}/me/rating`);
}
