"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Globe2, Loader2, Lock, Users } from "lucide-react";
import { setTournamentPrivacy } from "../actions";
import { localizeActionError } from "@/lib/tournaments/action-errors";
import { PRIVACY_OPTIONS, type Privacy } from "@/lib/tournaments/schema";

const ICON = { club: Lock, club_members: Users, public: Globe2 } as const;

/** «Кто видит турнир»: switches visibility without opening the edit form. */
export function PrivacyControl({
  tournamentId,
  privacy,
  clubName,
}: {
  tournamentId: string;
  privacy: Privacy;
  /** The tournament's club, or null: «Только члены клуба» needs one. */
  clubName: string | null;
}) {
  const router = useRouter();
  const t = useTranslations("tournamentsOrganized");
  const tErrors = useTranslations("tournamentsOrganized.errors");
  const [pending, startT] = useTransition();
  const [target, setTarget] = useState<Privacy | null>(null);
  const [error, setError] = useState<string | null>(null);

  function choose(next: Privacy) {
    if (next === privacy) return;
    setError(null);
    setTarget(next);
    startT(async () => {
      const r = await setTournamentPrivacy(tournamentId, next);
      if (!r.ok) setError(localizeActionError(tErrors, r.error));
      else router.refresh();
    });
  }

  return (
    <section className="rounded-xl2 border border-ink-100 bg-white p-4 shadow-card">
      <p className="font-display text-sm font-semibold text-ink-900">
        {t("privacy_control.title")}
      </p>
      <div
        role="radiogroup"
        aria-label={t("privacy_control.title")}
        className="mt-3 grid gap-2 sm:grid-cols-3"
      >
        {PRIVACY_OPTIONS.map((option) => {
          const Icon = ICON[option];
          const selected = option === privacy;
          const needsClub = option === "club_members" && !clubName;
          return (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={pending || needsClub}
              onClick={() => choose(option)}
              className={
                "rounded-xl border p-3 text-left transition disabled:cursor-not-allowed " +
                (selected
                  ? "border-grass-500 bg-grass-50"
                  : "border-ink-200 bg-white hover:bg-ink-50 disabled:opacity-60")
              }
            >
              <span className="flex items-center gap-1.5 text-sm font-semibold text-ink-900">
                {pending && target === option ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                ) : (
                  <Icon className="h-4 w-4 shrink-0 text-grass-700" />
                )}
                {t(`privacy.${option}`)}
              </span>
              <span className="mt-1 block text-xs text-ink-600">
                {needsClub
                  ? t("privacy_control.needs_club")
                  : option === "club_members"
                    ? t("privacy_control.club_members_hint", { club: clubName ?? "" })
                    : t(`privacy_control.${option}_hint`)}
              </span>
            </button>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-xs text-clay-700">
          {error}
        </p>
      )}
    </section>
  );
}
