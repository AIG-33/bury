import { z } from "zod";

/**
 * Guest participants (docs/guest-participants.md): a `profiles` row with
 * `is_guest = true` and no auth account, created by an organizer through the
 * `add_tournament_guest` RPC. Pure helpers + input schemas live here.
 */

const NamePart = z.string().trim().max(60);

export const AddGuestSchema = z
  .object({
    tournament_id: z.string().uuid(),
    first_name: NamePart,
    last_name: NamePart,
    external_player_id: z.string().uuid().nullable().default(null),
  })
  .refine((v) => v.first_name.length > 0 || v.last_name.length > 0, {
    message: "name_required",
    path: ["first_name"],
  });
export type AddGuestInput = z.infer<typeof AddGuestSchema>;

export const MergeGuestSchema = z.object({
  tournament_id: z.string().uuid(),
  guest_id: z.string().uuid(),
  target_id: z.string().uuid(),
});

export const LtPlayerSearchSchema = z.object({
  tournament_id: z.string().uuid(),
  query: z.string().trim().min(2).max(60),
});

/** Error codes raised by the guest RPCs (`raise exception '<code>'`). */
export const GUEST_RPC_ERRORS = [
  "not_authenticated",
  "not_owner",
  "tournament_not_found",
  "tournament_locked",
  "tournament_full",
  "already_registered",
  "invalid",
  "lt_player_not_found",
  "guest_lt_has_account",
  "guest_doubles_unsupported",
  "guest_not_found",
  "merge_target_not_found",
  "guest_merge_conflict",
] as const;
export type GuestRpcError = (typeof GUEST_RPC_ERRORS)[number];

/** Map a Postgres/PostgREST error message onto a stable guest error code. */
export function guestRpcErrorCode(message: string | null | undefined): GuestRpcError | "unknown" {
  const m = (message ?? "").trim();
  return (GUEST_RPC_ERRORS as readonly string[]).includes(m) ? (m as GuestRpcError) : "unknown";
}

/** "Антон Кондус" → first "Антон", last "Кондус" (LT names are "First Last"). */
export function splitGuestName(full: string): { first_name: string; last_name: string } {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { first_name: "", last_name: "" };
  if (parts.length === 1) return { first_name: parts[0]!, last_name: "" };
  return { first_name: parts[0]!, last_name: parts.slice(1).join(" ") };
}

/** Escape `%`, `_` and `\` so user input is matched literally by ILIKE. */
export function ilikeContains(query: string): string {
  return `%${query.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

type MatchSides = {
  p1_id: string | null;
  p2_id: string | null;
  p1_partner_id?: string | null;
  p2_partner_id?: string | null;
};

/** True when any side of the match is a guest — such matches are never rated. */
export function matchHasGuest(match: MatchSides, guestIds: ReadonlySet<string>): boolean {
  if (guestIds.size === 0) return false;
  return [match.p1_id, match.p2_id, match.p1_partner_id, match.p2_partner_id].some(
    (id) => id != null && guestIds.has(id),
  );
}

export function matchPlayerIds(match: MatchSides): string[] {
  return [match.p1_id, match.p2_id, match.p1_partner_id, match.p2_partner_id].filter(
    (id): id is string => id != null,
  );
}
