import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    // Client router cache: revisiting a recently opened screen (e.g. switching
    // between /m tabs) renders instantly from cache instead of re-fetching.
    staleTimes: {
      dynamic: 30,
      static: 60,
    },
  },
  // Next streams <title>/canonical/hreflang/robots into <body> for Googlebot by
  // default. Google ignores rel=canonical outside <head> in the raw HTML, so
  // render metadata blocking (inside <head>) for search crawlers too. The tail
  // of the regex mirrors Next's built-in HTML_LIMITED_BOT_UA_RE.
  htmlLimitedBots:
    /Googlebot|[\w-]+-Google|Google-[\w-]+|Chrome-Lighthouse|Slurp|DuckDuckBot|baiduspider|yandex|sogou|bitlybot|tumblr|vkShare|quora link preview|redditbot|ia_archiver|Bingbot|BingPreview|applebot|facebookexternalhit|facebookcatalog|Twitterbot|LinkedInBot|Slackbot|Discordbot|WhatsApp|SkypeUriPreview|Yeti|googleweblight|TelegramBot|Mail\.RU_Bot/i,
  // Apex → www so sitemap, canonical and Search Console stay on one host.
  async redirects() {
    return [
      {
        source: "/:path*",
        has: [{ type: "host", value: "playtennis.by" }],
        destination: "https://www.playtennis.by/:path*",
        permanent: true,
      },
      // Legacy public Elo list — the page-level redirect() answered 200 with a
      // meta refresh, which Search Console reports as a duplicate.
      {
        source: "/:locale(ru|en)/leaderboard",
        destination: "/:locale/players",
        permanent: true,
      },
      { source: "/leaderboard", destination: "/ru/players", permanent: true },
    ];
  },
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "**.supabase.co" },
      { protocol: "https", hostname: "lh3.googleusercontent.com" },
      // Liga Tennisa avatars (VK CDN), see lib/external-tournaments/lt-avatar.ts.
      { protocol: "https", hostname: "**.userapi.com" },
      { protocol: "https", hostname: "**.vkuserphoto.ru" },
    ],
  },
};

export default withNextIntl(nextConfig);
