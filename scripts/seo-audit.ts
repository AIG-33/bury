/**
 * Production SEO audit: walks sitemap.xml and checks every URL is
 * 200 + indexable + self-canonical + has hreflang ru/en/x-default and is not
 * blocked by robots.txt. Optionally follows internal links found on those
 * pages and reports links that lead to 404 / 5xx / redirects / noindex /
 * robots-blocked targets (the usual sources of Search Console "not indexed").
 *
 *   node scripts/seo-audit.ts                       # sitemap only
 *   node scripts/seo-audit.ts --links               # + internal links
 *   node scripts/seo-audit.ts --urls gsc-urls.txt   # + extra URL list
 *   SEO_AUDIT_BASE=https://preview.vercel.app node scripts/seo-audit.ts
 *
 * Exits 1 when any sitemap URL fails a check.
 */
import { readFileSync } from "node:fs";

const BASE = (process.env.SEO_AUDIT_BASE ?? "https://www.playtennis.by").replace(/\/$/, "");
const CANONICAL_HOST = "https://www.playtennis.by";
const UA = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
const CONCURRENCY = 8;

type PageCheck = {
  url: string;
  status: number;
  location: string | null;
  noindex: boolean;
  canonical: string | null;
  hreflang: Record<string, string>;
  links: string[];
  headMetadata: boolean;
  error?: string;
};

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function decode(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'");
}

function attr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\s${name}=("([^"]*)"|'([^']*)')`, "i"));
  return m ? decode(m[2] ?? m[3] ?? "") : null;
}

function toCanonicalHost(url: string): string {
  return url.startsWith(BASE) ? CANONICAL_HOST + url.slice(BASE.length) : url;
}

function toBase(url: string): string {
  return url.startsWith(CANONICAL_HOST) ? BASE + url.slice(CANONICAL_HOST.length) : url;
}

/**
 * Next.js may stream metadata into <body> for some user agents; Google only
 * trusts canonical/hreflang/robots from <head>, so tags are read from the
 * whole document and `headMetadata` records whether canonical sat in <head>.
 */
function parseHtml(html: string, pageUrl: string): Omit<PageCheck, "url" | "status" | "location"> {
  const headEnd = html.indexOf("</head>");
  const head = headEnd > 0 ? html.slice(0, headEnd) : "";
  const headMetadata =
    /<link\s[^>]*rel="canonical"/i.test(head) ||
    /<meta\s[^>]*name="robots"[^>]*noindex/i.test(head);
  let noindex = false;
  for (const tag of html.match(/<meta\s[^>]*>/gi) ?? []) {
    const name = attr(tag, "name")?.toLowerCase();
    if (name === "robots" || name === "googlebot") {
      if (/noindex/i.test(attr(tag, "content") ?? "")) noindex = true;
    }
  }
  let canonical: string | null = null;
  const hreflang: Record<string, string> = {};
  for (const tag of html.match(/<link\s[^>]*>/gi) ?? []) {
    const rel = attr(tag, "rel")?.toLowerCase();
    const href = attr(tag, "href");
    if (!href) continue;
    if (rel === "canonical") canonical = new URL(href, pageUrl).toString();
    if (rel === "alternate") {
      const lang = attr(tag, "hreflang");
      if (lang) hreflang[lang] = new URL(href, pageUrl).toString();
    }
  }
  const links = new Set<string>();
  for (const m of html.matchAll(/<a\s[^>]*href=("([^"]*)"|'([^']*)')/gi)) {
    const raw = decode(m[2] ?? m[3] ?? "");
    if (!raw || raw.startsWith("#") || /^(mailto|tel|javascript):/i.test(raw)) continue;
    try {
      const u = new URL(raw, pageUrl);
      if (u.origin !== new URL(BASE).origin && u.origin !== CANONICAL_HOST) continue;
      u.hash = "";
      links.add(toCanonicalHost(u.toString()));
    } catch {
      // ignore malformed hrefs
    }
  }
  return { noindex, canonical, hreflang, links: [...links], headMetadata };
}

async function check(url: string): Promise<PageCheck> {
  const target = toBase(url);
  try {
    const res = await fetch(target, {
      redirect: "manual",
      headers: { "user-agent": UA, "accept-language": "ru,en;q=0.8" },
    });
    const xRobots = res.headers.get("x-robots-tag") ?? "";
    const base: PageCheck = {
      url,
      status: res.status,
      location: res.headers.get("location"),
      noindex: /noindex/i.test(xRobots),
      canonical: null,
      hreflang: {},
      links: [],
      headMetadata: true,
    };
    if (res.status !== 200 || !(res.headers.get("content-type") ?? "").includes("text/html")) {
      await res.body?.cancel();
      return base;
    }
    const parsed = parseHtml(await res.text(), target);
    return {
      ...base,
      ...parsed,
      noindex: base.noindex || parsed.noindex,
      canonical: parsed.canonical ? toCanonicalHost(parsed.canonical) : null,
      hreflang: Object.fromEntries(
        Object.entries(parsed.hreflang).map(([k, v]) => [k, toCanonicalHost(v)]),
      ),
    };
  } catch (err) {
    return {
      url,
      status: 0,
      location: null,
      noindex: false,
      canonical: null,
      hreflang: {},
      links: [],
      headMetadata: true,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function pool<T, R>(items: T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

/** Google robots.txt matching: longest matching rule wins, Allow wins ties. */
function robotsMatcher(txt: string): (path: string) => boolean {
  const rules: Array<{ allow: boolean; re: RegExp; len: number }> = [];
  let applies = false;
  for (const line of txt.split("\n")) {
    const [rawKey, ...rest] = line.split(":");
    const key = rawKey.trim().toLowerCase();
    const value = rest.join(":").trim();
    if (key === "user-agent") applies = value === "*" || /googlebot/i.test(value);
    else if (applies && (key === "allow" || key === "disallow") && value) {
      const anchored = value.endsWith("$");
      const body = (anchored ? value.slice(0, -1) : value)
        .split("*")
        .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join(".*");
      rules.push({
        allow: key === "allow",
        re: new RegExp(`^${body}${anchored ? "$" : ""}`),
        len: value.length,
      });
    }
  }
  return (path: string) => {
    let best: { allow: boolean; len: number } | null = null;
    for (const r of rules) {
      if (!r.re.test(path)) continue;
      if (!best || r.len > best.len || (r.len === best.len && r.allow)) best = r;
    }
    return best ? !best.allow : false;
  };
}

function describe(c: PageCheck, blocked: boolean): string {
  if (c.error) return `ERROR ${c.error}`;
  if (blocked) return "robots.txt";
  if (c.status >= 300 && c.status < 400) return `${c.status} → ${c.location}`;
  if (c.status !== 200) return String(c.status);
  if (c.noindex) return "noindex";
  if (c.canonical && c.canonical !== c.url) return `canonical → ${c.canonical}`;
  return c.headMetadata ? "OK" : "OK (metadata outside <head>)";
}

async function main() {
  const robotsTxt = await (
    await fetch(`${BASE}/robots.txt`, { headers: { "user-agent": UA } })
  ).text();
  const isBlocked = robotsMatcher(robotsTxt);
  const pathOf = (u: string) => {
    const x = new URL(u);
    return x.pathname + x.search;
  };

  const xml = await (await fetch(`${BASE}/sitemap.xml`, { headers: { "user-agent": UA } })).text();
  const sitemapUrls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => decode(m[1]));
  console.warn(`[seo-audit] ${BASE}: ${sitemapUrls.length} URLs in sitemap`);

  const results = await pool(sitemapUrls, check);
  const failures: string[] = [];
  for (const c of results) {
    const problems: string[] = [];
    if (!c.url.startsWith(CANONICAL_HOST)) problems.push("non-canonical host in sitemap");
    if (isBlocked(pathOf(c.url))) problems.push("blocked by robots.txt");
    if (c.status !== 200)
      problems.push(`status ${c.status}${c.location ? ` → ${c.location}` : ""}`);
    if (c.error) problems.push(c.error);
    if (c.status === 200) {
      if (c.noindex) problems.push("noindex");
      if (!c.headMetadata) problems.push("canonical/robots streamed outside <head>");
      if (c.canonical !== c.url) problems.push(`canonical ${c.canonical ?? "missing"}`);
      for (const lang of ["ru", "en", "x-default"]) {
        if (!c.hreflang[lang]) problems.push(`hreflang ${lang} missing`);
      }
      const self = c.url.match(/^https:\/\/[^/]+\/(ru|en)(\/.*)?$/);
      if (self) {
        const rest = self[2] ?? "";
        if (c.hreflang.ru && c.hreflang.ru !== `${CANONICAL_HOST}/ru${rest}`)
          problems.push("hreflang ru mismatch");
        if (c.hreflang.en && c.hreflang.en !== `${CANONICAL_HOST}/en${rest}`)
          problems.push("hreflang en mismatch");
      }
    }
    if (problems.length) failures.push(`  ✗ ${c.url}\n      ${problems.join("; ")}`);
  }
  console.warn(
    `[seo-audit] sitemap: ${results.length - failures.length}/${results.length} OK, ${failures.length} failing`,
  );
  if (failures.length) console.warn(failures.join("\n"));

  if (process.argv.includes("--links")) {
    const inSitemap = new Set(sitemapUrls);
    const linkSources = new Map<string, string>();
    for (const c of results) {
      for (const l of c.links)
        if (!inSitemap.has(l) && !linkSources.has(l)) linkSources.set(l, c.url);
    }
    const linkTargets = [...linkSources.keys()];
    const linkResults = await pool(linkTargets, (u) =>
      isBlocked(pathOf(u)) ? Promise.resolve<PageCheck | null>(null) : check(u),
    );
    const groups = new Map<string, string[]>();
    linkTargets.forEach((u, i) => {
      const r = linkResults[i];
      const kind = r ? describe(r, false) : "robots.txt";
      const key = kind.startsWith("OK")
        ? `${kind} — indexable, not in sitemap`
        : kind.replace(/ → .*/, "").replace(/^canonical$/, "canonical elsewhere");
      const list = groups.get(key) ?? [];
      list.push(`${u}  [${kind}]  ← ${linkSources.get(u)}`);
      groups.set(key, list);
    });
    console.warn(`[seo-audit] internal links not in sitemap: ${linkTargets.length}`);
    const limit = process.argv.includes("--verbose") ? Infinity : 15;
    for (const [k, list] of [...groups.entries()].sort()) {
      console.warn(`  ${k}: ${list.length}`);
      for (const line of list.slice(0, limit)) console.warn(`    ${line}`);
      if (list.length > limit) console.warn(`    … +${list.length - limit}`);
    }
  }

  const urlsFile = arg("--urls");
  if (urlsFile) {
    const extra = readFileSync(urlsFile, "utf8")
      .split(/\r?\n/)
      .map((s) => s.split(",")[0].replace(/^"|"$/g, "").trim())
      .filter((s) => s.startsWith("http"));
    const extraResults = await pool(extra, check);
    console.warn(`[seo-audit] extra URLs: ${extra.length}`);
    extraResults.forEach((r) =>
      console.warn(`  ${r.url}  [${describe(r, isBlocked(pathOf(r.url)))}]`),
    );
  }

  if (failures.length) process.exit(1);
}

main().catch((err: unknown) => {
  console.error("[seo-audit] failed", err instanceof Error ? err.message : err);
  process.exit(1);
});
