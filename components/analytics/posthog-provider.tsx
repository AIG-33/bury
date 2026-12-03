"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { initPostHog, trackPageview } from "@/lib/analytics/posthog-client";

/**
 * Mount-once tracker that initialises PostHog and emits a `$pageview` on
 * every client-side route change. No-op when `NEXT_PUBLIC_POSTHOG_KEY` is
 * unset, so dev/CI without analytics keys keeps working unchanged.
 *
 * Renders nothing and must sit in its own `<Suspense>` (it reads
 * `useSearchParams`). Never wrap page content with that boundary: it lets the
 * 200 status flush before a page calls `notFound()`, turning real 404s into
 * soft 404s for search engines.
 */
export function PostHogProvider() {
  const pathname = usePathname();
  const search = useSearchParams();

  useEffect(() => {
    initPostHog();
  }, []);

  useEffect(() => {
    if (!pathname) return;
    const qs = search?.toString();
    trackPageview(qs ? `${pathname}?${qs}` : pathname);
  }, [pathname, search]);

  return null;
}
