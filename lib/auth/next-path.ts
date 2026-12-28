import { routing } from "@/i18n/routing";

const LOCALE_PREFIX = new RegExp(`^/(${routing.locales.join("|")})(?=[/?#]|$)`);

/**
 * Post-auth `next` target as a same-origin path with a locale: an explicit
 * locale prefix (`/ru/tournaments/…`) wins, a locale-less path
 * (`/invite/…`) gets `locale`. Anything that is not a plain path
 * (`//host`, `/\host`, `https://…`) collapses to the locale root.
 */
export function localizeNextPath(next: string | null | undefined, locale: string): string {
  const raw = (next ?? "").trim();
  const path = raw.startsWith("/") ? raw : `/${raw}`;
  if (/^\/[/\\]/u.test(path) || /^\/?[a-z][a-z0-9+.-]*:/iu.test(raw)) return `/${locale}`;
  if (LOCALE_PREFIX.test(path)) return path;
  return path === "/" ? `/${locale}` : `/${locale}${path}`;
}

/** `next` without its locale prefix, for route checks like `/invite/…`. */
export function stripNextLocale(next: string): string {
  return next.replace(LOCALE_PREFIX, "") || "/";
}

// Screens that only make sense while signing in: returning there would loop.
const AUTH_SCREEN = /^\/(?:login|onboarding)(?=[/?#]|$)/u;

/**
 * The validated page to return to after auth, or null when `next` is absent,
 * off-site, the site root, or one of the sign-in screens themselves.
 */
export function nextTarget(
  next: string | readonly string[] | null | undefined,
  locale: string,
): string | null {
  const raw = typeof next === "string" ? next : next?.[0];
  if (!raw) return null;
  const path = localizeNextPath(raw, locale);
  const bare = stripNextLocale(path);
  if (/^\/?(?:[?#]|$)/u.test(bare) || AUTH_SCREEN.test(bare)) return null;
  return path;
}

/** `path` carrying a validated target along, or `path` unchanged without one. */
export function withNext(path: string, target: string | null): string {
  if (!target) return path;
  return `${path}${path.includes("?") ? "&" : "?"}next=${encodeURIComponent(target)}`;
}

/**
 * Where a freshly signed-in user goes. Shared by the password, OAuth and
 * email-confirmation routes so a new player gets the same path in all three:
 * onboarding first, then back to the page they came from.
 */
export function postAuthPath({
  next,
  locale,
  onboarded,
  isCoach,
  appShell = false,
}: {
  next: string | null | undefined;
  locale: string;
  onboarded: boolean;
  isCoach: boolean;
  appShell?: boolean;
}): string {
  const target = nextTarget(next, locale);
  // A recovery session must reach the new-password form, and the invite page
  // accepts the invitation before forwarding to onboarding itself.
  if (target && /^\/(?:auth|invite)\//u.test(stripNextLocale(target))) return target;
  if (!onboarded) return withNext(`/${locale}/onboarding`, target);
  if (target) return target;
  if (appShell) return `/${locale}/m`;
  return isCoach ? `/${locale}/coach/dashboard` : `/${locale}/me/rating`;
}
