import { routing } from "@/i18n/routing";

const LOCALE_PREFIX = new RegExp(`^/(${routing.locales.join("|")})(?=/|$)`);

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
