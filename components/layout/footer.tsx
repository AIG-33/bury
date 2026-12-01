import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/routing";
import { TennisBall } from "@/components/icons/tennis-ball";
import { TelegramIcon } from "@/components/icons/telegram";
import { InstagramIcon } from "@/components/icons/instagram";
import { StoreBadges } from "./store-badges";
import { HideInNativeApp } from "./hide-in-native-app";
import { telegramBotUrl } from "@/lib/telegram/bot-link";
import { INSTAGRAM_URL } from "@/lib/social-links";

type Props = { authed: boolean };

/**
 * Compact, logically-grouped footer.
 *
 * Layout (desktop): brand + tagline | Discover | Catalog | Install/help
 * Layout (mobile):  stacked. The "get the app" affordance is the two store
 * badges (App Store / Google Play) next to the copyright — the floating
 * prompt mounted in the root layout handles discoverability for first-time
 * mobile visitors.
 *
 * Reserves bottom safe-area for the mobile bottom tab bar.
 */
export async function Footer({ authed }: Props) {
  const t = await getTranslations("footer");
  const year = new Date().getFullYear();
  const botUrl = telegramBotUrl();

  return (
    <footer className="pb-mobile-nav mt-16 border-t border-ink-100/80 bg-white/70 backdrop-blur-md">
      <div className="page-shell !py-10 md:!py-12">
        <div className="grid gap-10 md:grid-cols-12 md:gap-8">
          <div className="md:col-span-5">
            <Link href="/" className="group inline-flex items-center gap-3">
              <span className="relative inline-flex h-11 w-11 items-center justify-center">
                <span
                  aria-hidden
                  className="absolute inset-0 rounded-full bg-grass-100/0 blur-md transition-colors duration-500 group-hover:bg-grass-200/60"
                />
                <TennisBall className="ease-followthrough relative h-10 w-10 text-ball-500 drop-shadow-[0_2px_8px_rgba(31,138,76,0.3)] transition-transform duration-700 group-hover:rotate-[360deg]" />
              </span>
              <span className="font-display text-[22px] font-extrabold tracking-tight text-grass-900">
                PlayTennis.by
              </span>
            </Link>
            <p className="mt-4 max-w-md text-sm leading-relaxed text-ink-600">{t("tagline")}</p>
            <p className="mt-4 max-w-md text-sm leading-relaxed text-ink-600">
              {t("contact.body")}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
              {botUrl && (
                <a
                  href={botUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 text-sm font-medium text-[#229ED9] transition-colors hover:text-[#1d8bc0]"
                >
                  <TelegramIcon className="h-4 w-4" />
                  {t("telegram.link_label")}
                </a>
              )}
              <a
                href={INSTAGRAM_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 text-sm font-medium text-[#E1306C] transition-colors hover:text-[#c02458]"
              >
                <InstagramIcon className="h-4 w-4" />
                {t("instagram.link_label")}
              </a>
            </div>
          </div>

          <FooterColumn title={t("groups.play")}>
            <FooterLink href="/matches">{t("links.matches")}</FooterLink>
            <FooterLink href="/tournaments">{t("links.tournaments")}</FooterLink>
            <FooterLink href="/coaches">{t("links.coaches")}</FooterLink>
            <FooterLink href="/clubs">{t("links.clubs")}</FooterLink>
            {authed ? <FooterLink href="/open-matches">{t("links.sparrings")}</FooterLink> : null}
          </FooterColumn>

          <FooterColumn title={t("groups.browse")}>
            <FooterLink href="/venues">{t("links.venues")}</FooterLink>
            <FooterLink href="/players">{t("links.players")}</FooterLink>
            <FooterLink href="/leaderboard">{t("links.leaderboard")}</FooterLink>
          </FooterColumn>

          <FooterColumn title={t("groups.account")}>
            <FooterLink href="/help">{t("links.help")}</FooterLink>
            <FooterLink href="/support">{t("links.support")}</FooterLink>
            <FooterLink href="/privacy">{t("links.privacy")}</FooterLink>
            {authed ? (
              <FooterLink href="/me/profile">{t("links.profile")}</FooterLink>
            ) : (
              <FooterLink href="/login">{t("links.login")}</FooterLink>
            )}
          </FooterColumn>
        </div>

        <div className="mt-10 flex flex-col items-start justify-between gap-3 border-t border-ink-100/80 pt-5 text-[11px] uppercase tracking-[0.16em] text-ink-500 md:flex-row md:items-center">
          <span>© {year} PlayTennis</span>

          <HideInNativeApp>
            <div className="flex flex-wrap items-center gap-3 normal-case tracking-normal">
              <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-400">
                {t("install.title_short")}
              </span>
              <StoreBadges
                size="sm"
                labels={{
                  apple_top: t("install.badge_apple_top"),
                  google_top: t("install.badge_google_top"),
                  aria_apple: t("install.aria_apple"),
                  aria_google: t("install.aria_google"),
                }}
              />
            </div>
          </HideInNativeApp>

          <span>v1.0 · MVP</span>
        </div>
      </div>
    </footer>
  );
}

function FooterColumn({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="md:col-span-2">
      <h4 className="mb-3 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-500">
        {title}
      </h4>
      <ul className="space-y-2 text-sm">{children}</ul>
    </div>
  );
}

function FooterLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <li>
      <Link
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        href={href as any}
        className="text-ink-700 transition-colors hover:text-grass-700"
      >
        {children}
      </Link>
    </li>
  );
}
