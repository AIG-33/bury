"use client";

import { useTranslations } from "next-intl";
import { Link } from "@/i18n/routing";
import { motion } from "framer-motion";
import { ArrowRight, Swords, Trophy } from "lucide-react";

type Props = {
  primaryCtaHref: string;
  primaryCtaLabel: string;
  /** Public tournaments currently in progress — drives the pulsing badge. */
  liveCount: number;
};

const EASE = [0.22, 1, 0.36, 1] as const;

// Dark hero per redesign spec §4.1: brand gradient + lime corner glow,
// slogan, lime + glass CTAs, pulsing "live now" badge.
// Motion is transform-only: SSR HTML must not carry opacity:0, otherwise the
// <h1> is invisible to crawlers and LCP waits for hydration.
export function LandingHero({ primaryCtaHref, primaryCtaLabel, liveCount }: Props) {
  const t = useTranslations("landing.hero");
  return (
    <section className="page-shell !pb-0 !pt-4 md:!pt-6">
      <motion.div
        className="hero-dark px-5 py-10 sm:px-8 md:px-12 md:py-14"
        initial={{ y: 10 }}
        animate={{ y: 0 }}
        transition={{ duration: 0.5, ease: EASE }}
      >
        <div className="relative">
          <div className="flex flex-wrap items-center gap-2">
            <span className="label-eyebrow-dark">{t("eyebrow")}</span>
            {liveCount > 0 && (
              <span className="glass-on-dark inline-flex h-7 items-center gap-2 rounded-full px-3 text-[11.5px] font-bold text-ball-300">
                <span className="pulse-dot" />
                {t("live_badge", { n: liveCount })}
              </span>
            )}
          </div>

          <h1
            className="mt-5 max-w-3xl font-display font-extrabold leading-[1.08] text-white"
            style={{ fontSize: "clamp(30px, 4.4vw, 44px)", letterSpacing: "-1px" }}
          >
            <span className="block">{t("title_line_1")}</span>
            <span className="block">{t("title_line_2")}</span>
            <span className="block text-ball-400">{t("title_line_3")}</span>
          </h1>

          <p className="mt-4 max-w-xl text-sm leading-relaxed text-white/75 md:text-base">
            {t("subtitle")}
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            <Link href={primaryCtaHref} className="btn btn-lg btn-accent group w-full sm:w-auto">
              <span>{primaryCtaLabel}</span>
              <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" />
            </Link>
            <Link
              href="/tournaments"
              className="btn btn-lg glass-on-dark w-full font-bold hover:-translate-y-0.5 hover:bg-white/15 sm:w-auto"
            >
              <Trophy className="h-4 w-4 text-ball-400" />
              {t("cta_secondary")}
            </Link>
            <Link
              href="/matches"
              className="btn btn-lg glass-on-dark w-full font-bold hover:-translate-y-0.5 hover:bg-white/15 sm:w-auto"
            >
              <Swords className="h-4 w-4 text-ball-400" />
              {t("cta_matches")}
            </Link>
          </div>
        </div>
      </motion.div>
    </section>
  );
}
