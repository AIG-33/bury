"use server";

import { scoreEntryAccess } from "@/lib/tournaments/score-access";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { notifyUser } from "@/lib/notifications/notify";
import {
  countRecipients,
  notifyNewTournamentMatches,
  planTournamentMatchNotifications,
} from "@/lib/notifications/tournament-match";
import {
  TournamentSaveSchema,
  PRIVACY_OPTIONS,
  visibilityNeedsClub,
  ScoreFormSchema,
  ResetScoreSchema,
  AddParticipantSchema,
  GenerateGroupsSchema,
  GenerateGroupsManualSchema,
  CloseGroupsSchema,
  MoveToGroupSchema,
  AddParticipantToGroupSchema,
  WithdrawParticipantSchema,
  TournamentAdminSchema,
  EditPlayoffSlotSchema,
  ToggleThirdPlaceSchema,
  LADDER_LOCKED_SETTINGS,
  formatSpecificColumns,
  type TournamentFormat,
  type TournamentStatus,
  type TournamentDiscipline,
  SEEDING_METHODS,
  type SeedingMethod,
  type Privacy,
  type ApplicationMode,
  type Surface,
  type MatchRules,
  type MatchStage,
} from "@/lib/tournaments/schema";
import { validatePairRegistration, pairSeedElo, composePairName } from "@/lib/tournaments/pairs";
import {
  canSetParticipantStatus,
  closedRegistrationDeadline,
  hasCapacity,
} from "@/lib/tournaments/applications";
import {
  buildMatchesForNewGroupMember,
  buildRoundRobinSchedule,
  buildSingleEliminationBracket,
  computeRoundRobinStandings,
  computeWinnerSide,
  distributeIntoGroups,
  bucketsFromManualAssignment,
  orderQualifiersForPlayoff,
  pickBestRunnersUp,
  type GroupBucket,
  type Player as DrawPlayer,
  type StandingRow,
  type GroupQualifier,
} from "@/lib/tournaments/draw";
import {
  courtLadderSettingsFromRow,
  type CourtLadderSettings,
} from "@/lib/validators/court-ladder";
import { recalcMatchElo } from "@/lib/rating/recalc";
import { recalcClubRatingsForMatch } from "@/lib/rating/club-recalc";
import { revertMatchElo, revertClubRatingsForMatch } from "@/lib/rating/revert";
import { validateScoreLoose } from "@/lib/tournaments/score-validation";
import { loadPlayerLtInfo, type PlayerLtInfo } from "@/lib/players/lt-links";
import {
  TournamentBrandingSchema,
  tournamentBrandingFromRow,
  hasBranding,
  type TournamentBranding,
} from "@/lib/validators/tournament-branding";

// =============================================================================
// Types returned to the UI
// =============================================================================

export type TournamentVenueRef = {
  id: string;
  name: string;
  city: string | null;
};

export type TournamentRow = {
  id: string;
  name: string;
  description: string | null;
  format: TournamentFormat;
  discipline: TournamentDiscipline;
  surface: Surface | null;
  starts_on: string;
  start_time: string | null;
  ends_on: string | null;
  registration_deadline: string | null;
  max_participants: number | null;
  entry_fee_byn: number | null;
  privacy: Privacy;
  application_mode: ApplicationMode;
  club_id: string | null;
  /** Loaded with the tournament's own page data only, not in lists. */
  club_name?: string | null;
  status: TournamentStatus;
  draw_method: SeedingMethod | null;
  prizes_description: string | null;
  match_rules: MatchRules;
  participants_count: number;
  pending_count: number;
  venues: TournamentVenueRef[];
  /** Public-page branding (logo, banner, colors, sponsors, …). Always a
   * well-formed object — legacy rows parse to the defaults. */
  branding: TournamentBranding;
  created_at: string;
  // Hybrid (group + playoff) fields. Null on tournaments where they don't apply.
  groups_count: number | null;
  advance_per_group: number | null;
  playoff_size: number | null;
  third_place_match: boolean;
  /** Don't show the organizer's name/avatar on the public tournament page. */
  hide_organizer: boolean;
  /** Free-form regulations text shown in the public «Регламент» section. */
  regulations_text: string | null;
  /** Public URL of the attached regulations document (PDF/DOC/DOCX). */
  regulations_file_url: string | null;
  /** court_ladder settings (null for other formats). */
  format_settings: CourtLadderSettings | null;
  /** false — matches of this tournament never move Elo. */
  is_rated: boolean;
  /** false — the current user administers this tournament as an appointed
   * co-organizer (tournament_admins), not as its owner. */
  is_owner: boolean;
};

export type GroupRow = {
  id: string;
  name: string;
  position: number;
};

export type VenueOption = {
  id: string;
  name: string;
  city: string | null;
};

export type ParticipantStatus = "pending" | "approved" | "rejected";

export type ParticipantRow = {
  id: string;
  player_id: string;
  display_name: string | null;
  avatar_url: string | null;
  /** Ladder-appropriate rating: singles Elo, or the pair's average doubles
   * Elo in a doubles tournament. */
  current_elo: number;
  /** Doubles tournaments only — the second player of the pair. */
  partner_id: string | null;
  partner_name: string | null;
  seed: number | null;
  status: ParticipantStatus;
  withdrawn: boolean;
  registered_at: string;
  group_id: string | null;
  /** Guest participant (no account) — docs/guest-participants.md. */
  is_guest: boolean;
  /** Liga Tennisa profile of a guest (null when the guest has no LT link). */
  guest_lt: { url: string; elo: number | null; elo_doubles: number | null } | null;
};

export type MatchRow = {
  id: string;
  round: number | null;
  bracket_slot: number | null;
  p1_id: string | null;
  p2_id: string | null;
  /** In a doubles tournament the names are pre-composed pair lines
   * ("Иванов / Петров") so every list/bracket renders pairs for free. */
  p1_name: string | null;
  p2_name: string | null;
  is_doubles: boolean;
  p1_partner_id: string | null;
  p2_partner_id: string | null;
  winner_side: "p1" | "p2" | null;
  outcome: string;
  sets: Array<{ p1: number; p2: number; tb_p1?: number | null; tb_p2?: number | null }> | null;
  scheduled_at: string | null;
  played_at: string | null;
  stage: MatchStage | null;
  group_id: string | null;
  created_at?: string | null;
};

export type PlayerOption = {
  id: string;
  display_name: string | null;
  /** Ladder-appropriate: doubles Elo when the tournament is doubles. */
  current_elo: number;
};

type SaveResult = { ok: true; id: string } | { ok: false; error: string };

// =============================================================================
// Auth — must be authenticated. Tournaments are no longer a coach-only feature.
// =============================================================================

async function requireUser() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false as const, error: "not_authenticated" as const };
  return { ok: true as const, supabase, userId: user.id };
}

// =============================================================================
// Management gate — owner OR appointed tournament admin (co-organizer).
// =============================================================================

async function isTournamentCoAdmin(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  tournamentId: string,
  userId: string,
): Promise<boolean> {
  const { data } = (await supabase
    .from("tournament_admins")
    .select("id")
    .eq("tournament_id", tournamentId)
    .eq("player_id", userId)
    .maybeSingle()) as { data: { id: string } | null };
  return !!data;
}

/**
 * Every administrative action goes through this gate: the caller must be the
 * tournament owner, a co-organizer from `tournament_admins` or a site admin
 * (RLS lets `is_admin()` write every tournament table). Pass `ownerId`
 * when the caller already fetched the tournament row to skip a query.
 * Owner-only actions (delete tournament, manage the admin list) keep their
 * own strict `owner_id === userId` checks.
 */
async function assertCanManageTournament(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  tournamentId: string,
  userId: string,
  ownerId?: string,
): Promise<{ ok: true; isOwner: boolean } | { ok: false; error: string }> {
  let owner = ownerId;
  if (owner === undefined) {
    const { data: t } = (await supabase
      .from("tournaments")
      .select("owner_id")
      .eq("id", tournamentId)
      .maybeSingle()) as { data: { owner_id: string } | null };
    if (!t) return { ok: false, error: "not_found" };
    owner = t.owner_id;
  }
  if (owner === userId) return { ok: true, isOwner: true };
  if (await isTournamentCoAdmin(supabase, tournamentId, userId)) {
    return { ok: true, isOwner: false };
  }
  if (await callerIsSiteAdmin(supabase)) return { ok: true, isOwner: false };
  return { ok: false, error: "not_owner" };
}

/** profiles.is_admin of the session user (SQL is_admin(), evaluated with their JWT). */
async function callerIsSiteAdmin(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
): Promise<boolean> {
  const { data, error } = (await supabase.rpc("is_admin" as never)) as unknown as {
    data: unknown;
    error: { message: string } | null;
  };
  if (error) {
    console.warn("[tournaments] is_admin check failed", { message: error.message });
    return false;
  }
  return data === true;
}

// =============================================================================
// List + detail loaders
// =============================================================================

export async function loadOrganizedTournaments(): Promise<
  { ok: true; tournaments: TournamentRow[] } | { ok: false; error: string }
> {
  const auth = await requireUser();
  if (!auth.ok) return auth;
  const { supabase, userId } = auth;

  const listSelect =
    "id, owner_id, name, description, format, discipline, surface, starts_on, start_time, ends_on, " +
    "registration_deadline, max_participants, entry_fee_byn, privacy, application_mode, club_id, status, " +
    "draw_method, prizes_description, match_rules, branding, created_at, " +
    "groups_count, advance_per_group, playoff_size, third_place_match, hide_organizer, " +
    "regulations_text, regulations_file_url, format_settings, is_rated";
  type ListRow = Omit<
    TournamentRow,
    "participants_count" | "pending_count" | "venues" | "branding" | "is_owner"
  > & { owner_id: string; branding: unknown };

  // Tournaments the user co-administers show up alongside their own.
  const { data: adminLinks } = (await supabase
    .from("tournament_admins")
    .select("tournament_id")
    .eq("player_id", userId)) as { data: Array<{ tournament_id: string }> | null };
  const coAdminIds = (adminLinks ?? []).map((r) => r.tournament_id);

  const orFilter =
    coAdminIds.length > 0
      ? `owner_id.eq.${userId},id.in.(${coAdminIds.join(",")})`
      : `owner_id.eq.${userId}`;
  const { data: rows } = (await supabase
    .from("tournaments")
    .select(listSelect)
    .or(orFilter)
    .order("created_at", { ascending: false })) as { data: ListRow[] | null };

  const tournaments = rows ?? [];
  const ids = tournaments.map((t) => t.id);
  const approvedCounts = new Map<string, number>();
  const pendingCounts = new Map<string, number>();
  const venuesByTournament = new Map<string, TournamentVenueRef[]>();
  if (ids.length > 0) {
    const [partsRes, venuesRes] = await Promise.all([
      supabase
        .from("tournament_participants")
        .select("tournament_id, status, withdrawn")
        .in("tournament_id", ids),
      supabase
        .from("tournament_venues")
        .select("tournament_id, venues!inner(id, name, city)")
        .in("tournament_id", ids),
    ]);
    for (const p of (partsRes.data ?? []) as Array<{
      tournament_id: string;
      status: ParticipantStatus;
      withdrawn: boolean;
    }>) {
      if (p.status === "approved" && !p.withdrawn) {
        approvedCounts.set(p.tournament_id, (approvedCounts.get(p.tournament_id) ?? 0) + 1);
      } else if (p.status === "pending") {
        pendingCounts.set(p.tournament_id, (pendingCounts.get(p.tournament_id) ?? 0) + 1);
      }
    }
    for (const v of (venuesRes.data ?? []) as Array<{
      tournament_id: string;
      venues:
        | { id: string; name: string; city: string | null }
        | Array<{ id: string; name: string; city: string | null }>;
    }>) {
      const ref = Array.isArray(v.venues) ? v.venues[0] : v.venues;
      if (!ref) continue;
      const arr = venuesByTournament.get(v.tournament_id) ?? [];
      arr.push({ id: ref.id, name: ref.name, city: ref.city });
      venuesByTournament.set(v.tournament_id, arr);
    }
  }

  return {
    ok: true,
    tournaments: tournaments.map((t) => ({
      ...t,
      branding: tournamentBrandingFromRow(t.branding),
      format_settings:
        t.format === "court_ladder" ? courtLadderSettingsFromRow(t.format_settings) : null,
      is_rated: t.is_rated !== false,
      participants_count: approvedCounts.get(t.id) ?? 0,
      pending_count: pendingCounts.get(t.id) ?? 0,
      venues: venuesByTournament.get(t.id) ?? [],
      is_owner: t.owner_id === userId,
    })),
  };
}

// ─── Lightweight venues catalogue for the create/edit form ──────────────────
export async function loadVenueOptions(): Promise<VenueOption[]> {
  const supabase = await createSupabaseServerClient();
  const { data } = (await supabase
    .from("venues")
    .select("id, name, city")
    .order("name", { ascending: true })) as {
    data: Array<VenueOption> | null;
  };
  return data ?? [];
}

export type ClubOption = { id: string; name: string };

/**
 * Clubs the current user owns or co-administers — used to optionally link a
 * tournament to a club (which feeds that club's internal rating).
 */
export async function loadAdministrableClubs(): Promise<ClubOption[]> {
  const auth = await requireUser();
  if (!auth.ok) return [];
  const { supabase, userId } = auth;

  const { data: owned } = (await supabase
    .from("clubs")
    .select("id, name")
    .eq("owner_id", userId)) as { data: ClubOption[] | null };

  const { data: adminRows } = (await supabase
    .from("club_members")
    .select("clubs!inner(id, name)")
    .eq("user_id", userId)
    .eq("role", "admin")
    .eq("status", "approved")) as {
    data: Array<{ clubs: ClubOption | ClubOption[] }> | null;
  };

  const byId = new Map<string, ClubOption>();
  for (const c of owned ?? []) byId.set(c.id, c);
  for (const r of adminRows ?? []) {
    const c = Array.isArray(r.clubs) ? r.clubs[0] : r.clubs;
    if (c) byId.set(c.id, c);
  }
  return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export async function loadTournamentDetail(tournamentId: string): Promise<
  | {
      ok: true;
      tournament: TournamentRow;
      participants: ParticipantRow[];
      matches: MatchRow[];
      playerOptions: PlayerOption[];
      groups: GroupRow[];
    }
  | { ok: false; error: string }
> {
  const auth = await requireUser();
  if (!auth.ok) return auth;
  const { supabase, userId } = auth;

  const { data: t } = (await supabase
    .from("tournaments")
    .select(
      "id, owner_id, name, description, format, discipline, surface, starts_on, start_time, " +
        "ends_on, registration_deadline, max_participants, entry_fee_byn, privacy, application_mode, club_id, club:clubs!tournaments_club_id_fkey(name), status, " +
        "draw_method, prizes_description, match_rules, branding, created_at, " +
        "groups_count, advance_per_group, playoff_size, third_place_match, hide_organizer, " +
        "regulations_text, regulations_file_url, format_settings, is_rated",
    )
    .eq("id", tournamentId)
    .single()) as {
    data:
      | (Omit<TournamentRow, "participants_count" | "pending_count" | "venues" | "branding"> & {
          club: { name: string } | { name: string }[] | null;
          owner_id: string;
          branding: unknown;
        })
      | null;
  };
  if (!t) return { ok: false, error: "not_found" };
  const manage = await assertCanManageTournament(supabase, tournamentId, userId, t.owner_id);
  if (!manage.ok) return manage;

  const { data: tvenues } = (await supabase
    .from("tournament_venues")
    .select("venues!inner(id, name, city)")
    .eq("tournament_id", tournamentId)) as {
    data: Array<{
      venues:
        | { id: string; name: string; city: string | null }
        | Array<{ id: string; name: string; city: string | null }>;
    }> | null;
  };
  const venues: TournamentVenueRef[] = (tvenues ?? [])
    .map((v) => (Array.isArray(v.venues) ? v.venues[0] : v.venues))
    .filter((v): v is { id: string; name: string; city: string | null } => v != null)
    .map((v) => ({ id: v.id, name: v.name, city: v.city }));

  const isDoubles = t.discipline === "doubles";

  // NOTE: no `profiles` join — use the RLS-bypassing public projection.
  const { data: parts } = (await supabase
    .from("tournament_participants")
    .select("id, player_id, partner_id, seed, status, withdrawn, registered_at, group_id")
    .eq("tournament_id", tournamentId)
    .order("status", { ascending: true })
    .order("seed", { ascending: true, nullsFirst: false })
    .order("registered_at", { ascending: true })) as {
    data: Array<{
      id: string;
      player_id: string;
      partner_id: string | null;
      seed: number | null;
      status: ParticipantStatus;
      withdrawn: boolean;
      registered_at: string;
      group_id: string | null;
    }> | null;
  };

  const { data: groupRows } = (await supabase
    .from("tournament_groups")
    .select("id, name, position")
    .eq("tournament_id", tournamentId)
    .order("position", { ascending: true })) as {
    data: Array<GroupRow> | null;
  };
  const groups: GroupRow[] = groupRows ?? [];

  const playerIds = Array.from(
    new Set(
      (parts ?? []).flatMap((p) => [p.player_id, p.partner_id]).filter((x): x is string => !!x),
    ),
  );
  type Basic = {
    id: string;
    display_name: string | null;
    avatar_url: string | null;
    current_elo: number | null;
    current_elo_doubles: number | null;
  };
  let basicById = new Map<string, Basic>();
  let ltInfo = new Map<string, PlayerLtInfo>();
  if (playerIds.length > 0) {
    const [{ data: basics }, lt] = await Promise.all([
      supabase
        .from("public_player_basic")
        .select("id, display_name, avatar_url, current_elo, current_elo_doubles")
        .in("id", playerIds) as unknown as Promise<{ data: Basic[] | null }>,
      loadPlayerLtInfo(supabase, playerIds),
    ]);
    basicById = new Map((basics ?? []).map((b) => [b.id, b] as const));
    ltInfo = lt;
  }

  const participants: ParticipantRow[] = (parts ?? []).map((p) => {
    const b = basicById.get(p.player_id);
    const partner = p.partner_id ? basicById.get(p.partner_id) : undefined;
    const info = ltInfo.get(p.player_id);
    const guestLt = info?.isGuest ? info.lt : null;
    return {
      is_guest: info?.isGuest ?? false,
      guest_lt: guestLt
        ? { url: guestLt.url, elo: guestLt.elo, elo_doubles: guestLt.eloDoubles }
        : null,
      id: p.id,
      player_id: p.player_id,
      partner_id: p.partner_id,
      partner_name: partner?.display_name ?? null,
      seed: p.seed,
      status: p.status,
      withdrawn: p.withdrawn,
      registered_at: p.registered_at,
      group_id: p.group_id,
      display_name: b?.display_name ?? null,
      avatar_url: b?.avatar_url ?? null,
      current_elo: isDoubles
        ? pairSeedElo(b?.current_elo_doubles ?? null, partner?.current_elo_doubles ?? null)
        : (b?.current_elo ?? 1000),
    };
  });

  const { data: ms } = (await supabase
    .from("matches")
    .select(
      "id, round, bracket_slot, p1_id, p2_id, is_doubles, p1_partner_id, p2_partner_id, " +
        "winner_side, outcome, sets, scheduled_at, played_at, stage, group_id, created_at",
    )
    .eq("tournament_id", tournamentId)
    .order("stage", { ascending: true, nullsFirst: true })
    .order("round", { ascending: true })
    .order("bracket_slot", { ascending: true })) as {
    data: Array<Omit<MatchRow, "p1_name" | "p2_name">> | null;
  };

  const nameById = new Map<string, string | null>();
  for (const [id, b] of basicById) nameById.set(id, b.display_name);

  const sideName = (playerId: string | null, partnerId: string | null): string | null => {
    if (!playerId) return null;
    const name = nameById.get(playerId) ?? null;
    // Court ladder: singles registrations, doubles match rows.
    if (!isDoubles && !partnerId) return name;
    return composePairName(name, partnerId ? (nameById.get(partnerId) ?? null) : null);
  };

  const matches: MatchRow[] = (ms ?? []).map((m) => ({
    ...m,
    p1_name: sideName(m.p1_id, m.p1_partner_id),
    p2_name: sideName(m.p2_id, m.p2_partner_id),
  }));

  // "Add participant" picker — exclude anyone with an existing (any-status)
  // row, in either slot of a pair.
  const registeredIds = new Set(playerIds);
  const { data: pool } = (await supabase
    .from("public_player_basic")
    .select("id, display_name, current_elo, current_elo_doubles")
    .eq("visible_in_leaderboard", true)
    .order(isDoubles ? "current_elo_doubles" : "current_elo", { ascending: false })
    .limit(200)) as {
    data: Array<PlayerOption & { current_elo_doubles: number }> | null;
  };
  const playerOptions: PlayerOption[] = (pool ?? [])
    .filter((p) => !registeredIds.has(p.id))
    .map((p) => ({
      id: p.id,
      display_name: p.display_name,
      current_elo: isDoubles ? p.current_elo_doubles : p.current_elo,
    }));

  const participants_count = participants.filter(
    (p) => p.status === "approved" && !p.withdrawn,
  ).length;
  const pending_count = participants.filter((p) => p.status === "pending").length;

  return {
    ok: true,
    tournament: {
      id: t.id,
      name: t.name,
      description: t.description,
      format: t.format,
      discipline: t.discipline,
      surface: t.surface,
      starts_on: t.starts_on,
      start_time: t.start_time,
      ends_on: t.ends_on,
      registration_deadline: t.registration_deadline,
      max_participants: t.max_participants,
      entry_fee_byn: t.entry_fee_byn,
      privacy: t.privacy,
      application_mode: t.application_mode,
      club_id: t.club_id ?? null,
      club_name: (Array.isArray(t.club) ? t.club[0] : t.club)?.name ?? null,
      status: t.status,
      draw_method: t.draw_method,
      prizes_description: t.prizes_description,
      match_rules: t.match_rules,
      participants_count,
      pending_count,
      venues,
      branding: tournamentBrandingFromRow(t.branding),
      created_at: t.created_at,
      groups_count: t.groups_count,
      advance_per_group: t.advance_per_group,
      playoff_size: t.playoff_size,
      third_place_match: t.third_place_match,
      hide_organizer: t.hide_organizer,
      regulations_text: t.regulations_text,
      regulations_file_url: t.regulations_file_url,
      format_settings:
        t.format === "court_ladder" ? courtLadderSettingsFromRow(t.format_settings) : null,
      is_rated: t.is_rated !== false,
      is_owner: manage.isOwner,
    },
    participants,
    matches,
    playerOptions,
    groups,
  };
}

// =============================================================================
// Tournament create / update / status / delete
// =============================================================================

async function syncTournamentVenues(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  tournamentId: string,
  venueIds: string[],
): Promise<{ ok: true } | { ok: false; error: string }> {
  // Idempotent replace: drop everything, then re-insert the new set.
  const { error: delErr } = await supabase
    .from("tournament_venues")
    .delete()
    .eq("tournament_id", tournamentId);
  if (delErr) return { ok: false, error: delErr.message };

  const unique = Array.from(new Set(venueIds));
  if (unique.length === 0) return { ok: true };

  const rows = unique.map((venue_id) => ({
    tournament_id: tournamentId,
    venue_id,
  }));
  const { error: insErr } = await supabase.from("tournament_venues").insert(rows as never);
  if (insErr) return { ok: false, error: insErr.message };
  return { ok: true };
}

/**
 * True when the user owns the club or is an approved co-admin of it. Used to
 * gate linking a tournament to a club.
 */
async function userAdministersClub(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  userId: string,
  clubId: string,
): Promise<boolean> {
  const { data: club } = (await supabase
    .from("clubs")
    .select("owner_id")
    .eq("id", clubId)
    .maybeSingle()) as { data: { owner_id: string } | null };
  if (!club) return false;
  if (club.owner_id === userId) return true;
  const { data: member } = (await supabase
    .from("club_members")
    .select("id")
    .eq("club_id", clubId)
    .eq("user_id", userId)
    .eq("role", "admin")
    .eq("status", "approved")
    .maybeSingle()) as { data: { id: string } | null };
  return !!member;
}

const CreateTournamentOptionsSchema = z.object({
  based_on_tournament_id: z.string().uuid().nullable().optional(),
});

/**
 * `brandingInput` (optional) — the public-page branding to apply to the new
 * tournament. Used by the duplicate / create-from-template flows so the copy
 * keeps the source's look (logo, banner, colors, sponsors). Plain creates
 * omit it and get the DB default (`{}` → default look).
 *
 * `optionsInput.based_on_tournament_id` — set by «Создать турнир на основе
 * этого»; stored for attribution only when the caller can read the source.
 */
export async function createTournament(
  input: unknown,
  brandingInput?: unknown,
  optionsInput?: unknown,
): Promise<SaveResult> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  const parsed = TournamentSaveSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "invalid" };
  }
  const v = parsed.data;

  const options = CreateTournamentOptionsSchema.safeParse(optionsInput ?? {});
  if (!options.success) return { ok: false, error: "invalid" };
  let basedOnId: string | null = null;
  if (options.data.based_on_tournament_id) {
    const { data: src } = (await supabase
      .from("tournaments")
      .select("id")
      .eq("id", options.data.based_on_tournament_id)
      .maybeSingle()) as { data: { id: string } | null };
    basedOnId = src?.id ?? null;
  }

  let branding: TournamentBranding | null = null;
  if (brandingInput != null) {
    const parsedBranding = TournamentBrandingSchema.safeParse(brandingInput);
    if (!parsedBranding.success) return { ok: false, error: "branding_invalid" };
    if (hasBranding(parsedBranding.data)) branding = parsedBranding.data;
  }

  if (v.club_id && !(await userAdministersClub(supabase, userId, v.club_id))) {
    return { ok: false, error: "not_club_admin" };
  }

  const { data, error } = (await supabase
    .from("tournaments")
    .insert({
      owner_id: userId,
      name: v.name,
      description: v.description,
      format: v.format,
      ...formatSpecificColumns(v),
      surface: v.surface ?? null,
      starts_on: v.starts_on,
      start_time: v.start_time,
      ends_on: v.ends_on,
      registration_deadline: v.registration_deadline
        ? `${v.registration_deadline}T23:59:59Z`
        : null,
      max_participants: v.max_participants,
      entry_fee_byn: v.entry_fee_byn,
      privacy: v.privacy,
      application_mode: v.application_mode,
      club_id: v.club_id,
      draw_method: v.draw_method,
      prizes_description: v.prizes_description,
      third_place_match: v.format === "group_playoff" ? v.third_place_match : false,
      hide_organizer: v.hide_organizer,
      regulations_text: v.regulations_text,
      regulations_file_url: v.regulations_file_url,
      status: "draft",
      ...(branding ? { branding } : {}),
      ...(basedOnId ? { based_on_tournament_id: basedOnId } : {}),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any)
    .select("id")
    .single()) as { data: { id: string } | null; error: { message: string } | null };

  if (error || !data) return { ok: false, error: error?.message ?? "insert_failed" };

  const venueSync = await syncTournamentVenues(supabase, data.id, v.venue_ids);
  if (!venueSync.ok) return { ok: false, error: venueSync.error };

  revalidatePath("/me/tournaments/organized");
  revalidatePath("/me/tournaments");
  return { ok: true, id: data.id };
}

// Key-order-independent serialization: Postgres jsonb reorders object keys,
// so a naive JSON.stringify comparison against the form payload would always
// report "changed".
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

export async function updateTournament(id: string, input: unknown): Promise<SaveResult> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  const parsed = TournamentSaveSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "invalid" };
  }
  const v = parsed.data;
  const derived = formatSpecificColumns(v);

  const { data: current } = (await supabase
    .from("tournaments")
    .select(
      "id, owner_id, status, format, discipline, draw_method, match_rules, third_place_match, " +
        "format_settings, is_rated, club_id",
    )
    .eq("id", id)
    .single()) as {
    data: {
      id: string;
      owner_id: string;
      club_id: string | null;
      status: TournamentStatus;
      format: TournamentFormat;
      discipline: TournamentDiscipline;
      draw_method: SeedingMethod | null;
      match_rules: MatchRules;
      third_place_match: boolean;
      format_settings: unknown;
      is_rated: boolean | null;
    } | null;
  };
  if (!current) return { ok: false, error: "not_found" };
  const manage = await assertCanManageTournament(supabase, id, userId, current.owner_id);
  if (!manage.ok) return manage;

  // A co-organizer who doesn't run the club can still save other changes.
  if (
    v.club_id &&
    v.club_id !== current.club_id &&
    !(await userAdministersClub(supabase, userId, v.club_id))
  ) {
    return { ok: false, error: "not_club_admin" };
  }

  // Discipline flips would orphan the existing registrations (solo entries
  // in a doubles draw or stranded pairs in singles) — block once anyone is in.
  if (derived.discipline !== current.discipline) {
    const { data: anyPart } = (await supabase
      .from("tournament_participants")
      .select("id")
      .eq("tournament_id", id)
      .limit(1)) as { data: Array<{ id: string }> | null };
    if ((anyPart?.length ?? 0) > 0) {
      return { ok: false, error: "discipline_locked" };
    }
  }

  // Once the draw exists (in_progress) or the tournament is over, changing
  // the format / seeding / match rules would silently invalidate played
  // matches and the bracket. Harmless edits (description, dates, fee,
  // privacy, venues, …) stay allowed.
  const locked = current.status === "in_progress" || current.status === "finished";
  if (locked) {
    const ladderLockedChanged =
      v.format === "court_ladder" &&
      derived.format_settings !== null &&
      LADDER_LOCKED_SETTINGS.some(
        (k) =>
          derived.format_settings?.[k] !== courtLadderSettingsFromRow(current.format_settings)[k],
      );
    const drawAffectingChanged =
      v.format !== current.format ||
      derived.discipline !== current.discipline ||
      v.draw_method !== (current.draw_method ?? "rating") ||
      derived.is_rated !== (current.is_rated !== false) ||
      ladderLockedChanged ||
      (v.format !== "court_ladder" &&
        stableStringify(v.match_rules) !== stableStringify(current.match_rules));
    if (drawAffectingChanged) {
      return { ok: false, error: "locked_in_progress" };
    }
    // The 3rd-place toggle of a hybrid IS allowed mid-flight — route it
    // through the same logic as the ThirdPlaceControl card so the bronze
    // match is created/deleted (and players notified) instead of silently
    // flipping the flag or rejecting the whole edit.
    if (v.format === "group_playoff" && v.third_place_match !== current.third_place_match) {
      const toggled = await setThirdPlaceMatch({
        tournament_id: id,
        enabled: v.third_place_match,
      });
      if (!toggled.ok) return toggled;
    }
  }

  const { error } = await supabase
    .from("tournaments")
    .update({
      name: v.name,
      description: v.description,
      format: v.format,
      ...derived,
      surface: v.surface ?? null,
      starts_on: v.starts_on,
      start_time: v.start_time,
      ends_on: v.ends_on,
      registration_deadline: v.registration_deadline
        ? `${v.registration_deadline}T23:59:59Z`
        : null,
      max_participants: v.max_participants,
      entry_fee_byn: v.entry_fee_byn,
      privacy: v.privacy,
      application_mode: v.application_mode,
      club_id: v.club_id,
      draw_method: v.draw_method,
      prizes_description: v.prizes_description,
      third_place_match: v.format === "group_playoff" ? v.third_place_match : false,
      hide_organizer: v.hide_organizer,
      regulations_text: v.regulations_text,
      regulations_file_url: v.regulations_file_url,
    } as never)
    .eq("id", id);

  if (error) return { ok: false, error: error.message };

  const venueSync = await syncTournamentVenues(supabase, id, v.venue_ids);
  if (!venueSync.ok) return { ok: false, error: venueSync.error };

  revalidatePath(`/me/tournaments/organized/${id}`);
  revalidatePath("/me/tournaments/organized");
  return { ok: true, id };
}

/**
 * Manual status switch is intentionally limited to the registration phase:
 * draft ↔ registration. Everything past that flows through dedicated actions
 * (generateBracket / generateGroups → in_progress, setMatchScore → finished),
 * so allowing arbitrary jumps here would corrupt the bracket lifecycle.
 */
export async function setTournamentStatus(
  id: string,
  status: TournamentStatus,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  const { data: t } = (await supabase
    .from("tournaments")
    .select("id, owner_id, status")
    .eq("id", id)
    .single()) as {
    data: { id: string; owner_id: string; status: TournamentStatus } | null;
  };
  if (!t) return { ok: false, error: "not_found" };
  const manage = await assertCanManageTournament(supabase, id, userId, t.owner_id);
  if (!manage.ok) return manage;

  const allowed =
    (t.status === "draft" && status === "registration") ||
    (t.status === "registration" && status === "draft");
  if (!allowed) return { ok: false, error: "invalid_transition" };

  const { error } = await supabase
    .from("tournaments")
    .update({ status } as never)
    .eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/me/tournaments/organized/${id}`);
  revalidatePath("/me/tournaments/organized");
  revalidatePath("/me/tournaments");
  revalidatePath("/tournaments");
  return { ok: true };
}

const SetRegistrationOpenSchema = z.object({
  tournament_id: z.string().uuid(),
  open: z.boolean(),
});

/**
 * Close / reopen registration of a tournament in `registration` status.
 * Closing moves the deadline into the past (new applications stop, the roster
 * stays); reopening clears it. A full roster can't reopen — the organizer has
 * to raise the participant limit first.
 */
export async function setRegistrationOpen(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = SetRegistrationOpenSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_payload" };
  const { tournament_id: id, open } = parsed.data;
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  const { data: t } = (await supabase
    .from("tournaments")
    .select("id, owner_id, status, max_participants")
    .eq("id", id)
    .maybeSingle()) as {
    data: {
      id: string;
      owner_id: string;
      status: TournamentStatus;
      max_participants: number | null;
    } | null;
  };
  if (!t) return { ok: false, error: "not_found" };
  const manage = await assertCanManageTournament(supabase, id, userId, t.owner_id);
  if (!manage.ok) return manage;
  if (t.status !== "registration") return { ok: false, error: "invalid_transition" };

  if (open && t.max_participants != null) {
    const { count } = await supabase
      .from("tournament_participants")
      .select("id", { count: "exact", head: true })
      .eq("tournament_id", id)
      .eq("status", "approved")
      .eq("withdrawn", false);
    if (!hasCapacity(count ?? 0, t.max_participants)) {
      return { ok: false, error: "registration_full" };
    }
  }

  const { error } = await supabase
    .from("tournaments")
    .update({
      registration_deadline: open ? null : closedRegistrationDeadline(new Date()),
    } as never)
    .eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/me/tournaments/organized/${id}`);
  revalidatePath(`/tournaments/${id}`);
  revalidatePath(`/m/tournaments/${id}`);
  revalidatePath("/tournaments");
  return { ok: true };
}

// Targeted privacy switch — used by the inline toggle on the organizer
// tournament detail page so owners can publish results to /matches
// without opening the full edit dialog.
export async function setTournamentPrivacy(
  id: string,
  privacy: Privacy,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  if (!PRIVACY_OPTIONS.includes(privacy)) {
    return { ok: false, error: "invalid_privacy" };
  }

  const manage = await assertCanManageTournament(supabase, id, userId);
  if (!manage.ok) return manage;

  const { data: row } = (await supabase
    .from("tournaments")
    .select("club_id")
    .eq("id", id)
    .maybeSingle()) as { data: { club_id: string | null } | null };
  if (!row) return { ok: false, error: "not_found" };
  if (visibilityNeedsClub({ privacy, club_id: row.club_id })) {
    return { ok: false, error: "club_required" };
  }

  const { error } = await supabase
    .from("tournaments")
    .update({ privacy } as never)
    .eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/me/tournaments/organized/${id}`);
  revalidatePath(`/tournaments/${id}`);
  revalidatePath(`/m/tournaments/${id}`);
  revalidatePath("/me/tournaments/organized");
  revalidatePath("/tournaments");
  revalidatePath("/matches");
  return { ok: true };
}

export async function deleteTournament(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  const { data: t } = (await supabase
    .from("tournaments")
    .select("id, owner_id, status")
    .eq("id", id)
    .single()) as {
    data: { id: string; owner_id: string; status: TournamentStatus } | null;
  };
  if (!t) return { ok: false, error: "not_found" };
  if (t.owner_id !== userId) return { ok: false, error: "not_owner" };
  // A running tournament has live matches and pending Elo — cancel or finish
  // it first. Draft/registration/finished/cancelled can be deleted.
  if (t.status === "in_progress") {
    return { ok: false, error: "delete_locked_in_progress" };
  }

  const { error } = await supabase.from("tournaments").delete().eq("id", id).eq("owner_id", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/me/tournaments/organized");
  return { ok: true };
}

// =============================================================================
// Participants — owner-side approval flow
// =============================================================================

/**
 * Owner-driven add: bypass the application step and create an already-approved
 * row. Used when the organizer enters players manually (e.g. local club) and
 * doesn't expect them to self-register.
 */
export async function addParticipant(input: unknown): Promise<SaveResult> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  const parsed = AddParticipantSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;

  const { data: t } = (await supabase
    .from("tournaments")
    .select("id, owner_id, status, format, discipline, max_participants")
    .eq("id", v.tournament_id)
    .single()) as {
    data: {
      id: string;
      owner_id: string;
      status: TournamentStatus;
      format: TournamentFormat;
      discipline: TournamentDiscipline;
      max_participants: number | null;
    } | null;
  };
  if (!t) return { ok: false, error: "tournament_not_found" };
  const manage = await assertCanManageTournament(supabase, t.id, userId, t.owner_id);
  if (!manage.ok) return manage;
  // A running Mexicano takes late entries: every round is drawn afresh.
  const lateLadderEntry = t.format === "court_ladder" && t.status === "in_progress";
  if ((t.status === "in_progress" && !lateLadderEntry) || t.status === "finished") {
    return { ok: false, error: "tournament_locked" };
  }

  // Doubles: the row is a pair — validate it against everyone already in
  // (any slot, any status). Singles: never persist a stray partner.
  let partnerId: string | null = null;
  if (t.discipline === "doubles") {
    const { data: existing } = (await supabase
      .from("tournament_participants")
      .select("player_id, partner_id")
      .eq("tournament_id", v.tournament_id)) as {
      data: Array<{ player_id: string; partner_id: string | null }> | null;
    };
    const pair = validatePairRegistration({
      captainId: v.player_id,
      partnerId: v.partner_id,
      existing: existing ?? [],
    });
    if (!pair.ok) return { ok: false, error: pair.error };
    partnerId = pair.partnerId;
  }

  if (t.max_participants != null) {
    const { data: cnt } = (await supabase
      .from("tournament_participants")
      .select("id")
      .eq("tournament_id", v.tournament_id)
      .eq("status", "approved")
      .eq("withdrawn", false)) as { data: Array<{ id: string }> | null };
    if ((cnt?.length ?? 0) >= t.max_participants) {
      return { ok: false, error: "tournament_full" };
    }
  }

  const { data, error } = (await supabase
    .from("tournament_participants")
    .insert({
      tournament_id: v.tournament_id,
      player_id: v.player_id,
      partner_id: partnerId,
      seed: v.seed,
      status: "approved",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any)
    .select("id")
    .single()) as { data: { id: string } | null; error: { message: string } | null };

  if (error || !data) {
    return { ok: false, error: error?.message ?? "insert_failed" };
  }
  revalidatePath(`/me/tournaments/organized/${v.tournament_id}`);
  return { ok: true, id: data.id };
}

/**
 * Approve / reject a pending application. Called from the participants UI on
 * the organizer's tournament page.
 */
export async function setParticipantStatus(
  tournamentId: string,
  participantId: string,
  status: "approved" | "rejected",
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  // Confirm ownership + capacity (only for approval).
  const { data: t } = (await supabase
    .from("tournaments")
    .select("id, owner_id, name, status, format, starts_on, max_participants, match_rules")
    .eq("id", tournamentId)
    .single()) as {
    data: {
      id: string;
      owner_id: string;
      name: string;
      status: TournamentStatus;
      format: TournamentFormat;
      starts_on: string;
      max_participants: number | null;
      match_rules: MatchRules | null;
    } | null;
  };
  if (!t) return { ok: false, error: "tournament_not_found" };
  const manage = await assertCanManageTournament(supabase, tournamentId, userId, t.owner_id);
  if (!manage.ok) return manage;

  const { data: p } = (await supabase
    .from("tournament_participants")
    .select("id, player_id, status, withdrawn")
    .eq("id", participantId)
    .eq("tournament_id", tournamentId)
    .single()) as {
    data: {
      id: string;
      player_id: string;
      status: ParticipantStatus;
      withdrawn: boolean;
    } | null;
  };
  if (!p) return { ok: false, error: "participant_not_found" };

  const { data: cnt } = (await supabase
    .from("tournament_participants")
    .select("id")
    .eq("tournament_id", tournamentId)
    .eq("status", "approved")
    .eq("withdrawn", false)) as { data: Array<{ id: string }> | null };
  const guard = canSetParticipantStatus({
    target: status,
    tournamentStatus: t.status,
    approvedCount: cnt?.length ?? 0,
    maxParticipants: t.max_participants,
  });
  if (!guard.ok) return guard;

  const { error } = await supabase
    .from("tournament_participants")
    .update({ status } as never)
    .eq("id", participantId);
  if (error) return { ok: false, error: error.message };

  // Best-effort notification — don't fail the action if outbox is unhappy.
  try {
    const service = createSupabaseServiceClient();
    const rulesText = (() => {
      const r = t.match_rules;
      if (!r) return "";
      switch (r.kind) {
        case "best_of_3":
          return `best of 3 sets to ${r.set_target}`;
        case "best_of_5":
          return `best of 5 sets to ${r.set_target}`;
        case "single_set":
          return `single set to ${r.set_target}`;
        case "pro_set":
          return `pro-set to ${r.target_games}`;
        case "first_to_games":
          return `first to ${r.target_games} games`;
        case "timed":
          return `${r.minutes}-minute match`;
        default:
          return "standard";
      }
    })();
    await notifyUser(service, {
      recipientId: p.player_id,
      template:
        status === "approved"
          ? "tournament_application_approved"
          : "tournament_application_rejected",
      payload: {
        tournament_id: tournamentId,
        tournament_name: t.name,
        starts_at: t.starts_on,
        format: t.format,
        rules: rulesText,
      },
      linkUrl: `/tournaments/${tournamentId}`,
    });
  } catch (e) {
    console.warn("[tournaments] failed to enqueue application decision email:", e);
  }

  revalidatePath(`/me/tournaments/organized/${tournamentId}`);
  revalidatePath("/me/tournaments");
  return { ok: true };
}

export async function removeParticipant(
  tournamentId: string,
  participantId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  const { data: t } = (await supabase
    .from("tournaments")
    .select("id, owner_id, status")
    .eq("id", tournamentId)
    .single()) as {
    data: { id: string; owner_id: string; status: TournamentStatus } | null;
  };
  if (!t) return { ok: false, error: "tournament_not_found" };
  const manage = await assertCanManageTournament(supabase, tournamentId, userId, t.owner_id);
  if (!manage.ok) return manage;
  if (t.status === "in_progress" || t.status === "finished") {
    return { ok: false, error: "tournament_locked" };
  }

  const { error } = await supabase
    .from("tournament_participants")
    .delete()
    .eq("id", participantId)
    .eq("tournament_id", tournamentId);
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/me/tournaments/organized/${tournamentId}`);
  return { ok: true };
}

// True once the playoff bracket of a hybrid tournament has been seeded
// (closeGroupsAndStartPlayoff ran) — group editing is locked from there on.
async function hasPlayoffMatches(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  tournamentId: string,
): Promise<boolean> {
  const { data } = (await supabase
    .from("matches")
    .select("id")
    .eq("tournament_id", tournamentId)
    .in("stage", ["playoff", "third_place"])
    .limit(1)) as { data: Array<{ id: string }> | null };
  return (data?.length ?? 0) > 0;
}

/**
 * Withdraw a participant from a RUNNING tournament (someone dropped out at
 * the last minute). Played matches — and their Elo — are never touched.
 *
 *   – Group stage of a hybrid (playoff not seeded yet) and pure round-robin:
 *     the participant's UNPLAYED matches are deleted and the row is flagged
 *     withdrawn. Per the existing standings semantics (`withdrawn=false`
 *     filters everywhere) their played matches drop out of the group table.
 *   – Playoff already running, or a single-elimination bracket: matches stay
 *     (deleting bracket rows would break the tree) — the row is flagged
 *     withdrawn and the organizer resolves open matches via walkover.
 *
 * Before the tournament starts use removeParticipant / reject instead.
 */
export async function withdrawParticipant(
  input: unknown,
): Promise<{ ok: true; deletedMatches: number } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  const parsed = WithdrawParticipantSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;

  const { data: t } = (await supabase
    .from("tournaments")
    .select("id, owner_id, status, format")
    .eq("id", v.tournament_id)
    .single()) as {
    data: {
      id: string;
      owner_id: string;
      status: TournamentStatus;
      format: TournamentFormat;
    } | null;
  };
  if (!t) return { ok: false, error: "tournament_not_found" };
  const manage = await assertCanManageTournament(supabase, t.id, userId, t.owner_id);
  if (!manage.ok) return manage;
  if (t.status !== "in_progress") {
    return { ok: false, error: "tournament_not_in_progress" };
  }

  const { data: p } = (await supabase
    .from("tournament_participants")
    .select("id, player_id, status, withdrawn")
    .eq("id", v.participant_id)
    .eq("tournament_id", v.tournament_id)
    .single()) as {
    data: {
      id: string;
      player_id: string;
      status: ParticipantStatus;
      withdrawn: boolean;
    } | null;
  };
  if (!p) return { ok: false, error: "participant_not_found" };
  if (p.withdrawn) return { ok: false, error: "already_withdrawn" };

  const groupStageEditable =
    t.format === "group_playoff" && !(await hasPlayoffMatches(supabase, v.tournament_id));

  let deletedMatches = 0;
  if (groupStageEditable || t.format === "round_robin") {
    // Matches are keyed by the pair captain in doubles, which is exactly
    // tournament_participants.player_id — one filter covers both disciplines.
    let del = supabase
      .from("matches")
      .delete()
      .eq("tournament_id", v.tournament_id)
      .eq("outcome", "pending")
      .or(`p1_id.eq.${p.player_id},p2_id.eq.${p.player_id}`);
    del = groupStageEditable ? del.eq("stage", "group") : del.is("stage", null);
    const { data: deleted, error: delErr } = (await del.select("id")) as {
      data: Array<{ id: string }> | null;
      error: { message: string } | null;
    };
    if (delErr) return { ok: false, error: delErr.message };
    deletedMatches = deleted?.length ?? 0;
  }

  const { error: upErr } = await supabase
    .from("tournament_participants")
    .update({ withdrawn: true } as never)
    .eq("id", v.participant_id);
  if (upErr) return { ok: false, error: upErr.message };

  // Pure round-robin finishes automatically once no pending match is left;
  // normally setMatchScore handles that, but a withdrawal can remove the
  // last pending matches without any score ever being entered.
  if (t.format === "round_robin") {
    const { data: remaining } = (await supabase
      .from("matches")
      .select("id")
      .eq("tournament_id", v.tournament_id)
      .eq("outcome", "pending")
      .limit(1)) as { data: Array<{ id: string }> | null };
    if ((remaining?.length ?? 0) === 0) {
      await supabase
        .from("tournaments")
        .update({ status: "finished" } as never)
        .eq("id", v.tournament_id);
    }
  }

  revalidatePath(`/me/tournaments/organized/${v.tournament_id}`);
  revalidatePath(`/tournaments/${v.tournament_id}`);
  return { ok: true, deletedMatches };
}

// =============================================================================
// Bracket generation (single elimination + round-robin)
// =============================================================================

// Names + current Elo for a set of players via the RLS-exposed
// `public_player_basic` view. The raw `profiles` table is self-read-only, so
// joining it from participant queries would yield nulls for everyone except
// the caller (and Elo seeding would degrade to random).
async function loadPlayerBasics(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  playerIds: string[],
): Promise<
  Map<
    string,
    {
      display_name: string | null;
      avatar_url: string | null;
      current_elo: number | null;
      current_elo_doubles: number | null;
    }
  >
> {
  const unique = Array.from(new Set(playerIds));
  if (unique.length === 0) return new Map();
  const [{ data }, ltInfo] = await Promise.all([
    supabase
      .from("public_player_basic")
      .select("id, display_name, avatar_url, current_elo, current_elo_doubles")
      .in("id", unique) as Promise<{
      data: Array<{
        id: string;
        display_name: string | null;
        avatar_url: string | null;
        current_elo: number | null;
        current_elo_doubles: number | null;
      }> | null;
    }>,
    loadPlayerLtInfo(supabase, unique),
  ]);
  return new Map(
    (data ?? []).map((b) => {
      // Guests have no PlayTennis Elo: seed them by their LT rating when linked.
      const info = ltInfo.get(b.id);
      const guestLt = info?.isGuest ? info.lt : null;
      return [
        b.id,
        {
          display_name: b.display_name,
          avatar_url: b.avatar_url,
          current_elo: guestLt?.elo ?? b.current_elo,
          current_elo_doubles: guestLt?.eloDoubles ?? b.current_elo_doubles,
        },
      ];
    }),
  );
}

type BracketPlanRow = {
  tournament_id: string;
  round: number;
  bracket_slot: number;
  p1_id: string | null;
  p2_id: string | null;
  is_doubles: boolean;
  p1_partner_id: string | null;
  p2_partner_id: string | null;
  outcome: "pending" | "walkover_p1";
  winner_side: "p1" | null;
  match_rules: MatchRules;
};

/**
 * The matches a knockout or round-robin draw creates. Reads only: the draw
 * inserts these rows, the confirmation before it counts who they concern.
 */
async function planBracket(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  t: {
    id: string;
    format: TournamentFormat;
    discipline: TournamentDiscipline;
    draw_method: SeedingMethod | null;
    match_rules: MatchRules;
  },
  opts: { method?: SeedingMethod; rngSeed?: number },
): Promise<
  | { ok: true; rows: BracketPlanRow[]; isDoubles: boolean; people: string[] }
  | { ok: false; error: string }
> {
  // Only APPROVED, non-withdrawn players land in the bracket.
  // NOTE: no `profiles` join — `profiles_self_read` RLS would return null for
  // every participant except the caller, silently degrading rating-based
  // seeding to "everyone is 1000". Use the RLS-exposed projection instead
  // (same pattern as loadTournamentDetail).
  const { data: parts } = (await supabase
    .from("tournament_participants")
    .select("player_id, partner_id, seed, withdrawn, status")
    .eq("tournament_id", t.id)
    .eq("status", "approved")
    .eq("withdrawn", false)) as {
    data: Array<{
      player_id: string;
      partner_id: string | null;
      seed: number | null;
      withdrawn: boolean;
      status: ParticipantStatus;
    }> | null;
  };

  const isDoubles = t.discipline === "doubles";
  // Doubles draws are keyed by the pair captain (player_id); the partner is
  // re-attached to every match row via this map.
  const partnerByCaptain = new Map<string, string>();
  if (isDoubles) {
    for (const p of parts ?? []) {
      if (!p.partner_id) return { ok: false, error: "pair_incomplete" };
      partnerByCaptain.set(p.player_id, p.partner_id);
    }
  }

  const basicById = await loadPlayerBasics(
    supabase,
    (parts ?? []).flatMap((p) => [p.player_id, p.partner_id]).filter((x): x is string => !!x),
  );
  const players: DrawPlayer[] = (parts ?? []).map((p) => {
    const b = basicById.get(p.player_id);
    const partner = p.partner_id ? basicById.get(p.partner_id) : undefined;
    return {
      id: p.player_id,
      display_name: b?.display_name ?? null,
      // Rating seeding: doubles pairs seed by their average doubles Elo.
      current_elo: isDoubles
        ? pairSeedElo(b?.current_elo_doubles ?? null, partner?.current_elo_doubles ?? null)
        : (b?.current_elo ?? 1000),
    };
  });
  if (players.length < 2) return { ok: false, error: "need_at_least_2_players" };

  const method: SeedingMethod = opts.method ?? t.draw_method ?? "rating";
  let orderedPlayers = players;
  if (method === "manual") {
    const seeded = (parts ?? [])
      .filter((p) => p.seed != null)
      .sort((a, b) => a.seed! - b.seed!)
      .map((p) => p.player_id);
    const unseeded = (parts ?? []).filter((p) => p.seed == null).map((p) => p.player_id);
    const ordering = [...seeded, ...unseeded];
    const byId = new Map(players.map((p) => [p.id, p] as const));
    orderedPlayers = ordering.map((id) => byId.get(id)!).filter(Boolean);
  }

  // Partner columns for a bracket side; no-ops for singles tournaments.
  const pairCols = (p1: string | null, p2: string | null) => ({
    is_doubles: isDoubles,
    p1_partner_id: isDoubles && p1 ? (partnerByCaptain.get(p1) ?? null) : null,
    p2_partner_id: isDoubles && p2 ? (partnerByCaptain.get(p2) ?? null) : null,
  });

  let rows: BracketPlanRow[];

  if (t.format === "round_robin") {
    const { matches } = buildRoundRobinSchedule(orderedPlayers);
    rows = matches.map((m) => ({
      tournament_id: t.id,
      round: m.round,
      bracket_slot: m.bracket_slot,
      p1_id: m.p1_id,
      p2_id: m.p2_id,
      ...pairCols(m.p1_id, m.p2_id),
      outcome: "pending" as const,
      winner_side: null,
      match_rules: t.match_rules,
    }));
  } else {
    const { matches } = buildSingleEliminationBracket({
      players: orderedPlayers,
      method,
      rngSeed: opts.rngSeed ?? Date.now() % 1_000_000,
    });
    // Persist the FULL bracket skeleton (including matches whose sides are
    // still TBD — e.g. final waiting on semifinal winners). The `matches.p1_id`
    // column is nullable for exactly this reason; without these rows the UI
    // would only render round 1 and the final would silently disappear until
    // it bubbles up via propagation.
    rows = matches.map((m) => {
      const isAutoBye = m.round === 1 && (m.p1_id != null) !== (m.p2_id != null);
      // If round-1 had a bye, normalise so the present player sits in p1_id
      // and we can credit them an auto-win without a second row.
      const [p1, p2] =
        isAutoBye && m.p1_id == null && m.p2_id != null ? [m.p2_id, null] : [m.p1_id, m.p2_id];
      return {
        tournament_id: t.id,
        round: m.round,
        bracket_slot: m.bracket_slot,
        p1_id: p1,
        p2_id: p2,
        ...pairCols(p1, p2),
        outcome: isAutoBye ? ("walkover_p1" as const) : ("pending" as const),
        winner_side: isAutoBye ? ("p1" as const) : null,
        match_rules: t.match_rules,
      };
    });
  }

  const people = (parts ?? [])
    .flatMap((p) => [p.player_id, p.partner_id])
    .filter((x): x is string => !!x);
  return { ok: true, rows, isDoubles, people };
}

const PreviewFirstDrawSchema = z.object({
  tournament_id: z.string().uuid(),
  method: z.enum(SEEDING_METHODS).optional(),
});

export type FirstDrawPreview = {
  /** Approved entries that will be drawn; a doubles pair is one entry. */
  entries: number;
  isDoubles: boolean;
  /** Applications nobody has decided on. */
  pending: number;
  /** People who get a «new match» notification from this very draw. */
  notified: number;
  guests: number;
  /** Pass it to the draw, so a random draw is the one that was counted. */
  rngSeed: number;
};

/**
 * What the first draw is about to do, read when the organizer presses the
 * button. The page may be older than their last approval, and with byes or a
 * random draw only the planned pairs say who is notified.
 */
export async function previewFirstDraw(
  input: unknown,
): Promise<{ ok: true; data: FirstDrawPreview } | { ok: false; error: string }> {
  const parsed = PreviewFirstDrawSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;
  const id = parsed.data.tournament_id;

  const { data: t } = (await supabase
    .from("tournaments")
    .select("id, owner_id, format, discipline, draw_method, match_rules")
    .eq("id", id)
    .maybeSingle()) as {
    data: {
      id: string;
      owner_id: string;
      format: TournamentFormat;
      discipline: TournamentDiscipline;
      draw_method: SeedingMethod | null;
      match_rules: MatchRules;
    } | null;
  };
  if (!t) return { ok: false, error: "not_found" };
  const manage = await assertCanManageTournament(supabase, id, userId, t.owner_id);
  if (!manage.ok) return manage;

  const service = createSupabaseServiceClient();
  const rngSeed = Date.now() % 1_000_000;
  let people: string[];
  let entries: number;
  let isDoubles = t.discipline === "doubles";
  let notified: number | null = null;
  if (t.format === "group_playoff") {
    const drawn = await loadApprovedDrawPlayers(supabase, id, t.discipline);
    if (drawn.incomplete) return { ok: false, error: "pair_incomplete" };
    entries = drawn.players.length;
    people = [...drawn.players.map((p) => p.id), ...drawn.partnerByCaptain.values()];
  } else if (t.format === "single_elimination" || t.format === "round_robin") {
    const plan = await planBracket(supabase, t, { method: parsed.data.method, rngSeed });
    if (!plan.ok) return plan;
    people = plan.people;
    isDoubles = plan.isDoubles;
    entries = isDoubles ? people.length / 2 : people.length;
    const rows = await planTournamentMatchNotifications(
      service,
      id,
      plan.rows
        .filter((row) => row.outcome === "pending")
        .map((row) => ({ ...row, id: crypto.randomUUID(), stage: null })),
    );
    notified = countRecipients(rows);
  } else {
    return { ok: false, error: "format_not_supported_yet" };
  }

  const [{ count: guests }, { count: pending }] = (await Promise.all([
    service
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .in("id", people)
      .eq("is_guest", true),
    supabase
      .from("tournament_participants")
      .select("id", { count: "exact", head: true })
      .eq("tournament_id", id)
      .eq("status", "pending")
      .eq("withdrawn", false),
  ])) as unknown as Array<{ count: number | null }>;
  return {
    ok: true,
    data: {
      entries,
      isDoubles,
      pending: pending ?? 0,
      // In groups everyone has an opponent, so everyone with an account hears.
      notified: notified ?? people.length - (guests ?? 0),
      guests: guests ?? 0,
      rngSeed,
    },
  };
}

export async function generateBracket(
  tournamentId: string,
  opts: { method?: SeedingMethod; rngSeed?: number } = {},
): Promise<{ ok: true; matchesCount: number } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  const { data: t } = (await supabase
    .from("tournaments")
    .select("id, owner_id, format, discipline, status, draw_method, match_rules")
    .eq("id", tournamentId)
    .single()) as {
    data: {
      id: string;
      owner_id: string;
      format: TournamentFormat;
      discipline: TournamentDiscipline;
      status: TournamentStatus;
      draw_method: SeedingMethod | null;
      match_rules: MatchRules;
    } | null;
  };
  if (!t) return { ok: false, error: "not_found" };
  {
    const manage = await assertCanManageTournament(supabase, tournamentId, userId, t.owner_id);
    if (!manage.ok) return manage;
  }
  if (t.format !== "single_elimination" && t.format !== "round_robin") {
    // Hybrid (group_playoff) tournaments use generateGroups → closeGroupsAndStartPlayoff instead.
    return { ok: false, error: "format_not_supported_yet" };
  }
  if (t.status === "in_progress" || t.status === "finished") {
    return { ok: false, error: "already_started" };
  }

  const plan = await planBracket(supabase, t, opts);
  if (!plan.ok) return plan;
  const { rows, isDoubles } = plan;

  // Wipe any previous matches (re-draw before start is allowed).
  await supabase.from("matches").delete().eq("tournament_id", tournamentId);

  const { data: insertedMatches, error: insertErr } = (await supabase
    .from("matches")
    .insert(rows as never)
    .select("id, p1_id, p2_id, p1_partner_id, p2_partner_id, stage, outcome")) as {
    data: Array<{
      id: string;
      p1_id: string | null;
      p2_id: string | null;
      p1_partner_id: string | null;
      p2_partner_id: string | null;
      stage: string | null;
      outcome: string;
    }> | null;
    error: { message: string } | null;
  };
  if (insertErr) return { ok: false, error: insertErr.message };

  await supabase
    .from("tournaments")
    .update({ status: "in_progress" } as never)
    .eq("id", tournamentId);

  // «У тебя новый матч» for every real pair (byes/TBD slots are skipped).
  await notifyNewTournamentMatches(
    createSupabaseServiceClient(),
    tournamentId,
    (insertedMatches ?? [])
      .filter((r) => r.outcome === "pending")
      .map((r) => ({ ...r, is_doubles: isDoubles })),
  );

  revalidatePath(`/me/tournaments/organized/${tournamentId}`);
  return { ok: true, matchesCount: rows.length };
}

// =============================================================================
// Hybrid (group + playoff) flow
// =============================================================================

// Helpers shared by generate/close/move. For doubles tournaments the returned
// DrawPlayer is the pair CAPTAIN (rated by the pair's average doubles Elo) and
// `partnerByCaptain` re-attaches partners to match rows. `incomplete` flags a
// pair that is missing its partner — the caller must refuse to draw.
async function loadApprovedDrawPlayers(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  tournamentId: string,
  discipline: TournamentDiscipline,
): Promise<{
  players: DrawPlayer[];
  partnerByCaptain: Map<string, string>;
  incomplete: boolean;
}> {
  // Same RLS caveat as in generateBracket: read Elo via public_player_basic,
  // never via a `profiles` join.
  const { data } = (await supabase
    .from("tournament_participants")
    .select("player_id, partner_id, seed")
    .eq("tournament_id", tournamentId)
    .eq("status", "approved")
    .eq("withdrawn", false)) as {
    data: Array<{ player_id: string; partner_id: string | null; seed: number | null }> | null;
  };
  // Seeded participants first (seed ascending), unseeded keep DB order. This
  // makes method="manual" honor the organizer's seed numbers, same as the
  // single-elimination bracket does.
  const rows = (data ?? [])
    .map((r, i) => ({ ...r, _i: i }))
    .sort((a, b) => {
      if (a.seed != null && b.seed != null) return a.seed - b.seed;
      if (a.seed != null) return -1;
      if (b.seed != null) return 1;
      return a._i - b._i;
    });
  const isDoubles = discipline === "doubles";

  const partnerByCaptain = new Map<string, string>();
  let incomplete = false;
  if (isDoubles) {
    for (const r of rows) {
      if (!r.partner_id) incomplete = true;
      else partnerByCaptain.set(r.player_id, r.partner_id);
    }
  }

  const basicById = await loadPlayerBasics(
    supabase,
    rows.flatMap((r) => [r.player_id, r.partner_id]).filter((x): x is string => !!x),
  );
  const players = rows.map((r) => {
    const b = basicById.get(r.player_id);
    const partner = r.partner_id ? basicById.get(r.partner_id) : undefined;
    return {
      id: r.player_id,
      display_name: b?.display_name ?? null,
      current_elo: isDoubles
        ? pairSeedElo(b?.current_elo_doubles ?? null, partner?.current_elo_doubles ?? null)
        : (b?.current_elo ?? 1000),
    };
  });
  return { players, partnerByCaptain, incomplete };
}

function groupName(position: number): string {
  // 0 → A, 1 → B, …, 25 → Z, 26 → AA — supports up to 16 groups (≤ Z) plus margin.
  if (position < 26) return String.fromCharCode(65 + position);
  const tens = Math.floor(position / 26) - 1;
  const ones = position % 26;
  return String.fromCharCode(65 + tens) + String.fromCharCode(65 + ones);
}

/**
 * Shared tail of both group-generation flows (auto + manual): wipes any
 * previous groups/matches, creates fresh groups from the given buckets,
 * assigns participants, schedules round-robin matches inside each group and
 * bumps the tournament into in_progress.
 */
async function persistGroupStage(args: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
  tournamentId: string;
  buckets: GroupBucket[];
  partnerByCaptain: Map<string, string>;
  isDoubles: boolean;
  matchRules: MatchRules;
}): Promise<{ ok: true; matchesCount: number } | { ok: false; error: string }> {
  const { supabase, tournamentId, buckets, partnerByCaptain, isDoubles, matchRules } = args;

  // Wipe previous state (matches first, then groups; participants get their
  // group_id unset by the ON DELETE SET NULL FK).
  await supabase.from("matches").delete().eq("tournament_id", tournamentId);
  await supabase.from("tournament_groups").delete().eq("tournament_id", tournamentId);

  // Create fresh groups.
  const groupRows = buckets.map((b) => ({
    tournament_id: tournamentId,
    name: groupName(b.position),
    position: b.position,
  }));
  const { data: insertedGroups, error: gErr } = (await supabase
    .from("tournament_groups")
    .insert(groupRows as never)
    .select("id, position")) as {
    data: Array<{ id: string; position: number }> | null;
    error: { message: string } | null;
  };
  if (gErr || !insertedGroups) {
    return { ok: false, error: gErr?.message ?? "groups_insert_failed" };
  }
  const groupIdByPosition = new Map(insertedGroups.map((g) => [g.position, g.id] as const));

  // Assign group_id on tournament_participants.
  for (const b of buckets) {
    const gid = groupIdByPosition.get(b.position);
    if (!gid) continue;
    if (b.players.length === 0) continue;
    const ids = b.players.map((p) => p.id);
    const { error: upErr } = await supabase
      .from("tournament_participants")
      .update({ group_id: gid } as never)
      .eq("tournament_id", tournamentId)
      .in("player_id", ids);
    if (upErr) return { ok: false, error: upErr.message };
  }

  // Schedule round-robin matches inside each group.
  type MatchInsert = {
    tournament_id: string;
    round: number;
    bracket_slot: number;
    p1_id: string;
    p2_id: string | null;
    is_doubles: boolean;
    p1_partner_id: string | null;
    p2_partner_id: string | null;
    outcome: "pending";
    winner_side: null;
    match_rules: MatchRules;
    stage: "group";
    group_id: string;
  };
  const matchRows: MatchInsert[] = [];
  for (const b of buckets) {
    if (b.players.length < 2) continue;
    const gid = groupIdByPosition.get(b.position)!;
    const { matches } = buildRoundRobinSchedule(b.players);
    for (const m of matches) {
      matchRows.push({
        tournament_id: tournamentId,
        round: m.round,
        bracket_slot: m.bracket_slot,
        p1_id: m.p1_id,
        p2_id: m.p2_id,
        is_doubles: isDoubles,
        p1_partner_id: isDoubles ? (partnerByCaptain.get(m.p1_id) ?? null) : null,
        p2_partner_id: isDoubles && m.p2_id ? (partnerByCaptain.get(m.p2_id) ?? null) : null,
        outcome: "pending",
        winner_side: null,
        match_rules: matchRules,
        stage: "group",
        group_id: gid,
      });
    }
  }
  if (matchRows.length > 0) {
    const { data: insertedMatches, error: mErr } = (await supabase
      .from("matches")
      .insert(matchRows as never)
      .select("id, p1_id, p2_id, p1_partner_id, p2_partner_id, stage")) as {
      data: Array<{
        id: string;
        p1_id: string | null;
        p2_id: string | null;
        p1_partner_id: string | null;
        p2_partner_id: string | null;
        stage: string | null;
      }> | null;
      error: { message: string } | null;
    };
    if (mErr) return { ok: false, error: mErr.message };
    // «У тебя новый матч» for every freshly formed pair — best-effort.
    await notifyNewTournamentMatches(
      createSupabaseServiceClient(),
      tournamentId,
      (insertedMatches ?? []).map((r) => ({ ...r, is_doubles: isDoubles })),
    );
  }

  await supabase
    .from("tournaments")
    .update({
      groups_count: buckets.length,
      // Clear any stale playoff/advance settings from a previous run.
      advance_per_group: null,
      playoff_size: null,
      status: "in_progress",
    } as never)
    .eq("id", tournamentId);

  revalidatePath(`/me/tournaments/organized/${tournamentId}`);
  return { ok: true, matchesCount: matchRows.length };
}

/**
 * Generate the group stage for a hybrid (group_playoff) tournament. Wipes any
 * previously generated groups / matches and starts fresh.
 *
 * Allowed when:
 *   – format = group_playoff,
 *   – status ∈ {draft, registration} (we'll bump it to in_progress here),
 *   – ≥ 2 approved players per group requested.
 */
export async function generateGroups(
  input: unknown,
): Promise<{ ok: true; groupsCount: number; matchesCount: number } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  const parsed = GenerateGroupsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "invalid" };
  const v = parsed.data;

  const { data: t } = (await supabase
    .from("tournaments")
    .select("id, owner_id, format, discipline, status, match_rules")
    .eq("id", v.tournament_id)
    .single()) as {
    data: {
      id: string;
      owner_id: string;
      format: TournamentFormat;
      discipline: TournamentDiscipline;
      status: TournamentStatus;
      match_rules: MatchRules;
    } | null;
  };
  if (!t) return { ok: false, error: "not_found" };
  {
    const manage = await assertCanManageTournament(supabase, t.id, userId, t.owner_id);
    if (!manage.ok) return manage;
  }
  if (t.format !== "group_playoff") return { ok: false, error: "format_not_group_playoff" };
  if (t.status === "finished") return { ok: false, error: "already_finished" };

  const { players, partnerByCaptain, incomplete } = await loadApprovedDrawPlayers(
    supabase,
    v.tournament_id,
    t.discipline,
  );
  if (incomplete) return { ok: false, error: "pair_incomplete" };
  if (players.length < v.groups_count * 2) {
    return { ok: false, error: "need_at_least_2_players_per_group" };
  }
  const isDoubles = t.discipline === "doubles";

  // Distribute players into buckets per the chosen method.
  const buckets = distributeIntoGroups({
    players,
    groupsCount: v.groups_count,
    method: v.method,
    rngSeed: v.rng_seed ?? Date.now() % 1_000_000,
  });

  const persisted = await persistGroupStage({
    supabase,
    tournamentId: v.tournament_id,
    buckets,
    partnerByCaptain,
    isDoubles,
    matchRules: t.match_rules,
  });
  if (!persisted.ok) return persisted;
  return { ok: true, groupsCount: v.groups_count, matchesCount: persisted.matchesCount };
}

/**
 * Fully manual variant of `generateGroups`: nothing is created up-front.
 * The organiser assigns EVERY approved participant (pair = one entry) to a
 * group index in the UI and confirms once; only then are the groups created
 * and the round-robin matches scheduled. The mapping is validated strictly:
 * it must cover exactly the set of approved active participants, indices
 * must be within range and every group must end up with ≥ 2 entries.
 */
export async function generateGroupsManual(
  input: unknown,
): Promise<{ ok: true; groupsCount: number; matchesCount: number } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  const parsed = GenerateGroupsManualSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "invalid" };
  const v = parsed.data;

  const { data: t } = (await supabase
    .from("tournaments")
    .select("id, owner_id, format, discipline, status, match_rules")
    .eq("id", v.tournament_id)
    .single()) as {
    data: {
      id: string;
      owner_id: string;
      format: TournamentFormat;
      discipline: TournamentDiscipline;
      status: TournamentStatus;
      match_rules: MatchRules;
    } | null;
  };
  if (!t) return { ok: false, error: "not_found" };
  {
    const manage = await assertCanManageTournament(supabase, t.id, userId, t.owner_id);
    if (!manage.ok) return manage;
  }
  if (t.format !== "group_playoff") return { ok: false, error: "format_not_group_playoff" };
  if (t.status === "finished") return { ok: false, error: "already_finished" };

  const { data: partData } = (await supabase
    .from("tournament_participants")
    .select("id, player_id, partner_id")
    .eq("tournament_id", v.tournament_id)
    .eq("status", "approved")
    .eq("withdrawn", false)) as {
    data: Array<{ id: string; player_id: string; partner_id: string | null }> | null;
  };
  const partRows = partData ?? [];
  const isDoubles = t.discipline === "doubles";

  const partnerByCaptain = new Map<string, string>();
  if (isDoubles) {
    for (const r of partRows) {
      if (!r.partner_id) return { ok: false, error: "pair_incomplete" };
      partnerByCaptain.set(r.player_id, r.partner_id);
    }
  }
  if (partRows.length < v.groups_count * 2) {
    return { ok: false, error: "need_at_least_2_players_per_group" };
  }

  // Translate participant ids → player ids (buckets & matches are keyed by
  // player_id everywhere else). Reject duplicates and stale/unknown ids so a
  // roster change between render and submit surfaces as a clear error.
  const playerIdByParticipantId = new Map(partRows.map((r) => [r.id, r.player_id] as const));
  const assignment = new Map<string, number>();
  for (const a of v.assignments) {
    const playerId = playerIdByParticipantId.get(a.participant_id);
    if (!playerId) return { ok: false, error: "assignment_unknown_player" };
    if (assignment.has(playerId)) return { ok: false, error: "assignment_duplicate" };
    assignment.set(playerId, a.group_index);
  }

  // Elo is irrelevant here — the organiser already decided the layout.
  const players: DrawPlayer[] = partRows.map((r) => ({
    id: r.player_id,
    display_name: null,
    current_elo: 0,
  }));

  const bucketed = bucketsFromManualAssignment({
    players,
    groupsCount: v.groups_count,
    assignment,
  });
  if (!bucketed.ok) return { ok: false, error: bucketed.error };

  const persisted = await persistGroupStage({
    supabase,
    tournamentId: v.tournament_id,
    buckets: bucketed.buckets,
    partnerByCaptain,
    isDoubles,
    matchRules: t.match_rules,
  });
  if (!persisted.ok) return persisted;
  return { ok: true, groupsCount: v.groups_count, matchesCount: persisted.matchesCount };
}

/**
 * Drag-and-drop a participant into a different group. Allowed only before any
 * group match has a result — once standings start forming the bracket history
 * would diverge.
 */
export async function reassignToGroup(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  const parsed = MoveToGroupSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;

  const { data: p } = (await supabase
    .from("tournament_participants")
    .select(
      "id, tournament_id, group_id, status, withdrawn, " +
        "tournaments!inner(id, owner_id, format, discipline)",
    )
    .eq("id", v.participant_id)
    .single()) as {
    data: {
      id: string;
      tournament_id: string;
      group_id: string | null;
      status: ParticipantStatus;
      withdrawn: boolean;
      tournaments: {
        id: string;
        owner_id: string;
        format: TournamentFormat;
        discipline: TournamentDiscipline;
      } | null;
    } | null;
  };
  if (!p || !p.tournaments) return { ok: false, error: "participant_not_found" };
  {
    const manage = await assertCanManageTournament(
      supabase,
      p.tournament_id,
      userId,
      p.tournaments.owner_id,
    );
    if (!manage.ok) return manage;
  }
  if (p.tournaments.format !== "group_playoff")
    return { ok: false, error: "format_not_group_playoff" };
  if (p.status !== "approved" || p.withdrawn)
    return { ok: false, error: "participant_not_approved" };

  // Confirm the target group belongs to the same tournament.
  const { data: targetGroup } = (await supabase
    .from("tournament_groups")
    .select("id, tournament_id")
    .eq("id", v.group_id)
    .single()) as { data: { id: string; tournament_id: string } | null };
  if (!targetGroup || targetGroup.tournament_id !== p.tournament_id) {
    return { ok: false, error: "group_not_in_tournament" };
  }
  if (targetGroup.id === p.group_id) return { ok: true };

  // Block reassignment if any group match already has a result.
  const { data: playedRows } = (await supabase
    .from("matches")
    .select("id")
    .eq("tournament_id", p.tournament_id)
    .eq("stage", "group")
    .neq("outcome", "pending")
    .limit(1)) as { data: Array<{ id: string }> | null };
  if ((playedRows?.length ?? 0) > 0) {
    return { ok: false, error: "group_matches_already_started" };
  }

  // Move the participant. The current player's old RR matches need to be
  // dropped (they were scheduled against the wrong group's roster); we'll
  // regenerate the affected groups' schedules below.
  const oldGroupId = p.group_id;
  await supabase
    .from("matches")
    .delete()
    .eq("tournament_id", p.tournament_id)
    .eq("stage", "group")
    .in("group_id", [oldGroupId, v.group_id].filter(Boolean) as string[]);

  const { error: upErr } = await supabase
    .from("tournament_participants")
    .update({ group_id: v.group_id } as never)
    .eq("id", v.participant_id);
  if (upErr) return { ok: false, error: upErr.message };

  // Re-schedule RR for both affected groups (old + new).
  const isDoubles = p.tournaments.discipline === "doubles";
  const affected = [oldGroupId, v.group_id].filter((g): g is string => Boolean(g));
  for (const gid of affected) {
    const { data: members } = (await supabase
      .from("tournament_participants")
      .select("player_id, partner_id")
      .eq("tournament_id", p.tournament_id)
      .eq("group_id", gid)
      .eq("status", "approved")
      .eq("withdrawn", false)) as {
      data: Array<{ player_id: string; partner_id: string | null }> | null;
    };
    const memberRows = members ?? [];
    const partnerByCaptain = new Map<string, string>();
    if (isDoubles) {
      for (const m of memberRows) {
        if (m.partner_id) partnerByCaptain.set(m.player_id, m.partner_id);
      }
    }
    const memberIds = memberRows.map((m) => m.player_id);
    const memberBasics = await loadPlayerBasics(
      supabase,
      memberRows.flatMap((m) => [m.player_id, m.partner_id]).filter((x): x is string => !!x),
    );
    const roster: DrawPlayer[] = memberIds.map((id) => {
      const b = memberBasics.get(id);
      const partnerId = partnerByCaptain.get(id) ?? null;
      const partner = partnerId ? memberBasics.get(partnerId) : undefined;
      return {
        id,
        display_name: b?.display_name ?? null,
        current_elo: isDoubles
          ? pairSeedElo(b?.current_elo_doubles ?? null, partner?.current_elo_doubles ?? null)
          : (b?.current_elo ?? 1000),
      };
    });
    if (roster.length < 2) continue;

    const { data: tt } = (await supabase
      .from("tournaments")
      .select("match_rules")
      .eq("id", p.tournament_id)
      .single()) as { data: { match_rules: MatchRules } | null };
    if (!tt) continue;

    const { matches } = buildRoundRobinSchedule(roster);
    const rows = matches.map((m) => ({
      tournament_id: p.tournament_id,
      round: m.round,
      bracket_slot: m.bracket_slot,
      p1_id: m.p1_id,
      p2_id: m.p2_id,
      is_doubles: isDoubles,
      p1_partner_id: isDoubles ? (partnerByCaptain.get(m.p1_id) ?? null) : null,
      p2_partner_id: isDoubles ? (partnerByCaptain.get(m.p2_id) ?? null) : null,
      outcome: "pending" as const,
      winner_side: null,
      match_rules: tt.match_rules,
      stage: "group" as const,
      group_id: gid,
    }));
    await supabase.from("matches").insert(rows as never);
  }

  revalidatePath(`/me/tournaments/organized/${p.tournament_id}`);
  return { ok: true };
}

/**
 * Late add during the group stage of a RUNNING hybrid tournament: the
 * organizer picks the player (or pair) and the target group in one step.
 * Round-robin matches against every current group member are appended as
 * extra rounds — already-played matches of the group are never touched.
 * Locked once the playoff bracket is seeded.
 */
export async function addParticipantToGroup(
  input: unknown,
): Promise<{ ok: true; id: string; matchesCount: number } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  const parsed = AddParticipantToGroupSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;

  const { data: t } = (await supabase
    .from("tournaments")
    .select("id, owner_id, status, format, discipline, max_participants, match_rules")
    .eq("id", v.tournament_id)
    .single()) as {
    data: {
      id: string;
      owner_id: string;
      status: TournamentStatus;
      format: TournamentFormat;
      discipline: TournamentDiscipline;
      max_participants: number | null;
      match_rules: MatchRules;
    } | null;
  };
  if (!t) return { ok: false, error: "tournament_not_found" };
  const manage = await assertCanManageTournament(supabase, t.id, userId, t.owner_id);
  if (!manage.ok) return manage;
  if (t.format !== "group_playoff") return { ok: false, error: "format_not_group_playoff" };
  if (t.status !== "in_progress") return { ok: false, error: "tournament_not_in_progress" };
  if (await hasPlayoffMatches(supabase, v.tournament_id)) {
    return { ok: false, error: "playoff_already_started" };
  }

  const { data: targetGroup } = (await supabase
    .from("tournament_groups")
    .select("id, tournament_id")
    .eq("id", v.group_id)
    .single()) as { data: { id: string; tournament_id: string } | null };
  if (!targetGroup || targetGroup.tournament_id !== v.tournament_id) {
    return { ok: false, error: "group_not_in_tournament" };
  }

  const isDoubles = t.discipline === "doubles";
  let partnerId: string | null = null;
  if (isDoubles) {
    const { data: existing } = (await supabase
      .from("tournament_participants")
      .select("player_id, partner_id")
      .eq("tournament_id", v.tournament_id)) as {
      data: Array<{ player_id: string; partner_id: string | null }> | null;
    };
    const pair = validatePairRegistration({
      captainId: v.player_id,
      partnerId: v.partner_id,
      existing: existing ?? [],
    });
    if (!pair.ok) return { ok: false, error: pair.error };
    partnerId = pair.partnerId;
  }

  if (t.max_participants != null) {
    const { data: cnt } = (await supabase
      .from("tournament_participants")
      .select("id")
      .eq("tournament_id", v.tournament_id)
      .eq("status", "approved")
      .eq("withdrawn", false)) as { data: Array<{ id: string }> | null };
    if ((cnt?.length ?? 0) >= t.max_participants) {
      return { ok: false, error: "tournament_full" };
    }
  }

  // Snapshot the group roster BEFORE inserting the new row.
  const { data: members } = (await supabase
    .from("tournament_participants")
    .select("player_id, partner_id")
    .eq("tournament_id", v.tournament_id)
    .eq("group_id", v.group_id)
    .eq("status", "approved")
    .eq("withdrawn", false)) as {
    data: Array<{ player_id: string; partner_id: string | null }> | null;
  };
  const memberRows = (members ?? []).filter((m) => m.player_id !== v.player_id);

  const { data: inserted, error: insErr } = (await supabase
    .from("tournament_participants")
    .insert({
      tournament_id: v.tournament_id,
      player_id: v.player_id,
      partner_id: partnerId,
      status: "approved",
      group_id: v.group_id,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any)
    .select("id")
    .single()) as { data: { id: string } | null; error: { message: string } | null };
  if (insErr || !inserted) {
    return { ok: false, error: insErr?.message ?? "insert_failed" };
  }

  // Append the new player's matches after the group's last scheduled round.
  const { data: lastRound } = (await supabase
    .from("matches")
    .select("round")
    .eq("tournament_id", v.tournament_id)
    .eq("group_id", v.group_id)
    .order("round", { ascending: false })
    .limit(1)
    .maybeSingle()) as { data: { round: number | null } | null };
  const startRound = (lastRound?.round ?? 0) + 1;

  const newMatches = buildMatchesForNewGroupMember({
    newPlayerId: v.player_id,
    memberIds: memberRows.map((m) => m.player_id),
    startRound,
  });

  if (newMatches.length > 0) {
    const partnerByCaptain = new Map<string, string>();
    if (isDoubles) {
      for (const m of memberRows) {
        if (m.partner_id) partnerByCaptain.set(m.player_id, m.partner_id);
      }
      if (partnerId) partnerByCaptain.set(v.player_id, partnerId);
    }
    const rows = newMatches.map((m) => ({
      tournament_id: v.tournament_id,
      round: m.round,
      bracket_slot: m.bracket_slot,
      p1_id: m.p1_id,
      p2_id: m.p2_id,
      is_doubles: isDoubles,
      p1_partner_id: isDoubles ? (partnerByCaptain.get(m.p1_id) ?? null) : null,
      p2_partner_id: isDoubles ? (partnerByCaptain.get(m.p2_id) ?? null) : null,
      outcome: "pending" as const,
      winner_side: null,
      match_rules: t.match_rules,
      stage: "group" as const,
      group_id: v.group_id,
    }));
    const { data: insertedMatches, error: mErr } = (await supabase
      .from("matches")
      .insert(rows as never)
      .select("id, p1_id, p2_id, p1_partner_id, p2_partner_id, stage")) as {
      data: Array<{
        id: string;
        p1_id: string | null;
        p2_id: string | null;
        p1_partner_id: string | null;
        p2_partner_id: string | null;
        stage: string | null;
      }> | null;
      error: { message: string } | null;
    };
    if (mErr) return { ok: false, error: mErr.message };
    await notifyNewTournamentMatches(
      createSupabaseServiceClient(),
      v.tournament_id,
      (insertedMatches ?? []).map((r) => ({ ...r, is_doubles: isDoubles })),
    );
  }

  revalidatePath(`/me/tournaments/organized/${v.tournament_id}`);
  revalidatePath(`/tournaments/${v.tournament_id}`);
  return { ok: true, id: inserted.id, matchesCount: newMatches.length };
}

/**
 * Close the group stage and generate the playoff bracket. Top-N players from
 * every group qualify (N = advance_per_group), optionally joined by the K
 * best players who finished (N+1)-th in their groups ("best runner-up",
 * K = extra_qualifiers) — compared by the same record metrics as the group
 * standings. The playoff is a standard single-elimination bracket built via
 * `buildSingleEliminationBracket` with method="manual" so cross-bracket
 * seeding is preserved (A1 vs B2, B1 vs A2, etc); best runners-up are seeded
 * as the last tier. When `third_place_match` is on, an extra match is
 * inserted to be filled by the two losing semi-finalists.
 */
export async function closeGroupsAndStartPlayoff(
  input: unknown,
): Promise<
  { ok: true; playoffMatches: number; thirdPlaceMatch: boolean } | { ok: false; error: string }
> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  const parsed = CloseGroupsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "invalid" };
  const v = parsed.data;

  const { data: t } = (await supabase
    .from("tournaments")
    .select(
      "id, owner_id, format, discipline, status, match_rules, groups_count, third_place_match",
    )
    .eq("id", v.tournament_id)
    .single()) as {
    data: {
      id: string;
      owner_id: string;
      format: TournamentFormat;
      discipline: TournamentDiscipline;
      status: TournamentStatus;
      match_rules: MatchRules;
      groups_count: number | null;
      third_place_match: boolean;
    } | null;
  };
  if (!t) return { ok: false, error: "not_found" };
  {
    const manage = await assertCanManageTournament(supabase, t.id, userId, t.owner_id);
    if (!manage.ok) return manage;
  }
  if (t.format !== "group_playoff") return { ok: false, error: "format_not_group_playoff" };
  if (t.groups_count == null) return { ok: false, error: "groups_not_generated" };

  const qualifiersTotal = t.groups_count * v.advance_per_group + v.extra_qualifiers;
  if (qualifiersTotal > v.playoff_size) {
    return { ok: false, error: "playoff_size_too_small" };
  }

  // Re-closing (re-seeding the playoff) is allowed only while NO playoff or
  // third-place match has been scored — a scored match already moved Elo.
  const { data: scoredPlayoff } = (await supabase
    .from("matches")
    .select("id")
    .eq("tournament_id", v.tournament_id)
    .in("stage", ["playoff", "third_place"])
    .not("played_at", "is", null)
    .limit(1)) as { data: Array<{ id: string }> | null };
  if ((scoredPlayoff?.length ?? 0) > 0) {
    return { ok: false, error: "playoff_already_scored" };
  }

  // Bail out if any group match is still pending.
  const { data: pending } = (await supabase
    .from("matches")
    .select("id")
    .eq("tournament_id", v.tournament_id)
    .eq("stage", "group")
    .eq("outcome", "pending")
    .limit(1)) as { data: Array<{ id: string }> | null };
  if ((pending?.length ?? 0) > 0) {
    return { ok: false, error: "group_matches_pending" };
  }

  // Compute per-group standings → take top-N.
  const { data: groups } = (await supabase
    .from("tournament_groups")
    .select("id, position")
    .eq("tournament_id", v.tournament_id)
    .order("position", { ascending: true })) as {
    data: Array<{ id: string; position: number }> | null;
  };

  // Pre-load every approved player's profile once for the bracket display.
  const {
    players: allPlayers,
    partnerByCaptain,
    incomplete,
  } = await loadApprovedDrawPlayers(supabase, v.tournament_id, t.discipline);
  if (incomplete) return { ok: false, error: "pair_incomplete" };
  const isDoubles = t.discipline === "doubles";
  const playerById = new Map(allPlayers.map((p) => [p.id, p] as const));

  const qualifiers: GroupQualifier[] = [];
  // Players who finished one place below the cut — candidates for the
  // "best runner-up" extra slots.
  const runnerUpPool: GroupQualifier[] = [];
  for (const g of groups ?? []) {
    const { data: members } = (await supabase
      .from("tournament_participants")
      .select("player_id")
      .eq("tournament_id", v.tournament_id)
      .eq("group_id", g.id)
      .eq("status", "approved")
      .eq("withdrawn", false)) as { data: Array<{ player_id: string }> | null };
    const ids = (members ?? []).map((m) => m.player_id);
    // A group left with <2 players (e.g. after manual moves) has no matches at
    // all — its lone player would "qualify" without playing. Refuse to close.
    if (ids.length < 2) return { ok: false, error: "group_too_small" };

    const { data: groupMatches } = (await supabase
      .from("matches")
      .select("p1_id, p2_id, winner_side, outcome, sets")
      .eq("tournament_id", v.tournament_id)
      .eq("group_id", g.id)) as {
      data: Array<{
        p1_id: string;
        p2_id: string | null;
        winner_side: "p1" | "p2" | null;
        outcome: string;
        sets: Array<{ p1: number; p2: number }> | null;
      }> | null;
    };

    const standings = computeRoundRobinStandings(
      ids,
      (groupMatches ?? [])
        .filter((m) => m.p2_id != null)
        .map((m) => ({
          p1_id: m.p1_id,
          p2_id: m.p2_id as string,
          winner_side: m.winner_side,
          outcome: m.outcome,
          sets: m.sets,
        })),
    );
    standings.slice(0, v.advance_per_group + 1).forEach((row, idx) => {
      const player = playerById.get(row.player_id);
      if (!player) return;
      const entry: GroupQualifier = {
        group_position: g.position,
        rank: row.position,
        player,
        // Group-stage record → fair cross-group seeding inside a rank tier
        // (byes go to the best group winners, not to group A by default) and
        // the cross-group comparison of runner-up candidates.
        stats: {
          wins: row.wins,
          set_diff: row.sets_won - row.sets_lost,
          game_diff: row.games_won - row.games_lost,
        },
      };
      if (idx < v.advance_per_group) qualifiers.push(entry);
      else runnerUpPool.push(entry);
    });
  }

  if (v.extra_qualifiers > 0) {
    if (runnerUpPool.length < v.extra_qualifiers) {
      return { ok: false, error: "not_enough_extra_candidates" };
    }
    // Best runners-up join as the LAST rank tier (rank = advance+1), so
    // orderQualifiersForPlayoff seeds them below every direct qualifier.
    qualifiers.push(...pickBestRunnersUp(runnerUpPool, v.extra_qualifiers));
  }

  if (qualifiers.length < 2) {
    return { ok: false, error: "not_enough_qualifiers" };
  }

  // Wipe any previous playoff/third-place matches (e.g. from a re-close).
  await supabase
    .from("matches")
    .delete()
    .eq("tournament_id", v.tournament_id)
    .in("stage", ["playoff", "third_place"]);

  // Cross-bracket seeding via buildSingleEliminationBracket(method=manual).
  // The chosen playoff_size is honored: extra slots become byes for the top
  // seeds, so "start from the quarterfinals" really starts there.
  const orderedPlayers = orderQualifiersForPlayoff(qualifiers, v.playoff_size);
  const { matches, totalRounds } = buildSingleEliminationBracket({
    players: orderedPlayers,
    method: "manual",
    bracketSize: v.playoff_size,
  });

  // Persist the FULL playoff skeleton, including round 2+ rows where both
  // sides are still TBD. Without these rows the bracket UI would only render
  // round 1 (semifinals) and the final would silently disappear until the
  // propagation in `setMatchScore` created it — which it didn't, because
  // `matches.p1_id` used to be NOT NULL.
  const baseRows = matches.map((m) => {
    const isAutoBye = m.round === 1 && (m.p1_id != null) !== (m.p2_id != null);
    // Round-1 bye normalisation: present player to p1_id, auto-credit them.
    const [p1, p2] =
      isAutoBye && m.p1_id == null && m.p2_id != null ? [m.p2_id, null] : [m.p1_id, m.p2_id];
    return {
      tournament_id: v.tournament_id,
      round: m.round,
      bracket_slot: m.bracket_slot,
      p1_id: p1,
      p2_id: p2,
      is_doubles: isDoubles,
      p1_partner_id: isDoubles && p1 ? (partnerByCaptain.get(p1) ?? null) : null,
      p2_partner_id: isDoubles && p2 ? (partnerByCaptain.get(p2) ?? null) : null,
      outcome: isAutoBye ? "walkover_p1" : "pending",
      winner_side: isAutoBye ? "p1" : null,
      match_rules: t.match_rules,
      stage: "playoff" as const,
      group_id: null as string | null,
    };
  });

  const { data: insertedPlayoff, error: insertErr } = (await supabase
    .from("matches")
    .insert(baseRows as never)
    .select("id, p1_id, p2_id, p1_partner_id, p2_partner_id, stage, outcome")) as {
    data: Array<{
      id: string;
      p1_id: string | null;
      p2_id: string | null;
      p1_partner_id: string | null;
      p2_partner_id: string | null;
      stage: string | null;
      outcome: string;
    }> | null;
    error: { message: string } | null;
  };
  if (insertErr) return { ok: false, error: insertErr.message };

  // «У тебя новый матч» for every seeded round-1 pair (byes/TBD skipped).
  await notifyNewTournamentMatches(
    createSupabaseServiceClient(),
    v.tournament_id,
    (insertedPlayoff ?? [])
      .filter((r) => r.outcome === "pending")
      .map((r) => ({ ...r, is_doubles: isDoubles })),
  );

  // Insert a 3rd-place match if requested AND the bracket has semis to feed it.
  let thirdPlaceInserted = false;
  if (t.third_place_match && totalRounds >= 2) {
    const semiRound = totalRounds - 1;
    const { error: tpErr } = await supabase.from("matches").insert({
      tournament_id: v.tournament_id,
      round: semiRound, // visual placement next to the SFs; filled when both end
      bracket_slot: 99, // sentinel slot — clearly outside the main tree
      p1_id: null,
      p2_id: null,
      is_doubles: isDoubles,
      p1_partner_id: null,
      p2_partner_id: null,
      outcome: "pending",
      winner_side: null,
      match_rules: t.match_rules,
      stage: "third_place",
      group_id: null,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    if (tpErr) return { ok: false, error: tpErr.message };
    thirdPlaceInserted = true;
  }

  await supabase
    .from("tournaments")
    .update({
      advance_per_group: v.advance_per_group,
      playoff_size: v.playoff_size,
    } as never)
    .eq("id", v.tournament_id);

  revalidatePath(`/me/tournaments/organized/${v.tournament_id}`);
  return {
    ok: true,
    playoffMatches: baseRows.length,
    thirdPlaceMatch: thirdPlaceInserted,
  };
}

// =============================================================================
// 3rd-place match toggle — flips tournaments.third_place_match while the
// tournament runs (the edit form is locked once status = in_progress).
// =============================================================================

/**
 * Enable / disable the 3rd-place match of a hybrid tournament mid-flight.
 *
 * Enabling: sets the flag; when the playoff is already seeded the match is
 * created immediately and pre-filled with the losers of every decided
 * semifinal (both known → the pair is notified via the outbox). With no
 * playoff yet, `closeGroupsAndStartPlayoff` will create the match later.
 * A playoff seeded as a lone final has no semifinals to feed the match —
 * refused with `no_semifinals`.
 *
 * Disabling: deletes the (unplayed) 3rd-place match and clears the flag.
 * A played match is refused with `third_place_already_played` — the
 * organizer has to reset its score first. When the final is already decided,
 * dropping the pending 3rd-place match finishes the tournament.
 */
export async function setThirdPlaceMatch(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  const parsed = ToggleThirdPlaceSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;

  const { data: t } = (await supabase
    .from("tournaments")
    .select("id, owner_id, format, discipline, status, match_rules, third_place_match")
    .eq("id", v.tournament_id)
    .single()) as {
    data: {
      id: string;
      owner_id: string;
      format: TournamentFormat;
      discipline: TournamentDiscipline;
      status: TournamentStatus;
      match_rules: MatchRules;
      third_place_match: boolean;
    } | null;
  };
  if (!t) return { ok: false, error: "not_found" };
  {
    const manage = await assertCanManageTournament(supabase, t.id, userId, t.owner_id);
    if (!manage.ok) return manage;
  }
  if (t.format !== "group_playoff") return { ok: false, error: "format_not_group_playoff" };
  if (t.status === "finished") return { ok: false, error: "already_finished" };
  if (t.status === "cancelled") return { ok: false, error: "invalid_transition" };
  if (t.third_place_match === v.enabled) return { ok: true };

  // Final = the highest playoff round; null while the playoff isn't seeded.
  const { data: finalMatch } = (await supabase
    .from("matches")
    .select("round")
    .eq("tournament_id", v.tournament_id)
    .eq("stage", "playoff")
    .order("round", { ascending: false })
    .limit(1)
    .maybeSingle()) as { data: { round: number | null } | null };
  const finalRound = finalMatch?.round ?? null;

  const { data: tp } = (await supabase
    .from("matches")
    .select("id, p1_id, p2_id, outcome, winner_side")
    .eq("tournament_id", v.tournament_id)
    .eq("stage", "third_place")
    .maybeSingle()) as {
    data: {
      id: string;
      p1_id: string | null;
      p2_id: string | null;
      outcome: string;
      winner_side: "p1" | "p2" | null;
    } | null;
  };

  if (!v.enabled) {
    if (tp) {
      if (tp.outcome !== "pending" || tp.winner_side != null) {
        return { ok: false, error: "third_place_already_played" };
      }
      const { error: delErr } = await supabase.from("matches").delete().eq("id", tp.id);
      if (delErr) return { ok: false, error: delErr.message };
    }
    const { error: offErr } = await supabase
      .from("tournaments")
      .update({ third_place_match: false } as never)
      .eq("id", v.tournament_id);
    if (offErr) return { ok: false, error: offErr.message };

    // Without the 3rd-place match the playoff may already be fully decided
    // (final has a winner) — auto-finish, exactly like setMatchScore would.
    await maybeFinishEliminationTournament(supabase, v.tournament_id, true);

    revalidatePath(`/me/tournaments/organized/${v.tournament_id}`);
    return { ok: true };
  }

  // ── Enabling ──
  // A playoff seeded as a lone final (2 qualifiers) has no semifinals whose
  // losers could feed a 3rd-place match.
  if (finalRound != null && finalRound < 2) {
    return { ok: false, error: "no_semifinals" };
  }

  if (finalRound != null && !tp) {
    const semiRound = finalRound - 1;
    const { data: semis } = (await supabase
      .from("matches")
      .select("bracket_slot, p1_id, p2_id, p1_partner_id, p2_partner_id, winner_side")
      .eq("tournament_id", v.tournament_id)
      .eq("stage", "playoff")
      .eq("round", semiRound)
      .order("bracket_slot", { ascending: true })) as {
      data: Array<{
        bracket_slot: number;
        p1_id: string | null;
        p2_id: string | null;
        p1_partner_id: string | null;
        p2_partner_id: string | null;
        winner_side: "p1" | "p2" | null;
      }> | null;
    };

    const isDoubles = t.discipline === "doubles";
    // Losers of the already-decided semifinals, in bracket order (first
    // decided SF → p1, second → p2 — same order setMatchScore would use).
    // A bye "semifinal" has an empty losing side — nothing to seed.
    const losers: Array<{ id: string; partner: string | null }> = [];
    for (const sf of semis ?? []) {
      if (!sf.winner_side) continue;
      const loserId = sf.winner_side === "p1" ? sf.p2_id : sf.p1_id;
      const loserPartner = sf.winner_side === "p1" ? sf.p2_partner_id : sf.p1_partner_id;
      if (loserId) losers.push({ id: loserId, partner: loserPartner });
    }

    const row = {
      tournament_id: v.tournament_id,
      round: semiRound, // visual placement next to the SFs (same as closeGroups)
      bracket_slot: 99, // sentinel slot — clearly outside the main tree
      p1_id: losers[0]?.id ?? null,
      p2_id: losers[1]?.id ?? null,
      is_doubles: isDoubles,
      p1_partner_id: isDoubles ? (losers[0]?.partner ?? null) : null,
      p2_partner_id: isDoubles ? (losers[1]?.partner ?? null) : null,
      outcome: "pending",
      winner_side: null,
      match_rules: t.match_rules,
      stage: "third_place" as const,
      group_id: null as string | null,
    };
    const { data: inserted, error: insErr } = (await supabase
      .from("matches")
      .insert(row as never)
      .select("id")
      .single()) as { data: { id: string } | null; error: { message: string } | null };
    if (insErr) return { ok: false, error: insErr.message };

    // Both semifinal losers already known → «у тебя новый матч» right away.
    if (inserted && row.p1_id && row.p2_id) {
      await notifyNewTournamentMatches(createSupabaseServiceClient(), v.tournament_id, [
        {
          id: inserted.id,
          p1_id: row.p1_id,
          p2_id: row.p2_id,
          p1_partner_id: row.p1_partner_id,
          p2_partner_id: row.p2_partner_id,
          is_doubles: isDoubles,
          stage: "third_place",
        },
      ]);
    }
  }

  const { error: onErr } = await supabase
    .from("tournaments")
    .update({ third_place_match: true } as never)
    .eq("id", v.tournament_id);
  if (onErr) return { ok: false, error: onErr.message };

  revalidatePath(`/me/tournaments/organized/${v.tournament_id}`);
  return { ok: true };
}

// =============================================================================
// Score entry → updates match + propagates winner into the next round.
// =============================================================================

const LADDER_SPECIAL_OUTCOMES = ["retired_p1", "retired_p2", "walkover_p1", "walkover_p2"] as const;

export async function setMatchScore(
  input: unknown,
): Promise<
  { ok: true; eloP1Delta: number | null; eloP2Delta: number | null } | { ok: false; error: string }
> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  const parsed = ScoreFormSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "invalid" };
  }
  const v = parsed.data;

  const { data: m } = (await supabase
    .from("matches")
    .select(
      "id, tournament_id, round, bracket_slot, p1_id, p2_id, is_doubles, " +
        "p1_partner_id, p2_partner_id, stage, group_id, outcome, winner_side, " +
        "tournaments(owner_id, format, status)",
    )
    .eq("id", v.match_id)
    .single()) as {
    data: {
      id: string;
      tournament_id: string | null;
      round: number | null;
      bracket_slot: number | null;
      p1_id: string | null;
      p2_id: string | null;
      is_doubles: boolean;
      p1_partner_id: string | null;
      p2_partner_id: string | null;
      stage: MatchStage | null;
      group_id: string | null;
      outcome: string;
      winner_side: "p1" | "p2" | null;
      tournaments: {
        owner_id: string;
        format: TournamentFormat;
        status: TournamentStatus;
      } | null;
    } | null;
  };
  if (!m) return { ok: false, error: "match_not_found" };
  if (!m.tournament_id || !m.tournaments) {
    return { ok: false, error: "not_a_bracket_match" };
  }
  {
    const isCoAdmin =
      m.tournaments.owner_id !== userId &&
      (await isTournamentCoAdmin(supabase, m.tournament_id, userId));
    const isSiteAdmin =
      m.tournaments.owner_id !== userId && !isCoAdmin && (await callerIsSiteAdmin(supabase));
    const access = scoreEntryAccess({
      userId,
      ownerId: m.tournaments.owner_id,
      isCoAdmin,
      isSiteAdmin,
    });
    if (!access) return { ok: false, error: "not_owner" };
  }
  if (m.round == null || m.bracket_slot == null) {
    return { ok: false, error: "not_a_bracket_match" };
  }
  if (m.p1_id == null || m.p2_id == null) {
    // Bracket placeholder waiting on a previous round — can't score yet.
    return { ok: false, error: "match_not_ready" };
  }
  const isRoundRobin = m.tournaments.format === "round_robin" || m.stage === "group";

  // Drop trailing untouched "0:0" placeholder sets from the score widget.
  // Validation is deliberately loose (any non-negative game counts, see
  // score-validation.ts) — the only requirement for a "completed" match is a
  // determinable winner. Special outcomes (walkover / retired / DSQ) skip
  // validation — their score is whatever was played before the stoppage.
  const sets = [...v.sets];
  const isLadder = m.tournaments.format === "court_ladder";
  const ladderSpecial =
    isLadder &&
    LADDER_SPECIAL_OUTCOMES.includes(v.outcome as (typeof LADDER_SPECIAL_OUTCOMES)[number]);
  while (sets.length > (ladderSpecial ? 1 : 0)) {
    const last = sets[sets.length - 1];
    if (last.p1 === 0 && last.p2 === 0 && last.tb_p1 == null && last.tb_p2 == null) {
      sets.pop();
    } else {
      break;
    }
  }
  if (v.outcome === "completed") {
    const validation = validateScoreLoose(sets);
    if (!validation.ok) return { ok: false, error: validation.error };
  }

  const winner = computeWinnerSide({
    outcome: v.outcome,
    sets: sets.map((s) => ({ p1: s.p1, p2: s.p2 })),
  });
  if (v.outcome === "completed" && winner == null) {
    return { ok: false, error: "tied_score" };
  }

  // Court ladder: one open-tiebreak score per match (decisive point → no
  // ties). Retirement / walkover keep the points as they stood (level is
  // fine — the outcome names the loser). Points-only corrections are always
  // fine; flipping the winner would invalidate an already generated next round.
  if (isLadder) {
    if ((v.outcome !== "completed" && !ladderSpecial) || sets.length !== 1) {
      return { ok: false, error: "ladder_single_score_only" };
    }
    if (
      m.outcome !== "pending" &&
      m.winner_side !== winner &&
      (await ladderHasLaterRound(supabase, m.tournament_id, m.round))
    ) {
      return { ok: false, error: "ladder_next_round_exists" };
    }
  }

  // Elo writes (profiles + rating_history) are service-role-only by RLS, so
  // recalcs/reverts run with the service client. Ownership was verified above.
  const eloService = createSupabaseServiceClient();

  // Re-entering a score over an existing result: when the winner flips, roll
  // back the old result's side effects first (Elo deltas, next-round slot,
  // 3rd-place slot, auto-finish). Refused with `next_match_played` while the
  // downstream match already has its own result. When the winner stays the
  // same only the sets change — applied Elo remains valid as-is.
  if (m.outcome !== "pending" && m.winner_side !== winner) {
    const undo = await undoScoredMatchEffects(supabase, eloService, {
      id: m.id,
      tournament_id: m.tournament_id,
      round: m.round,
      bracket_slot: m.bracket_slot,
      is_doubles: m.is_doubles,
      p1_id: m.p1_id,
      p2_id: m.p2_id,
      p1_partner_id: m.p1_partner_id,
      p2_partner_id: m.p2_partner_id,
      stage: m.stage,
      winner_side: m.winner_side,
      format: m.tournaments.format,
      status: m.tournaments.status,
    });
    if (!undo.ok) return undo;
  }

  const { error: upErr } = await supabase
    .from("matches")
    .update({
      outcome: v.outcome,
      sets,
      winner_side: winner,
      played_at: new Date().toISOString(),
    } as never)
    .eq("id", v.match_id);
  if (upErr) return { ok: false, error: upErr.message };

  let eloP1Delta: number | null = null;
  let eloP2Delta: number | null = null;
  const recalc = await recalcMatchElo(eloService, v.match_id);
  if (recalc.ok && !recalc.skipped) {
    eloP1Delta = recalc.p1Delta;
    eloP2Delta = recalc.p2Delta;
  }

  // Per-club rating: a club tournament's matches feed that club's ladder.
  await recalcClubRatingsForMatch(eloService, v.match_id);

  if (isLadder) {
    await maybeFinishLadder(supabase, m.tournament_id);
    revalidatePath(`/me/tournaments/organized/${m.tournament_id}`);
    revalidatePath(`/tournaments/${m.tournament_id}`);
    return { ok: true, eloP1Delta, eloP2Delta };
  }

  // ── ROUND-ROBIN (pure RR tournaments and group-stage matches inside a hybrid)
  if (isRoundRobin) {
    // For a hybrid we only consider GROUP-stage matches; the playoff continues
    // even after every group match is in.
    const baseQuery = supabase
      .from("matches")
      .select("id", { count: "exact" })
      .eq("tournament_id", m.tournament_id)
      .eq("outcome", "pending");
    const { data: remaining } = (await (
      m.tournaments.format === "round_robin" ? baseQuery : baseQuery.eq("stage", "group")
    ).limit(1)) as { data: Array<{ id: string }> | null };

    if (!remaining || remaining.length === 0) {
      if (m.tournaments.format === "round_robin") {
        await supabase
          .from("tournaments")
          .update({ status: "finished" } as never)
          .eq("id", m.tournament_id);
      }
      // Hybrid: don't auto-finish — organiser still has to call
      // closeGroupsAndStartPlayoff() to seed the playoff.
    }

    // Hybrid whose playoff already finished: re-scoring a reset group match
    // re-opened the tournament — close it again once the playoff is resolved.
    // No-op while the playoff hasn't been seeded or decided yet.
    if (m.tournaments.format === "group_playoff") {
      await maybeFinishEliminationTournament(supabase, m.tournament_id, true);
    }

    revalidatePath(`/me/tournaments/organized/${m.tournament_id}`);
    return { ok: true, eloP1Delta, eloP2Delta };
  }

  // ── SINGLE-ELIMINATION (pure SE tournaments and playoff stage of a hybrid)
  // Either the legacy round-based propagation (stage = null) or the playoff
  // tree of a hybrid (stage = 'playoff'). Third-place matches don't propagate
  // anywhere — they're a leaf — so we skip propagation for stage='third_place'.
  if (m.stage !== "third_place") {
    const winnerId = winner === "p1" ? m.p1_id : m.p2_id;
    // Doubles: the whole PAIR advances, so the partner column travels along.
    const winnerPartnerId = winner === "p1" ? m.p1_partner_id : m.p2_partner_id;
    if (winnerId) {
      const nextRound = m.round + 1;
      const nextSlot = Math.ceil(m.bracket_slot / 2);
      const toP1 = m.bracket_slot % 2 === 1;

      // Look up the next match within the same tree (same stage). For legacy
      // tournaments stage is null on both sides, so we don't constrain by it.
      const nextQ = supabase
        .from("matches")
        .select("id, p1_id, p2_id, p1_partner_id, p2_partner_id")
        .eq("tournament_id", m.tournament_id)
        .eq("round", nextRound)
        .eq("bracket_slot", nextSlot);
      const { data: nextMatch } = (await (
        m.stage ? nextQ.eq("stage", m.stage) : nextQ.is("stage", null)
      ).maybeSingle()) as {
        data: {
          id: string;
          p1_id: string | null;
          p2_id: string | null;
          p1_partner_id: string | null;
          p2_partner_id: string | null;
        } | null;
      };

      // Re-saving the same result must not re-write the slot or spam the
      // "new match" notification — skip when the winner is already there.
      const alreadyPropagated =
        nextMatch != null && (toP1 ? nextMatch.p1_id : nextMatch.p2_id) === winnerId;
      if (nextMatch && !alreadyPropagated) {
        const patch = toP1
          ? { p1_id: winnerId, ...(m.is_doubles ? { p1_partner_id: winnerPartnerId } : {}) }
          : { p2_id: winnerId, ...(m.is_doubles ? { p2_partner_id: winnerPartnerId } : {}) };
        await supabase
          .from("matches")
          .update(patch as never)
          .eq("id", nextMatch.id);

        // The advanced winner may have completed the next-round pair —
        // notify both sides ("new match vs <opponent>"). Best-effort.
        const nextP1 = toP1 ? winnerId : nextMatch.p1_id;
        const nextP2 = toP1 ? nextMatch.p2_id : winnerId;
        if (nextP1 && nextP2) {
          await notifyNewTournamentMatches(eloService, m.tournament_id, [
            {
              id: nextMatch.id,
              p1_id: nextP1,
              p2_id: nextP2,
              p1_partner_id: toP1 ? winnerPartnerId : nextMatch.p1_partner_id,
              p2_partner_id: toP1 ? nextMatch.p2_partner_id : winnerPartnerId,
              is_doubles: m.is_doubles,
              stage: m.stage,
            },
          ]);
        }
      }
    }

    // If this was a semifinal of a hybrid playoff AND a third-place slot
    // exists, drop the LOSER into it (first arriving → p1, second → p2).
    if (m.stage === "playoff" && winner) {
      const { data: tInfo } = (await supabase
        .from("matches")
        .select("round")
        .eq("tournament_id", m.tournament_id)
        .eq("stage", "playoff")
        .order("round", { ascending: false })
        .limit(1)
        .maybeSingle()) as { data: { round: number } | null };
      const finalRound = tInfo?.round ?? null;

      if (finalRound != null && m.round === finalRound - 1) {
        const loserId = winner === "p1" ? m.p2_id : m.p1_id;
        const loserPartnerId = winner === "p1" ? m.p2_partner_id : m.p1_partner_id;
        if (loserId) {
          const { data: tp } = (await supabase
            .from("matches")
            .select("id, p1_id, p2_id, p1_partner_id, p2_partner_id")
            .eq("tournament_id", m.tournament_id)
            .eq("stage", "third_place")
            .maybeSingle()) as {
            data: {
              id: string;
              p1_id: string | null;
              p2_id: string | null;
              p1_partner_id: string | null;
              p2_partner_id: string | null;
            } | null;
          };
          // Skip when the loser already occupies a 3rd-place slot (re-saving
          // the same semifinal result) — avoids overwriting the other side.
          if (tp && tp.p1_id !== loserId && tp.p2_id !== loserId) {
            const toTpP1 = tp.p1_id == null;
            const patch = toTpP1
              ? {
                  p1_id: loserId,
                  ...(m.is_doubles ? { p1_partner_id: loserPartnerId } : {}),
                }
              : {
                  p2_id: loserId,
                  ...(m.is_doubles ? { p2_partner_id: loserPartnerId } : {}),
                };
            await supabase
              .from("matches")
              .update(patch as never)
              .eq("id", tp.id);

            // Second semifinal loser completes the 3rd-place pair — notify.
            const tpP1 = toTpP1 ? loserId : tp.p1_id;
            const tpP2 = toTpP1 ? tp.p2_id : loserId;
            if (tpP1 && tpP2) {
              await notifyNewTournamentMatches(eloService, m.tournament_id, [
                {
                  id: tp.id,
                  p1_id: tpP1,
                  p2_id: tpP2,
                  p1_partner_id: toTpP1 ? loserPartnerId : tp.p1_partner_id,
                  p2_partner_id: toTpP1 ? tp.p2_partner_id : loserPartnerId,
                  is_doubles: m.is_doubles,
                  stage: "third_place",
                },
              ]);
            }
          }
        }
      }
    }
  }

  // Finish detection — single-elim and hybrid playoff alike: the tournament
  // is finished when the playoff final has a winner AND, if applicable, the
  // 3rd-place match has a winner too.
  await maybeFinishEliminationTournament(supabase, m.tournament_id, m.stage != null);

  revalidatePath(`/me/tournaments/organized/${m.tournament_id}`);
  return { ok: true, eloP1Delta, eloP2Delta };
}

/**
 * Mark the tournament finished when its elimination tree is fully resolved:
 * the final (highest round) has a winner and — when a 3rd-place match exists —
 * that one has a winner too. `stageScoped` = true for the playoff tree of a
 * hybrid (stage='playoff'/'third_place'); false for legacy single-elimination
 * brackets where stage is null. No-op while anything is still undecided.
 */
async function maybeFinishEliminationTournament(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  tournamentId: string,
  stageScoped: boolean,
): Promise<void> {
  const finalQ = supabase
    .from("matches")
    .select("round, winner_side")
    .eq("tournament_id", tournamentId);
  const { data: finalMatch } = (await (
    stageScoped ? finalQ.eq("stage", "playoff") : finalQ.is("stage", null)
  )
    .order("round", { ascending: false })
    .limit(1)
    .maybeSingle()) as { data: { round: number; winner_side: string | null } | null };
  if (!finalMatch?.winner_side) return;

  if (stageScoped) {
    const { data: tp } = (await supabase
      .from("matches")
      .select("winner_side")
      .eq("tournament_id", tournamentId)
      .eq("stage", "third_place")
      .maybeSingle()) as { data: { winner_side: string | null } | null };
    if (tp && !tp.winner_side) return;
  }

  await supabase
    .from("tournaments")
    .update({ status: "finished" } as never)
    .eq("id", tournamentId);
}

// =============================================================================
// Score correction — reset a recorded result back to "pending" (обнуление),
// rolling back everything the result caused. Re-entering a different score
// goes through setMatchScore, which performs the same rollback when the
// winner flips.
// =============================================================================

type ScoredMatchState = {
  id: string;
  tournament_id: string;
  round: number | null;
  bracket_slot: number | null;
  is_doubles: boolean;
  p1_id: string | null;
  p2_id: string | null;
  p1_partner_id: string | null;
  p2_partner_id: string | null;
  stage: MatchStage | null;
  /** Winner of the OLD (current in DB) result being undone. */
  winner_side: "p1" | "p2" | null;
  format: TournamentFormat;
  status: TournamentStatus;
};

/**
 * Undo everything a previously recorded result caused OUTSIDE the match row
 * itself:
 *   – remove the old winner from the next-round slot, and the old semifinal
 *     loser from the 3rd-place match — refused with `next_match_played` when
 *     that downstream match already has a result of its own;
 *   – roll back the Elo applied for this match (global + club ladders, direct
 *     delta rollback — see lib/rating/revert.ts for the limitation note);
 *   – re-open a tournament that had auto-finished on this result.
 * Must run BEFORE the match row is overwritten: the club-rating revert reads
 * the OLD winner_side to fix win/loss counters.
 */
/** A court_ladder round after `round` already exists (its draw used this result). */
async function ladderHasLaterRound(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  tournamentId: string,
  round: number | null,
): Promise<boolean> {
  const { data } = (await supabase
    .from("matches")
    .select("id")
    .eq("tournament_id", tournamentId)
    .gt("round", round ?? 0)
    .limit(1)) as { data: Array<{ id: string }> | null };
  return (data?.length ?? 0) > 0;
}

/** Finish a court_ladder once its last configured round is fully scored. */
async function maybeFinishLadder(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  tournamentId: string,
): Promise<void> {
  const { data: t } = (await supabase
    .from("tournaments")
    .select("status, format_settings")
    .eq("id", tournamentId)
    .maybeSingle()) as { data: { status: TournamentStatus; format_settings: unknown } | null };
  if (!t || t.status !== "in_progress") return;
  const { rounds } = courtLadderSettingsFromRow(t.format_settings);
  const { data: ms } = (await supabase
    .from("matches")
    .select("round, outcome")
    .eq("tournament_id", tournamentId)) as {
    data: Array<{ round: number | null; outcome: string }> | null;
  };
  const all = ms ?? [];
  const lastRound = Math.max(0, ...all.map((x) => x.round ?? 0));
  if (lastRound < rounds || all.some((x) => x.outcome === "pending")) return;
  await supabase
    .from("tournaments")
    .update({ status: "finished" } as never)
    .eq("id", tournamentId);
}

async function undoScoredMatchEffects(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  service: any,
  m: ScoredMatchState,
): Promise<{ ok: true } | { ok: false; error: string }> {
  // Neither round-robin nor ladder matches feed a next-round slot.
  const isRoundRobin =
    m.format === "round_robin" || m.format === "court_ladder" || m.stage === "group";
  const oldWinner = m.winner_side;

  if (
    !isRoundRobin &&
    m.stage !== "third_place" &&
    oldWinner &&
    m.round != null &&
    m.bracket_slot != null
  ) {
    // 1) Pull the old winner back out of the next-round slot.
    const winnerId = oldWinner === "p1" ? m.p1_id : m.p2_id;
    if (winnerId) {
      const nextRound = m.round + 1;
      const nextSlot = Math.ceil(m.bracket_slot / 2);
      const toP1 = m.bracket_slot % 2 === 1;
      const nextQ = supabase
        .from("matches")
        .select("id, p1_id, p2_id, outcome, winner_side")
        .eq("tournament_id", m.tournament_id)
        .eq("round", nextRound)
        .eq("bracket_slot", nextSlot);
      const { data: next } = (await (
        m.stage ? nextQ.eq("stage", m.stage) : nextQ.is("stage", null)
      ).maybeSingle()) as {
        data: {
          id: string;
          p1_id: string | null;
          p2_id: string | null;
          outcome: string;
          winner_side: string | null;
        } | null;
      };
      if (next && (toP1 ? next.p1_id : next.p2_id) === winnerId) {
        if (next.outcome !== "pending" || next.winner_side != null) {
          return { ok: false, error: "next_match_played" };
        }
        const patch = toP1
          ? { p1_id: null, ...(m.is_doubles ? { p1_partner_id: null } : {}) }
          : { p2_id: null, ...(m.is_doubles ? { p2_partner_id: null } : {}) };
        await supabase
          .from("matches")
          .update(patch as never)
          .eq("id", next.id);
      }
    }

    // 2) Semifinal of a hybrid: the old loser was dropped into the 3rd-place
    //    match — pull them back out too.
    if (m.stage === "playoff") {
      const loserId = oldWinner === "p1" ? m.p2_id : m.p1_id;
      if (loserId) {
        const { data: tp } = (await supabase
          .from("matches")
          .select("id, p1_id, p2_id, outcome, winner_side")
          .eq("tournament_id", m.tournament_id)
          .eq("stage", "third_place")
          .maybeSingle()) as {
          data: {
            id: string;
            p1_id: string | null;
            p2_id: string | null;
            outcome: string;
            winner_side: string | null;
          } | null;
        };
        if (tp && (tp.p1_id === loserId || tp.p2_id === loserId)) {
          if (tp.outcome !== "pending" || tp.winner_side != null) {
            return { ok: false, error: "next_match_played" };
          }
          const patch =
            tp.p1_id === loserId
              ? { p1_id: null, ...(m.is_doubles ? { p1_partner_id: null } : {}) }
              : { p2_id: null, ...(m.is_doubles ? { p2_partner_id: null } : {}) };
          await supabase
            .from("matches")
            .update(patch as never)
            .eq("id", tp.id);
        }
      }
    }
  }

  // 3) Elo rollback — global ladder + every club ladder this match fed.
  //    No-op when the match was never rated (bye, missing partner, …).
  const globalRevert = await revertMatchElo(service, m.id);
  if (!globalRevert.ok) return { ok: false, error: globalRevert.error };
  const clubRevert = await revertClubRatingsForMatch(service, m.id);
  if (!clubRevert.ok) return { ok: false, error: clubRevert.error };

  // 4) A result is about to disappear — re-open an auto-finished tournament.
  if (m.status === "finished") {
    await supabase
      .from("tournaments")
      .update({ status: "in_progress" } as never)
      .eq("id", m.tournament_id);
  }

  return { ok: true };
}

/**
 * Reset a recorded result: the match returns to "pending" with no winner and
 * no sets; applied Elo deltas are rolled back; the winner is removed from the
 * next playoff round (and the loser from the 3rd-place match). Refused with
 * `next_match_played` while the downstream match already has its own result —
 * reset that one first. Works for group, round-robin, playoff and legacy
 * single-elimination matches, singles and doubles alike.
 */
export async function resetMatchScore(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  const parsed = ResetScoreSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };

  const { data: m } = (await supabase
    .from("matches")
    .select(
      "id, tournament_id, round, bracket_slot, p1_id, p2_id, is_doubles, " +
        "p1_partner_id, p2_partner_id, stage, outcome, winner_side, " +
        "tournaments(owner_id, format, status)",
    )
    .eq("id", parsed.data.match_id)
    .single()) as {
    data: {
      id: string;
      tournament_id: string | null;
      round: number | null;
      bracket_slot: number | null;
      p1_id: string | null;
      p2_id: string | null;
      is_doubles: boolean;
      p1_partner_id: string | null;
      p2_partner_id: string | null;
      stage: MatchStage | null;
      outcome: string;
      winner_side: "p1" | "p2" | null;
      tournaments: {
        owner_id: string;
        format: TournamentFormat;
        status: TournamentStatus;
      } | null;
    } | null;
  };
  if (!m) return { ok: false, error: "match_not_found" };
  if (!m.tournament_id || !m.tournaments) {
    return { ok: false, error: "not_a_bracket_match" };
  }
  {
    const manage = await assertCanManageTournament(
      supabase,
      m.tournament_id,
      userId,
      m.tournaments.owner_id,
    );
    if (!manage.ok) return manage;
  }
  if (m.outcome === "pending") return { ok: false, error: "match_not_played" };
  if (m.p1_id == null || m.p2_id == null) {
    // Auto-bye "results" carry no score and no Elo — the slot editor is the
    // right tool to re-wire those.
    return { ok: false, error: "match_not_ready" };
  }
  if (
    m.tournaments.format === "court_ladder" &&
    (await ladderHasLaterRound(supabase, m.tournament_id, m.round))
  ) {
    return { ok: false, error: "ladder_next_round_exists" };
  }

  const service = createSupabaseServiceClient();
  const undo = await undoScoredMatchEffects(supabase, service, {
    id: m.id,
    tournament_id: m.tournament_id,
    round: m.round,
    bracket_slot: m.bracket_slot,
    is_doubles: m.is_doubles,
    p1_id: m.p1_id,
    p2_id: m.p2_id,
    p1_partner_id: m.p1_partner_id,
    p2_partner_id: m.p2_partner_id,
    stage: m.stage,
    winner_side: m.winner_side,
    format: m.tournaments.format,
    status: m.tournaments.status,
  });
  if (!undo.ok) return undo;

  const { error: upErr } = await supabase
    .from("matches")
    .update({
      outcome: "pending",
      winner_side: null,
      sets: [],
      played_at: null,
      // NOT NULL column (default 1.0) — reset to the default, never null.
      multiplier: 1.0,
    } as never)
    .eq("id", m.id);
  if (upErr) return { ok: false, error: upErr.message };

  revalidatePath(`/me/tournaments/organized/${m.tournament_id}`);
  return { ok: true };
}

// =============================================================================
// Manual playoff bracket editing — replace / clear a participant in one side
// of an UNPLAYED playoff, third-place or single-elimination match.
// =============================================================================

type BracketMatchLite = {
  id: string;
  p1_id: string | null;
  p2_id: string | null;
  outcome: string;
  winner_side: "p1" | "p2" | null;
};

/**
 * Follow the propagation chain upward from (round, slot) and collect every
 * still-unplayed match where `playerId` sits in the slot this match feeds.
 * Generation pre-fills bye winners several rounds deep, so a displaced player
 * may have copies beyond round+1. Fails if a chain match already has a result
 * (the bracket can't be cleanly re-wired around a played match).
 */
async function collectDownstreamCopies(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  args: {
    tournamentId: string;
    stage: MatchStage | null;
    round: number;
    bracketSlot: number;
    playerId: string;
  },
): Promise<
  { ok: true; clears: Array<{ id: string; side: "p1" | "p2" }> } | { ok: false; error: string }
> {
  const clears: Array<{ id: string; side: "p1" | "p2" }> = [];
  let round = args.round;
  let slot = args.bracketSlot;
  for (;;) {
    const side: "p1" | "p2" = slot % 2 === 1 ? "p1" : "p2";
    const nextRound = round + 1;
    const nextSlot = Math.ceil(slot / 2);
    const q = supabase
      .from("matches")
      .select("id, p1_id, p2_id, outcome, winner_side")
      .eq("tournament_id", args.tournamentId)
      .eq("round", nextRound)
      .eq("bracket_slot", nextSlot);
    const { data: next } = (await (
      args.stage ? q.eq("stage", args.stage) : q.is("stage", null)
    ).maybeSingle()) as { data: BracketMatchLite | null };
    if (!next) return { ok: true, clears };
    if ((side === "p1" ? next.p1_id : next.p2_id) !== args.playerId) return { ok: true, clears };
    if (next.outcome !== "pending" || next.winner_side != null) {
      return { ok: false, error: "downstream_match_played" };
    }
    clears.push({ id: next.id, side });
    round = nextRound;
    slot = nextSlot;
  }
}

/**
 * Put a tournament participant into one side of an unplayed bracket match
 * (or clear the side with player_id = null). Covers every manual-fix need:
 * replace a player in a playoff pair, fill a bye slot with a lucky loser,
 * swap two pairs (two calls), fix a wrong auto-advance.
 *
 * Rules:
 *   – playoff / third-place matches of a hybrid, or any match of a pure
 *     single-elimination bracket. Group-stage matches are managed through
 *     the roster tools instead.
 *   – the match must not have a recorded result (pending or an auto-bye);
 *   – the new player must be an approved, non-withdrawn participant;
 *   – bye bookkeeping is kept consistent: displaced players are removed
 *     from later rounds they were pre-advanced into, and a round-1 match
 *     left with a single player becomes a bye that advances them.
 */
export async function editPlayoffSlot(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  const parsed = EditPlayoffSlotSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;

  const { data: m } = (await supabase
    .from("matches")
    .select(
      "id, tournament_id, round, bracket_slot, p1_id, p2_id, is_doubles, " +
        "p1_partner_id, p2_partner_id, outcome, winner_side, sets, stage, group_id, " +
        "tournaments(owner_id, format, discipline)",
    )
    .eq("id", v.match_id)
    .single()) as {
    data:
      | (BracketMatchLite & {
          tournament_id: string | null;
          round: number | null;
          bracket_slot: number | null;
          is_doubles: boolean;
          p1_partner_id: string | null;
          p2_partner_id: string | null;
          sets: unknown[] | null;
          stage: MatchStage | null;
          group_id: string | null;
          tournaments: {
            owner_id: string;
            format: TournamentFormat;
            discipline: TournamentDiscipline;
          } | null;
        })
      | null;
  };
  if (!m) return { ok: false, error: "match_not_found" };
  if (!m.tournament_id || !m.tournaments || m.round == null || m.bracket_slot == null) {
    return { ok: false, error: "not_a_bracket_match" };
  }
  {
    const manage = await assertCanManageTournament(
      supabase,
      m.tournament_id,
      userId,
      m.tournaments.owner_id,
    );
    if (!manage.ok) return manage;
  }

  const isPlayoffStage = m.stage === "playoff" || m.stage === "third_place";
  const isLegacyBracket = m.stage == null && m.tournaments.format === "single_elimination";
  if (!isPlayoffStage && !isLegacyBracket) {
    return { ok: false, error: "not_a_playoff_match" };
  }

  // Editable = no real result yet: a pending match, or an auto-bye row
  // (walkover with an empty side and no recorded sets).
  const isAutoBye =
    (m.outcome === "walkover_p1" || m.outcome === "walkover_p2") &&
    (m.p1_id == null || m.p2_id == null) &&
    (m.sets == null || m.sets.length === 0);
  if (m.outcome !== "pending" && !isAutoBye) {
    return { ok: false, error: "match_already_played" };
  }

  const isDoubles = m.tournaments.discipline === "doubles";

  // Validate the incoming player and resolve their doubles partner.
  let newPartnerId: string | null = null;
  if (v.player_id) {
    const { data: participant } = (await supabase
      .from("tournament_participants")
      .select("player_id, partner_id, status, withdrawn")
      .eq("tournament_id", m.tournament_id)
      .eq("player_id", v.player_id)
      .maybeSingle()) as {
      data: {
        player_id: string;
        partner_id: string | null;
        status: ParticipantStatus;
        withdrawn: boolean;
      } | null;
    };
    if (!participant || participant.status !== "approved" || participant.withdrawn) {
      return { ok: false, error: "participant_not_approved" };
    }
    if (isDoubles && !participant.partner_id) return { ok: false, error: "pair_incomplete" };
    newPartnerId = isDoubles ? participant.partner_id : null;

    const otherSideId = v.side === "p1" ? m.p2_id : m.p1_id;
    if (otherSideId === v.player_id) return { ok: false, error: "same_player_both_sides" };
  }

  const oldSideId = v.side === "p1" ? m.p1_id : m.p2_id;
  if (oldSideId === (v.player_id ?? null)) return { ok: true }; // no-op

  // Who was auto-advanced into later rounds from this match? Exactly the
  // lone occupant of a half-empty match (R1 byes and chained pre-fills).
  const halfEmpty = (m.p1_id != null) !== (m.p2_id != null);
  const prevAdvanced = halfEmpty ? (m.p1_id ?? m.p2_id) : null;

  // New side layout after the edit.
  const newP1 = v.side === "p1" ? v.player_id : m.p1_id;
  const newP2 = v.side === "p2" ? v.player_id : m.p2_id;
  const newHalfEmpty = (newP1 != null) !== (newP2 != null);
  // A round-1 match left with a single player is a bye — the player advances.
  // Deeper rounds and the 3rd-place match just wait for the missing side.
  const becomesBye = newHalfEmpty && m.round === 1 && m.stage !== "third_place";
  const newAdvanced = becomesBye ? (newP1 ?? newP2) : null;

  // Displacing a pre-advanced player requires the later rounds to be clean.
  let clears: Array<{ id: string; side: "p1" | "p2" }> = [];
  if (prevAdvanced && prevAdvanced !== newAdvanced) {
    const walk = await collectDownstreamCopies(supabase, {
      tournamentId: m.tournament_id,
      stage: m.stage,
      round: m.round,
      bracketSlot: m.bracket_slot,
      playerId: prevAdvanced,
    });
    if (!walk.ok) return walk;
    clears = walk.clears;
  }

  const patch: Record<string, unknown> = {
    [`${v.side}_id`]: v.player_id,
    outcome: becomesBye ? (newP1 != null ? "walkover_p1" : "walkover_p2") : "pending",
    winner_side: becomesBye ? (newP1 != null ? "p1" : "p2") : null,
    sets: null,
    played_at: null,
  };
  if (isDoubles) patch[`${v.side}_partner_id`] = v.player_id ? newPartnerId : null;

  const { error: upErr } = await supabase
    .from("matches")
    .update(patch as never)
    .eq("id", v.match_id);
  if (upErr) return { ok: false, error: upErr.message };

  // The manual edit may have completed the pair — notify both sides.
  if (newP1 && newP2) {
    await notifyNewTournamentMatches(createSupabaseServiceClient(), m.tournament_id, [
      {
        id: m.id,
        p1_id: newP1,
        p2_id: newP2,
        p1_partner_id: v.side === "p1" ? newPartnerId : m.p1_partner_id,
        p2_partner_id: v.side === "p2" ? newPartnerId : m.p2_partner_id,
        is_doubles: m.is_doubles,
        stage: m.stage,
      },
    ]);
  }

  for (const c of clears) {
    const clearPatch: Record<string, unknown> = { [`${c.side}_id`]: null };
    if (isDoubles) clearPatch[`${c.side}_partner_id`] = null;
    await supabase
      .from("matches")
      .update(clearPatch as never)
      .eq("id", c.id);
  }

  // Advance the new bye winner into the next round (single hop — deeper
  // chains only existed for generation-time byes, which we just cleared).
  if (newAdvanced) {
    // The advancing player is not necessarily the newly placed one — clearing
    // one side of a full round-1 match leaves the REMAINING player as the bye.
    const advancedPartner =
      newAdvanced === v.player_id
        ? newPartnerId
        : newAdvanced === m.p1_id
          ? m.p1_partner_id
          : m.p2_partner_id;
    const side: "p1" | "p2" = m.bracket_slot % 2 === 1 ? "p1" : "p2";
    const nq = supabase
      .from("matches")
      .select("id, p1_id, p2_id, p1_partner_id, p2_partner_id, outcome, winner_side")
      .eq("tournament_id", m.tournament_id)
      .eq("round", m.round + 1)
      .eq("bracket_slot", Math.ceil(m.bracket_slot / 2));
    const { data: next } = (await (
      m.stage ? nq.eq("stage", m.stage) : nq.is("stage", null)
    ).maybeSingle()) as {
      data:
        | (BracketMatchLite & {
            p1_partner_id: string | null;
            p2_partner_id: string | null;
          })
        | null;
    };
    if (next && next.outcome === "pending" && next.winner_side == null) {
      const advPatch: Record<string, unknown> = { [`${side}_id`]: newAdvanced };
      if (isDoubles) advPatch[`${side}_partner_id`] = advancedPartner;
      await supabase
        .from("matches")
        .update(advPatch as never)
        .eq("id", next.id);

      // The bye winner may have completed the next-round pair — notify.
      const nP1 = side === "p1" ? newAdvanced : next.p1_id;
      const nP2 = side === "p2" ? newAdvanced : next.p2_id;
      if (nP1 && nP2) {
        await notifyNewTournamentMatches(createSupabaseServiceClient(), m.tournament_id, [
          {
            id: next.id,
            p1_id: nP1,
            p2_id: nP2,
            p1_partner_id: side === "p1" ? advancedPartner : next.p1_partner_id,
            p2_partner_id: side === "p2" ? advancedPartner : next.p2_partner_id,
            is_doubles: m.is_doubles,
            stage: m.stage,
          },
        ]);
      }
    }
  }

  revalidatePath(`/me/tournaments/organized/${m.tournament_id}`);
  revalidatePath(`/tournaments/${m.tournament_id}`);
  return { ok: true };
}

// =============================================================================
// Round-robin standings, used by both organizer and player tournament pages.
// =============================================================================

export type StandingsLine = StandingRow & {
  display_name: string | null;
  avatar_url: string | null;
  current_elo: number;
};

export type GroupStandingsBlock = {
  group: GroupRow;
  rows: StandingsLine[];
};

export async function loadGroupStandings(tournamentId: string): Promise<GroupStandingsBlock[]> {
  const supabase = await createSupabaseServerClient();

  const { data: groups } = (await supabase
    .from("tournament_groups")
    .select("id, name, position")
    .eq("tournament_id", tournamentId)
    .order("position", { ascending: true })) as { data: Array<GroupRow> | null };
  if (!groups || groups.length === 0) return [];

  const { data: tRow } = (await supabase
    .from("tournaments")
    .select("discipline")
    .eq("id", tournamentId)
    .maybeSingle()) as { data: { discipline: TournamentDiscipline } | null };
  const isDoubles = tRow?.discipline === "doubles";

  // RLS: read names/Elo via public_player_basic, not a `profiles` join.
  const { data: members } = (await supabase
    .from("tournament_participants")
    .select("player_id, partner_id, group_id, status, withdrawn")
    .eq("tournament_id", tournamentId)
    .eq("status", "approved")
    .eq("withdrawn", false)) as {
    data: Array<{
      player_id: string;
      partner_id: string | null;
      group_id: string | null;
    }> | null;
  };

  const { data: matches } = (await supabase
    .from("matches")
    .select("group_id, p1_id, p2_id, winner_side, outcome, sets")
    .eq("tournament_id", tournamentId)
    .eq("stage", "group")) as {
    data: Array<{
      group_id: string | null;
      p1_id: string | null;
      p2_id: string | null;
      winner_side: "p1" | "p2" | null;
      outcome: string;
      sets: Array<{ p1: number; p2: number }> | null;
    }> | null;
  };

  const profileById = await loadPlayerBasics(
    supabase,
    (members ?? []).flatMap((m) => [m.player_id, m.partner_id]).filter((x): x is string => !!x),
  );
  const partnerByCaptain = new Map<string, string>();
  for (const m of members ?? []) {
    if (m.partner_id) partnerByCaptain.set(m.player_id, m.partner_id);
  }

  const lineFor = (
    captainId: string,
  ): Pick<StandingsLine, "display_name" | "avatar_url" | "current_elo"> => {
    const prof = profileById.get(captainId);
    if (!isDoubles) {
      return {
        display_name: prof?.display_name ?? null,
        avatar_url: prof?.avatar_url ?? null,
        current_elo: prof?.current_elo ?? 1000,
      };
    }
    const partnerId = partnerByCaptain.get(captainId) ?? null;
    const partner = partnerId ? profileById.get(partnerId) : undefined;
    return {
      display_name: composePairName(prof?.display_name ?? null, partner?.display_name ?? null),
      avatar_url: prof?.avatar_url ?? null,
      current_elo: pairSeedElo(
        prof?.current_elo_doubles ?? null,
        partner?.current_elo_doubles ?? null,
      ),
    };
  };

  return groups.map((g) => {
    const groupPlayerIds = (members ?? [])
      .filter((m) => m.group_id === g.id)
      .map((m) => m.player_id);
    const groupMatches = (matches ?? [])
      .filter((m) => m.group_id === g.id && m.p1_id != null && m.p2_id != null)
      .map((m) => ({
        p1_id: m.p1_id as string,
        p2_id: m.p2_id as string,
        winner_side: m.winner_side,
        outcome: m.outcome,
        sets: m.sets,
      }));
    const standings = computeRoundRobinStandings(groupPlayerIds, groupMatches);
    return {
      group: g,
      rows: standings.map((s) => ({ ...s, ...lineFor(s.player_id) })),
    };
  });
}

// =============================================================================
// Tournament admins (co-organizers). Only the OWNER manages this list; the
// co-admins themselves get every other administrative right via
// assertCanManageTournament.
// =============================================================================

export type TournamentAdminRow = {
  id: string;
  player_id: string;
  display_name: string | null;
  avatar_url: string | null;
  created_at: string;
};

export async function loadTournamentAdmins(
  tournamentId: string,
): Promise<
  | { ok: true; isOwner: boolean; admins: TournamentAdminRow[]; options: PlayerOption[] }
  | { ok: false; error: string }
> {
  const auth = await requireUser();
  if (!auth.ok) return auth;
  const { supabase, userId } = auth;

  const { data: t } = (await supabase
    .from("tournaments")
    .select("id, owner_id")
    .eq("id", tournamentId)
    .maybeSingle()) as { data: { id: string; owner_id: string } | null };
  if (!t) return { ok: false, error: "not_found" };
  const manage = await assertCanManageTournament(supabase, tournamentId, userId, t.owner_id);
  if (!manage.ok) return manage;

  const { data: rows } = (await supabase
    .from("tournament_admins")
    .select("id, player_id, created_at")
    .eq("tournament_id", tournamentId)
    .order("created_at", { ascending: true })) as {
    data: Array<{ id: string; player_id: string; created_at: string }> | null;
  };
  const adminRows = rows ?? [];

  const basicById = await loadPlayerBasics(
    supabase,
    adminRows.map((r) => r.player_id),
  );
  const admins: TournamentAdminRow[] = adminRows.map((r) => {
    const b = basicById.get(r.player_id);
    return {
      id: r.id,
      player_id: r.player_id,
      display_name: b?.display_name ?? null,
      avatar_url: b?.avatar_url ?? null,
      created_at: r.created_at,
    };
  });

  // Picker pool: everyone visible in the leaderboard except the owner and
  // players who are already co-organizers.
  const excluded = new Set<string>([t.owner_id, ...adminRows.map((r) => r.player_id)]);
  const { data: pool } = (await supabase
    .from("public_player_basic")
    .select("id, display_name, current_elo")
    .eq("visible_in_leaderboard", true)
    .order("current_elo", { ascending: false })
    .limit(200)) as { data: Array<PlayerOption> | null };
  const options: PlayerOption[] = (pool ?? []).filter((p) => !excluded.has(p.id));

  return { ok: true, isOwner: manage.isOwner, admins, options };
}

export async function addTournamentAdmin(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  const parsed = TournamentAdminSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;

  const { data: t } = (await supabase
    .from("tournaments")
    .select("id, owner_id")
    .eq("id", v.tournament_id)
    .maybeSingle()) as { data: { id: string; owner_id: string } | null };
  if (!t) return { ok: false, error: "not_found" };
  if (t.owner_id !== userId) return { ok: false, error: "not_owner" };
  if (v.player_id === t.owner_id) return { ok: false, error: "cannot_add_owner" };

  const { error } = await supabase.from("tournament_admins").insert({
    tournament_id: v.tournament_id,
    player_id: v.player_id,
  } as never);
  if (error) {
    // Unique (tournament_id, player_id) — the player is already a co-organizer.
    if (error.code === "23505") return { ok: false, error: "already_admin" };
    return { ok: false, error: error.message };
  }

  revalidatePath(`/me/tournaments/organized/${v.tournament_id}`);
  revalidatePath("/me/tournaments/organized");
  return { ok: true };
}

export async function removeTournamentAdmin(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false, error: auth.error };
  const { supabase, userId } = auth;

  const parsed = TournamentAdminSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;

  const { data: t } = (await supabase
    .from("tournaments")
    .select("id, owner_id")
    .eq("id", v.tournament_id)
    .maybeSingle()) as { data: { id: string; owner_id: string } | null };
  if (!t) return { ok: false, error: "not_found" };
  if (t.owner_id !== userId) return { ok: false, error: "not_owner" };

  const { error } = await supabase
    .from("tournament_admins")
    .delete()
    .eq("tournament_id", v.tournament_id)
    .eq("player_id", v.player_id);
  if (error) return { ok: false, error: error.message };

  revalidatePath(`/me/tournaments/organized/${v.tournament_id}`);
  revalidatePath("/me/tournaments/organized");
  return { ok: true };
}

export async function loadRoundRobinStandings(tournamentId: string): Promise<StandingsLine[]> {
  const supabase = await createSupabaseServerClient();

  const { data: tRow } = (await supabase
    .from("tournaments")
    .select("discipline")
    .eq("id", tournamentId)
    .maybeSingle()) as { data: { discipline: TournamentDiscipline } | null };
  const isDoubles = tRow?.discipline === "doubles";

  // RLS: read names/Elo via public_player_basic, not a `profiles` join.
  const { data: parts } = (await supabase
    .from("tournament_participants")
    .select("player_id, partner_id, status, withdrawn")
    .eq("tournament_id", tournamentId)
    .eq("status", "approved")
    .eq("withdrawn", false)) as {
    data: Array<{
      player_id: string;
      partner_id: string | null;
      status: ParticipantStatus;
      withdrawn: boolean;
    }> | null;
  };

  const playerIds = (parts ?? []).map((p) => p.player_id);
  if (playerIds.length === 0) return [];

  const { data: matches } = (await supabase
    .from("matches")
    .select("p1_id, p2_id, winner_side, outcome, sets")
    .eq("tournament_id", tournamentId)) as {
    data: Array<{
      p1_id: string | null;
      p2_id: string | null;
      winner_side: "p1" | "p2" | null;
      outcome: string;
      sets: Array<{ p1: number; p2: number }> | null;
    }> | null;
  };

  const standings = computeRoundRobinStandings(
    playerIds,
    (matches ?? [])
      .filter((m) => m.p1_id != null && m.p2_id != null)
      .map((m) => ({
        p1_id: m.p1_id as string,
        p2_id: m.p2_id as string,
        winner_side: m.winner_side,
        outcome: m.outcome,
        sets: m.sets,
      })),
  );

  const profileById = await loadPlayerBasics(
    supabase,
    (parts ?? []).flatMap((p) => [p.player_id, p.partner_id]).filter((x): x is string => !!x),
  );
  const partnerByCaptain = new Map<string, string>();
  for (const p of parts ?? []) {
    if (p.partner_id) partnerByCaptain.set(p.player_id, p.partner_id);
  }

  return standings.map((s) => {
    const prof = profileById.get(s.player_id);
    if (!isDoubles) {
      return {
        ...s,
        display_name: prof?.display_name ?? null,
        avatar_url: prof?.avatar_url ?? null,
        current_elo: prof?.current_elo ?? 1000,
      };
    }
    const partnerId = partnerByCaptain.get(s.player_id) ?? null;
    const partner = partnerId ? profileById.get(partnerId) : undefined;
    return {
      ...s,
      display_name: composePairName(prof?.display_name ?? null, partner?.display_name ?? null),
      avatar_url: prof?.avatar_url ?? null,
      current_elo: pairSeedElo(
        prof?.current_elo_doubles ?? null,
        partner?.current_elo_doubles ?? null,
      ),
    };
  });
}
