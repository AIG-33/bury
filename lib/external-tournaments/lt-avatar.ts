import { z } from "zod";

// =============================================================================
// Liga Tennisa avatars. The player's page JSON carries `player.avatar` — a
// photo on VK's CDN (rarely on ligatennisa.com itself). We keep only that URL
// and show the image straight from there; nothing else of `player` is read.
// =============================================================================

const MAX_URL_LENGTH = 2048;

/** Hosts we hotlink from: VK's photo CDN and the league itself. */
const ALLOWED_HOST = /(^|\.)(userapi\.com|vkuserphoto\.ru|vk\.com|vk\.me|ligatennisa\.com)$/iu;

/** https URL on an allowed host, without credentials — else null. */
export function safeLtAvatarUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value || value.length > MAX_URL_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  if (!ALLOWED_HOST.test(url.hostname)) return null;
  return url.toString();
}

const LtPlayerAvatar = z.object({
  pageProps: z.object({ player: z.object({ avatar: z.unknown() }).passthrough() }),
});

/**
 * `/_next/data/{buildId}/players/{id}.json` → the avatar URL, null when the
 * player has none (or an unusable one), undefined when the page shape is
 * unknown (keep whatever we stored).
 */
export function parseLtPlayerAvatar(json: unknown): string | null | undefined {
  const parsed = LtPlayerAvatar.safeParse(json);
  if (!parsed.success) return undefined;
  return safeLtAvatarUrl(parsed.data.pageProps.player.avatar);
}

const VK_CDN = /(^|\.)(userapi\.com|vkuserphoto\.ru)$/iu;

/** Next's default image widths (images.imageSizes + deviceSizes). */
const OPTIMIZER_WIDTHS = [32, 48, 64, 96, 128, 256, 384, 640, 750, 828, 1080];

/**
 * A lighter variant of a VK photo for a `cssPx`-wide slot (originals are up
 * to 2160 px, ~1 MB). VK's `/s/v1/` URLs list their pre-rendered widths in
 * `as=` and serve the one named by `cs=` (not covered by the signature): the
 * smallest width covering 2× the slot is picked. Signed `impg` links can't be
 * resized upstream, so they go through Next's image optimizer (remotePatterns
 * in next.config.mjs). Any other URL is returned as is.
 */
export function avatarSrc(url: string, cssPx: number): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  if (u.protocol !== "https:" || !VK_CDN.test(u.hostname)) return url;
  const target = Math.ceil(cssPx * 2);
  if (!u.pathname.startsWith("/s/v1/")) {
    const w = OPTIMIZER_WIDTHS.find((n) => n >= target) ?? OPTIMIZER_WIDTHS.at(-1);
    return `/_next/image?url=${encodeURIComponent(url)}&w=${w}&q=75`;
  }
  const widths = (u.searchParams.get("as") ?? "")
    .split(",")
    .map((s) => Number.parseInt(s.split("x")[0] ?? "", 10))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
  if (widths.length === 0) return url;
  const width = widths.find((w) => w >= target) ?? widths[widths.length - 1];
  const cs = `cs=${width}x0`;
  return /[?&]cs=[^&#]*/u.test(url)
    ? url.replace(/([?&])cs=[^&#]*/u, `$1${cs}`)
    : `${url}${u.search ? "&" : "?"}${cs}`;
}
