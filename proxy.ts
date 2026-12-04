import { NextResponse, type NextRequest } from "next/server";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import createIntlMiddleware from "next-intl/middleware";
import { routing } from "./i18n/routing";

// Next.js 16 calls this file `proxy.ts` (renamed from `middleware.ts`).
// We chain two responsibilities:
//   1. Supabase session refresh — reads the current cookies, runs
//      `supabase.auth.getUser()` so expired access tokens get a refresh
//      round-trip, and writes the (possibly rotated) cookies back onto the
//      response. Without this the SSR client stays stuck with a stale token
//      after ~1 h and pages start seeing `null` users.
//   2. next-intl locale routing — adds the `/ru` or `/en` prefix and resolves
//      the request locale for getTranslations/setRequestLocale.
//
// Order: we let next-intl decide on the response first (it may issue a
// redirect for `/` → `/ru`), then we attach Supabase cookies onto whatever
// response we got. Both rewrites and redirects carry cookies just fine.

const intlMiddleware = createIntlMiddleware(routing);

/**
 * The Capacitor shell appends "PlayTennisApp" to the WebView user-agent
 * (capacitor.config.ts → appendUserAgent). When the store app opens the site
 * root, send it to the mobile UI (`/[locale]/m`) instead of the web landing.
 * Deep links to inner pages are left untouched so shared URLs still work.
 */
function nativeAppRedirect(request: NextRequest): NextResponse | null {
  const ua = request.headers.get("user-agent") ?? "";
  if (!ua.includes("PlayTennisApp")) return null;

  const { pathname } = request.nextUrl;
  const rootMatch = pathname.match(/^\/(ru|en)\/?$/);
  if (pathname !== "/" && !rootMatch) return null;

  const locale = rootMatch?.[1] ?? routing.defaultLocale;
  const url = request.nextUrl.clone();
  url.pathname = `/${locale}/m`;
  return NextResponse.redirect(url);
}

/**
 * next-intl issues temporary redirects for `/` → `/{locale}`. Upgrade the
 * bare-root case to 308 so Search Console consolidates ranking signals on
 * the canonical locale URL (and stops flagging www root as a soft redirect).
 */
function upgradeRootLocaleRedirect(request: NextRequest, response: NextResponse): NextResponse {
  if (response.status !== 307 && response.status !== 302) return response;
  if (request.nextUrl.pathname !== "/") return response;
  const location = response.headers.get("location");
  if (!location) return response;

  const upgraded = NextResponse.redirect(new URL(location, request.url), 308);
  response.cookies.getAll().forEach((cookie) => {
    upgraded.cookies.set(cookie.name, cookie.value);
  });
  return upgraded;
}

const TOURNAMENT_PATH = /^\/(ru|en)\/(m\/)?tournaments\/(lt\/)?([^/]+)\/?$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const LT_ID = /^\d{1,10}$/u;

/**
 * Tournament pages (ours and Liga Tennisa, web and /m) decide 404 vs login
 * here, before rendering: /m pages stream behind loading.tsx, so notFound()
 * or redirect() thrown in the page would arrive with HTTP 200 already sent.
 * RLS hides non-public tournaments from guests, hence the service-role probe.
 *   - malformed id or no such tournament → render the 404 route (status 404)
 *   - exists but not public, guest       → 307 to login, `next` keeps locale
 *   - anything else (or probe failed)     → the page handles it
 */
async function tournamentGate(request: NextRequest, authed: boolean): Promise<NextResponse | null> {
  const match = request.nextUrl.pathname.match(TOURNAMENT_PATH);
  if (!match) return null;
  const [, locale, , lt, id] = match;
  if (!lt && id === "lt") return null;
  const notFound = () =>
    NextResponse.rewrite(new URL(`/${locale}/tournaments/not-found`, request.url));
  if (!(lt ? LT_ID : UUID).test(id)) return notFound();

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const query = lt
    ? `external_tournaments?select=id&source=eq.liga_tennisa&external_id=eq.${id}`
    : `tournaments?select=privacy&id=eq.${id}`;
  try {
    const res = await fetch(`${url}/rest/v1/${query}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const rows = (await res.json()) as unknown;
    if (!Array.isArray(rows)) return null;
    if (rows.length === 0) return notFound();
    const privacy = (rows[0] as { privacy?: unknown }).privacy;
    if (!lt && privacy !== "public" && !authed) {
      const login = new URL(`/${locale}/login`, request.url);
      login.searchParams.set("next", `${request.nextUrl.pathname}${request.nextUrl.search}`);
      return NextResponse.redirect(login);
    }
  } catch (error) {
    console.warn("[proxy] tournament gate skipped", {
      id,
      message: error instanceof Error ? error.message : String(error),
    });
  }
  return null;
}

const LT_PLAYER_PATH = /^\/(ru|en)\/(m\/)?players\/lt\/([^/]+)\/?$/u;

/**
 * Our mirror cards of Liga Tennisa players (web and /m), same reasoning as
 * tournamentGate: unknown id → real 404; a player who linked a PlayTennis
 * account → 307 to that profile (the card would duplicate it).
 */
async function ltPlayerGate(request: NextRequest): Promise<NextResponse | null> {
  const match = request.nextUrl.pathname.match(LT_PLAYER_PATH);
  if (!match) return null;
  const [, locale, , id] = match;
  const notFound = () =>
    NextResponse.rewrite(new URL(`/${locale}/players/lt/not-found`, request.url));
  if (id === "not-found") return null;
  if (!LT_ID.test(id)) return notFound();

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const get = async (query: string): Promise<unknown[] | null> => {
    const res = await fetch(`${url}/rest/v1/${query}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const rows = (await res.json()) as unknown;
    return Array.isArray(rows) ? rows : null;
  };
  try {
    const [player, link] = await Promise.all([
      get(`external_players?select=id&source=eq.liga_tennisa&external_id=eq.${id}`),
      get(`external_ratings?select=player_id&source=eq.liga_tennisa&external_id=eq.${id}`),
    ]);
    if (!player) return null;
    if (player.length === 0) return notFound();
    const ours = (link?.[0] as { player_id?: unknown } | undefined)?.player_id;
    if (typeof ours === "string" && UUID.test(ours)) {
      return NextResponse.redirect(new URL(`/${locale}/players/${ours}`, request.url));
    }
  } catch (error) {
    console.warn("[proxy] lt player gate skipped", {
      id,
      message: error instanceof Error ? error.message : String(error),
    });
  }
  return null;
}

export default async function proxy(request: NextRequest) {
  const response = upgradeRootLocaleRedirect(
    request,
    nativeAppRedirect(request) ?? intlMiddleware(request),
  );

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookiesToSet: { name: string; value: string; options: CookieOptions }[]) => {
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
          });
        },
      },
    },
  );

  // IMPORTANT: do not remove. `getUser()` triggers the refresh-token flow
  // when the access token is close to expiry; the rotated cookies are then
  // flushed onto `response` via `setAll` above.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const gated = (await tournamentGate(request, Boolean(user))) ?? (await ltPlayerGate(request));
  if (gated) {
    response.cookies.getAll().forEach((cookie) => gated.cookies.set(cookie));
    return gated;
  }

  return response;
}

export const config = {
  // Skip the proxy for API routes, Next.js internals, Vercel internals, and
  // any path that looks like a static asset (contains a `.`). API routes
  // create their own Supabase server client per request, so they don't need
  // session refresh in the proxy.
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
