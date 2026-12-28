"use client";

import { useTranslations } from "next-intl";
import { localizeActionError } from "@/lib/tournaments/action-errors";
import type { SeedingMethod } from "@/lib/tournaments/schema";
import { previewFirstDraw } from "../actions";

/**
 * The question before the first draw. The numbers come from the server at that
 * moment, not from the page: the organizer often approves the last player and
 * presses the button before the page has caught up. Resolves to the seed the
 * draw must use, or null when the organizer declines or the draw is impossible.
 */
export function useFirstDrawConfirm(
  tournamentId: string,
): (kind: "bracket" | "schedule" | "groups", method?: SeedingMethod) => Promise<number | null> {
  const t = useTranslations("tournamentManage.confirm");
  const tErrors = useTranslations("tournamentsOrganized.errors");
  return async (kind, method) => {
    const r = await previewFirstDraw({ tournament_id: tournamentId, method });
    if (!r.ok) {
      alert(localizeActionError(tErrors, r.error));
      return null;
    }
    const { entries, isDoubles, pending, notified, guests, rngSeed } = r.data;
    const question = [
      t(kind),
      t(isDoubles ? "pairs" : "players", { n: entries }),
      t("notify", { n: notified }),
      guests > 0 ? t("guests", { n: guests }) : null,
      pending > 0 ? t("pending", { n: pending }) : null,
    ];
    return confirm(question.filter(Boolean).join("\n")) ? rngSeed : null;
  };
}
