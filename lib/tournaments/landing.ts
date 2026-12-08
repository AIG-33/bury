import { hasCapacity, registrationDeadlinePassed } from "./applications";
import { sortPublicTournaments, todayInMinsk, type PublicOrderRow } from "./public-order";

// =============================================================================
// «Открыта регистрация» tiles under the web landing hero: first our public
// tournaments a player can actually apply to right now — the same gates as
// decideApplication (status, deadline, capacity), in the public timeline
// order — then Liga Tennisa ones with open sign-up (it happens on
// ligatennisa.com, so those tiles link off-site).
// =============================================================================

export type OpenTournamentCandidate = PublicOrderRow & {
  registration_deadline: string | null;
  max_participants: number | null;
  participants_count: number;
};

export type OpenTournamentTile<T> = {
  tn: T;
  /** Null when the tournament has no participant cap. */
  spotsLeft: number | null;
};

export function pickOpenTournaments<T extends OpenTournamentCandidate>(
  rows: readonly T[],
  now: Date,
  limit = 6,
): Array<OpenTournamentTile<T>> {
  const today = todayInMinsk(now);
  const open = rows.filter(
    (r) =>
      r.status === "registration" &&
      (r.ends_on ?? r.starts_on) >= today &&
      !(r.registration_deadline && registrationDeadlinePassed(r.registration_deadline, now)) &&
      hasCapacity(r.participants_count, r.max_participants),
  );
  return sortPublicTournaments(open, today)
    .slice(0, limit)
    .map((tn) => ({
      tn,
      spotsLeft:
        tn.max_participants != null
          ? Math.max(0, tn.max_participants - tn.participants_count)
          : null,
    }));
}

export type LeagueTournamentCandidate = {
  name: string;
  starts_on: string;
  registration_status: string;
};

export type LandingTournamentTile<P, L> =
  | ({ kind: "pt" } & OpenTournamentTile<P>)
  | { kind: "lt"; row: L };

/** Ours first, the rest of `limit` from Liga Tennisa tournaments not started yet, soonest first. */
export function mixLandingTournaments<P, L extends LeagueTournamentCandidate>(
  ours: ReadonlyArray<OpenTournamentTile<P>>,
  league: readonly L[],
  now: Date,
  limit = 6,
): Array<LandingTournamentTile<P, L>> {
  const today = todayInMinsk(now);
  const pt = ours.slice(0, limit).map((x) => ({ kind: "pt" as const, ...x }));
  const lt = league
    .filter((r) => r.registration_status === "open" && r.starts_on >= today)
    .sort((a, b) => a.starts_on.localeCompare(b.starts_on) || a.name.localeCompare(b.name))
    .slice(0, limit - pt.length)
    .map((row) => ({ kind: "lt" as const, row }));
  return [...pt, ...lt];
}
