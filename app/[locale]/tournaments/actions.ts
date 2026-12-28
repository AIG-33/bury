"use server";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import type {
  TournamentFormat,
  TournamentStatus,
  TournamentDiscipline,
  Surface,
  Privacy,
  MatchRules,
} from "@/lib/tournaments/schema";
import { composePairName, pairSeedElo } from "@/lib/tournaments/pairs";
import { loadPlayerLtInfo } from "@/lib/players/lt-links";
import { computeRoundRobinStandings, type StandingRow } from "@/lib/tournaments/draw";
import { sortPublicTournaments } from "@/lib/tournaments/public-order";
import { buildLadderView, type LadderView } from "@/lib/tournaments/court-ladder-view";
import {
  courtLadderSettingsFromRow,
  type CourtLadderSettings,
} from "@/lib/validators/court-ladder";
import {
  tournamentBrandingFromRow,
  type TournamentBranding,
} from "@/lib/validators/tournament-branding";

/**
 * Distinct list of cities that have at least one venue. Used to build the
 * city filter dropdown on `/tournaments`. Belarus-only (`country = 'BY'`).
 */
export async function loadVenueCities(): Promise<string[]> {
  const supabase = await createSupabaseServerClient();
  const { data } = (await supabase
    .from("venues")
    .select("city")
    .eq("country", "BY")
    .not("city", "is", null)
    .order("city", { ascending: true })) as {
    data: Array<{ city: string | null }> | null;
  };
  const seen = new Set<string>();
  for (const v of data ?? []) {
    if (v.city) seen.add(v.city);
  }
  return Array.from(seen).sort((a, b) => a.localeCompare(b, "ru"));
}

export type PublicTournamentVenue = {
  id: string;
  name: string;
  city: string | null;
};

export type PublicTournamentRow = {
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
  participants_count: number;
  privacy: Privacy;
  status: TournamentStatus;
  organizer_name: string | null;
  /** Null when the organizer opted out of being shown (hide_organizer). */
  organizer_id: string | null;
  match_rules: MatchRules;
  venues: PublicTournamentVenue[];
  branding: TournamentBranding;
  /** Organizing club (list grouping); null for tournaments without one. */
  club: PublicTournamentClub | null;
};

export type PublicTournamentClub = { slug: string; name: string; logo_url: string | null };

/**
 * View filter for the public tournament catalogue.
 *
 *   "all"           → render the page as 3 sections (registration → in progress → finished),
 *                     no DB-level status filter (drafts always excluded)
 *   "registration"  → only open-for-registration ones
 *   "upcoming"      → registration (legacy single-tab view)
 *   "in_progress"   → currently running
 *   "finished"      → finished
 *
 * Rows always come back in `sortPublicTournaments` order.
 */
export type PublicTournamentStatusFilter =
  | "all"
  | "registration"
  | "upcoming"
  | "in_progress"
  | "finished";

export async function loadPublicTournaments(opts: {
  status?: PublicTournamentStatusFilter;
  format?: TournamentFormat | null;
  surface?: Surface | null;
  /** "free" → entry_fee_byn IS NULL OR 0; "paid" → > 0; null/undefined → any. */
  fee?: "free" | "paid" | null;
  /** Post-filter on `venues.city` after the join — string match. */
  city?: string | null;
}): Promise<PublicTournamentRow[]> {
  const supabase = await createSupabaseServerClient();
  // Coach name is resolved separately via `public_profile_basic` because
  // `profiles_self_read` RLS would otherwise make every owner show as
  // "—" for anonymous viewers.
  let query = supabase
    .from("tournaments")
    .select(
      "id, owner_id, name, description, format, discipline, surface, starts_on, start_time, ends_on, " +
        "registration_deadline, max_participants, entry_fee_byn, privacy, status, match_rules, branding, " +
        "club:clubs!tournaments_club_id_fkey(slug, name, logo_url)",
    )
    // RLS leaves in only the club tournaments this viewer may open.
    .in("privacy", ["public", "club_members"])
    // Drafts are organizer-private working copies — never list them publicly,
    // regardless of the tab/filter.
    .neq("status", "draft")
    .order("starts_on", { ascending: true });

  if (opts.status === "registration") {
    query = query.eq("status", "registration");
  } else if (opts.status === "upcoming") {
    query = query.eq("status", "registration");
  } else if (opts.status === "in_progress") {
    query = query.eq("status", "in_progress");
  } else if (opts.status === "finished") {
    query = query.eq("status", "finished");
  }
  // "all" → no status filter; page splits the rows into sections itself.

  if (opts.format) query = query.eq("format", opts.format);
  if (opts.surface) query = query.eq("surface", opts.surface);
  if (opts.fee === "free") {
    // Postgrest's `or()` chain — entry_fee_byn IS NULL OR equals 0.
    query = query.or("entry_fee_byn.is.null,entry_fee_byn.eq.0");
  } else if (opts.fee === "paid") {
    query = query.gt("entry_fee_byn", 0);
  }

  const { data: rows } = (await query) as {
    data: Array<{
      id: string;
      owner_id: string;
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
      status: TournamentStatus;
      match_rules: MatchRules;
      branding: unknown;
      club: PublicTournamentClub | PublicTournamentClub[] | null;
    }> | null;
  };

  if (!rows || rows.length === 0) return [];

  const ids = rows.map((r) => r.id);
  const ownerIds = Array.from(new Set(rows.map((r) => r.owner_id)));
  const { data: ownerRows } = (await supabase
    .from("public_profile_basic")
    .select("id, display_name")
    .in("id", ownerIds)) as {
    data: Array<{ id: string; display_name: string | null }> | null;
  };
  const ownerNameById = new Map((ownerRows ?? []).map((o) => [o.id, o.display_name] as const));
  const [{ data: counts }, { data: tvs }] = await Promise.all([
    supabase
      .from("tournament_participants")
      .select("tournament_id, status, withdrawn")
      .in("tournament_id", ids) as unknown as Promise<{
      data: Array<{
        tournament_id: string;
        status: "pending" | "approved" | "rejected";
        withdrawn: boolean;
      }> | null;
    }>,
    supabase
      .from("tournament_venues")
      .select("tournament_id, venues!inner(id, name, city)")
      .in("tournament_id", ids) as unknown as Promise<{
      data: Array<{
        tournament_id: string;
        venues:
          | { id: string; name: string; city: string | null }
          | Array<{ id: string; name: string; city: string | null }>;
      }> | null;
    }>,
  ]);
  const cnt = new Map<string, number>();
  for (const p of counts ?? []) {
    if (p.status === "approved" && !p.withdrawn) {
      cnt.set(p.tournament_id, (cnt.get(p.tournament_id) ?? 0) + 1);
    }
  }
  const venuesByT = new Map<string, PublicTournamentVenue[]>();
  for (const v of tvs ?? []) {
    const ref = Array.isArray(v.venues) ? v.venues[0] : v.venues;
    if (!ref) continue;
    const arr = venuesByT.get(v.tournament_id) ?? [];
    arr.push({ id: ref.id, name: ref.name, city: ref.city });
    venuesByT.set(v.tournament_id, arr);
  }

  const built: PublicTournamentRow[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    format: r.format,
    discipline: r.discipline,
    surface: r.surface,
    starts_on: r.starts_on,
    start_time: r.start_time,
    ends_on: r.ends_on,
    registration_deadline: r.registration_deadline,
    max_participants: r.max_participants,
    entry_fee_byn: r.entry_fee_byn,
    participants_count: cnt.get(r.id) ?? 0,
    privacy: r.privacy,
    status: r.status,
    organizer_name: ownerNameById.get(r.owner_id) ?? null,
    organizer_id: ownerNameById.has(r.owner_id) ? r.owner_id : null,
    match_rules: r.match_rules,
    venues: venuesByT.get(r.id) ?? [],
    branding: tournamentBrandingFromRow(r.branding),
    club: (Array.isArray(r.club) ? r.club[0] : r.club) ?? null,
  }));

  // City filter is applied in-memory because `tournament_venues.venues.city`
  // can't be used as a filter on a child relation in PostgREST without the
  // `!inner` join hint that we've not declared here. The page set is small
  // (typically <100 rows), so the cost is negligible.
  const sorted = sortPublicTournaments(built);
  if (opts.city) {
    return sorted.filter((t) => t.venues.some((v) => v.city === opts.city));
  }
  return sorted;
}

/** One line of a public group standings table (pair name for doubles). */
export type PublicGroupStandingLine = StandingRow & {
  /** Composed pair name for doubles; captain's display name for singles. */
  name: string | null;
  avatar_url: string | null;
};

export type PublicTournamentGroup = {
  id: string;
  name: string;
  position: number;
  /** Ordered standings — doubles as the group roster (members sorted by rank). */
  rows: PublicGroupStandingLine[];
};

export type PublicTournamentDetail = {
  // Detail-only extras on top of the shared list row: the regulations
  // section (text + attached document) is only rendered on the detail pages.
  tournament: Omit<PublicTournamentRow, "club"> & {
    regulations_text: string | null;
    regulations_file_url: string | null;
  };
  participants: Array<{
    id: string;
    name: string | null;
    seed: number | null;
    elo: number;
    avatar_url: string | null;
    /** Doubles only: the second player of the pair (for two-avatar renders). */
    partner: { name: string | null; avatar_url: string | null } | null;
    city: string | null;
    withdrawn: boolean;
    /** Guest participant (no account): no profile page, no PlayTennis Elo. */
    is_guest: boolean;
    external_rating: {
      source: "liga_tennisa";
      external_elo: number;
      external_url: string;
      display_tier: string;
      is_calibrating_singles: boolean;
    } | null;
  }>;
  matches: Array<{
    id: string;
    round: number | null;
    bracket_position: number | null;
    p1_id: string | null;
    p2_id: string | null;
    p1_name: string | null;
    p2_name: string | null;
    p1_avatar: string | null;
    p2_avatar: string | null;
    p1_is_coach: boolean | null;
    p2_is_coach: boolean | null;
    winner_id: string | null;
    sets: Array<{ p1: number; p2: number; tb_p1?: number | null; tb_p2?: number | null }> | null;
    outcome: string;
    scheduled_at: string | null;
    played_at: string | null;
    /** Hybrid tournaments: group / playoff / third_place; null for other formats. */
    stage: "group" | "playoff" | "third_place" | null;
    group_id: string | null;
  }>;
  /**
   * Group-stage blocks for `group_playoff` tournaments once the organizer has
   * generated the draw; empty for other formats / before the draw.
   */
  groups: PublicTournamentGroup[];
  /** court_ladder only: rounds by court, rests, schedule and standings. */
  ladder: PublicLadder | null;
};

export type PublicLadder = {
  settings: CourtLadderSettings;
  view: LadderView;
  /** player id → display name (every player of the ladder). */
  names: Record<string, string | null>;
};

export async function loadPublicTournamentDetail(
  tournamentId: string,
): Promise<PublicTournamentDetail | null> {
  const supabase = await createSupabaseServerClient();

  // No `privacy='public'` filter: visibility is enforced by `tournaments_read`
  // RLS (public OR owner OR participant OR admin), which is correct for
  // 'club' tournaments — owner / participants should see their results page.
  const { data: row } = (await supabase
    .from("tournaments")
    .select(
      "id, owner_id, name, description, format, discipline, surface, starts_on, start_time, ends_on, " +
        "registration_deadline, max_participants, entry_fee_byn, privacy, status, match_rules, branding, " +
        "hide_organizer, regulations_text, regulations_file_url, format_settings",
    )
    .eq("id", tournamentId)
    .maybeSingle()) as {
    data: {
      id: string;
      owner_id: string;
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
      status: TournamentStatus;
      match_rules: MatchRules;
      branding: unknown;
      hide_organizer: boolean;
      regulations_text: string | null;
      regulations_file_url: string | null;
      format_settings: unknown;
    } | null;
  };

  if (!row) return null;
  const isDoubles = row.discipline === "doubles";

  // Organizer name via the RLS-bypassing public projection (the raw
  // `profiles` table is self-only). When the organizer opted out
  // (hide_organizer) we don't even fetch the name — nothing leaks to the
  // public pages, which skip the organizer block on a null name.
  const { data: organizerBasic } = row.hide_organizer
    ? { data: null }
    : ((await supabase
        .from("public_profile_basic")
        .select("display_name")
        .eq("id", row.owner_id)
        .maybeSingle()) as { data: { display_name: string | null } | null });

  const { data: tvs } = (await supabase
    .from("tournament_venues")
    .select("venues!inner(id, name, city)")
    .eq("tournament_id", tournamentId)) as {
    data: Array<{
      venues:
        | { id: string; name: string; city: string | null }
        | Array<{ id: string; name: string; city: string | null }>;
    }> | null;
  };
  const venues: PublicTournamentVenue[] = (tvs ?? [])
    .map((v) => (Array.isArray(v.venues) ? v.venues[0] : v.venues))
    .filter((v): v is { id: string; name: string; city: string | null } => v != null)
    .map((v) => ({ id: v.id, name: v.name, city: v.city }));

  // Real columns are `bracket_slot` (not bracket_position) and
  // `winner_side` (not winner_id). Anything else throws "column does
  // not exist" and the page renders an empty matches list.
  // `tournament_groups` reads are covered by the same `is_tournament_visible`
  // RLS helper as the tournament row itself, so anonymous visitors of public
  // tournaments see the group layout. Only hybrid tournaments have groups.
  const [{ data: parts }, { data: matches }, { data: groupRows }] = await Promise.all([
    supabase
      .from("tournament_participants")
      .select("player_id, partner_id, seed, status, withdrawn, group_id, registered_at")
      .eq("tournament_id", tournamentId)
      .eq("status", "approved")
      .order("seed", { ascending: true, nullsFirst: false }) as unknown as Promise<{
      data: Array<{
        player_id: string;
        partner_id: string | null;
        seed: number | null;
        status: "pending" | "approved" | "rejected";
        withdrawn: boolean;
        group_id: string | null;
        registered_at: string;
      }> | null;
    }>,
    supabase
      .from("matches")
      .select(
        "id, round, bracket_slot, p1_id, p2_id, p1_partner_id, p2_partner_id, winner_side, sets, outcome, scheduled_at, played_at, stage, group_id, created_at",
      )
      .eq("tournament_id", tournamentId)
      .order("round", { ascending: true })
      .order("bracket_slot", { ascending: true }) as unknown as Promise<{
      data: Array<{
        id: string;
        round: number | null;
        bracket_slot: number | null;
        p1_id: string | null;
        p2_id: string | null;
        p1_partner_id: string | null;
        p2_partner_id: string | null;
        winner_side: "p1" | "p2" | null;
        sets: Array<{
          p1?: number;
          p2?: number;
          p1_games?: number;
          p2_games?: number;
          tb_p1?: number | null;
          tb_p2?: number | null;
          tiebreak_p1?: number | null;
          tiebreak_p2?: number | null;
        }> | null;
        outcome: string;
        scheduled_at: string | null;
        played_at: string | null;
        stage: "group" | "playoff" | "third_place" | null;
        group_id: string | null;
        created_at: string | null;
      }> | null;
    }>,
    (row.format === "group_playoff"
      ? supabase
          .from("tournament_groups")
          .select("id, name, position")
          .eq("tournament_id", tournamentId)
          .order("position", { ascending: true })
      : Promise.resolve({ data: null })) as unknown as Promise<{
      data: Array<{ id: string; name: string; position: number }> | null;
    }>,
  ]);

  // Player names + Elo via RLS-bypassing projection.
  const playerIds = Array.from(
    new Set(
      [
        ...(parts ?? []).flatMap((p) => [p.player_id, p.partner_id]),
        ...(matches ?? []).flatMap((m) => [m.p1_id, m.p2_id, m.p1_partner_id, m.p2_partner_id]),
      ].filter((x): x is string => !!x),
    ),
  );
  type Basic = {
    id: string;
    display_name: string | null;
    current_elo: number | null;
    current_elo_doubles: number | null;
    avatar_url: string | null;
    is_coach: boolean | null;
    city: string | null;
  };
  let basicById = new Map<string, Basic>();
  const extByPlayer = new Map<
    string,
    PublicTournamentDetail["participants"][number]["external_rating"]
  >();
  const guestIds = new Set<string>();
  if (playerIds.length > 0) {
    const [{ data: basics }, ltInfo] = await Promise.all([
      supabase
        .from("public_player_basic")
        .select("id, display_name, current_elo, current_elo_doubles, avatar_url, is_coach, city")
        .in("id", playerIds) as unknown as Promise<{ data: Basic[] | null }>,
      loadPlayerLtInfo(supabase, playerIds),
    ]);
    basicById = new Map((basics ?? []).map((b) => [b.id, b] as const));
    for (const [id, info] of ltInfo) {
      if (info.isGuest) guestIds.add(id);
      if (!info.lt || info.lt.elo == null) continue;
      extByPlayer.set(id, {
        source: "liga_tennisa",
        external_elo: info.lt.elo,
        external_url: info.lt.url,
        display_tier: info.lt.displayTier,
        is_calibrating_singles: info.lt.isCalibrating,
      });
    }
  }

  const participants = (parts ?? []).map((p) => {
    const b = basicById.get(p.player_id);
    const partner = p.partner_id ? basicById.get(p.partner_id) : undefined;
    return {
      id: p.player_id,
      // Doubles: the row is a pair — show both names and the pair's average
      // doubles Elo. The LT badge stays captain-only, so hide it for pairs.
      name: isDoubles
        ? composePairName(b?.display_name ?? null, partner?.display_name ?? null)
        : (b?.display_name ?? null),
      seed: p.seed,
      elo: isDoubles
        ? pairSeedElo(b?.current_elo_doubles ?? null, partner?.current_elo_doubles ?? null)
        : (b?.current_elo ?? 1000),
      avatar_url: b?.avatar_url ?? null,
      partner:
        isDoubles && p.partner_id
          ? {
              name: partner?.display_name ?? null,
              avatar_url: partner?.avatar_url ?? null,
            }
          : null,
      city: b?.city ?? null,
      withdrawn: p.withdrawn,
      is_guest: guestIds.has(p.player_id),
      external_rating: isDoubles ? null : (extByPlayer.get(p.player_id) ?? null),
    };
  });

  const matchesOut = (matches ?? []).map((m) => {
    const winner_id = m.winner_side === "p1" ? m.p1_id : m.winner_side === "p2" ? m.p2_id : null;
    // Normalise sets to the `{p1, p2, tb_p1, tb_p2}` shape the UI uses.
    const sets =
      m.sets == null
        ? null
        : m.sets.map((s) => ({
            p1: (s.p1 ?? s.p1_games ?? 0) as number,
            p2: (s.p2 ?? s.p2_games ?? 0) as number,
            tb_p1: (s.tb_p1 ?? s.tiebreak_p1 ?? null) as number | null,
            tb_p2: (s.tb_p2 ?? s.tiebreak_p2 ?? null) as number | null,
          }));
    const p1 = m.p1_id ? basicById.get(m.p1_id) : undefined;
    const p2 = m.p2_id ? basicById.get(m.p2_id) : undefined;
    const p1Partner = m.p1_partner_id ? basicById.get(m.p1_partner_id) : undefined;
    const p2Partner = m.p2_partner_id ? basicById.get(m.p2_partner_id) : undefined;
    return {
      id: m.id,
      round: m.round,
      bracket_position: m.bracket_slot,
      p1_id: m.p1_id,
      p2_id: m.p2_id,
      // Court ladder: singles registrations, doubles match rows.
      p1_name:
        (isDoubles || m.p1_partner_id) && m.p1_id
          ? composePairName(p1?.display_name ?? null, p1Partner?.display_name ?? null)
          : (p1?.display_name ?? null),
      p2_name:
        (isDoubles || m.p2_partner_id) && m.p2_id
          ? composePairName(p2?.display_name ?? null, p2Partner?.display_name ?? null)
          : (p2?.display_name ?? null),
      p1_avatar: p1?.avatar_url ?? null,
      p2_avatar: p2?.avatar_url ?? null,
      p1_is_coach: p1?.is_coach ?? null,
      p2_is_coach: p2?.is_coach ?? null,
      winner_id,
      sets,
      outcome: m.outcome,
      scheduled_at: m.scheduled_at,
      played_at: m.played_at,
      stage: m.stage,
      group_id: m.group_id,
    };
  });

  const participants_count = participants.filter((p) => !p.withdrawn).length;

  // Per-group standings — same math the organizer page uses
  // (`computeRoundRobinStandings` in lib/tournaments/draw.ts), fed with
  // group-stage matches only. Rows double as the group roster: every member
  // appears even with zero played matches.
  const partnerByCaptain = new Map<string, string>();
  for (const p of parts ?? []) {
    if (p.partner_id) partnerByCaptain.set(p.player_id, p.partner_id);
  }
  const groups: PublicTournamentGroup[] = (groupRows ?? []).map((g) => {
    const memberIds = (parts ?? [])
      .filter((p) => !p.withdrawn && p.group_id === g.id)
      .map((p) => p.player_id);
    const groupMatches = (matches ?? [])
      .filter(
        (m) => m.stage === "group" && m.group_id === g.id && m.p1_id != null && m.p2_id != null,
      )
      .map((m) => ({
        p1_id: m.p1_id as string,
        p2_id: m.p2_id as string,
        winner_side: m.winner_side,
        outcome: m.outcome,
        sets:
          m.sets?.map((s) => ({
            p1: (s.p1 ?? s.p1_games ?? 0) as number,
            p2: (s.p2 ?? s.p2_games ?? 0) as number,
          })) ?? null,
      }));
    const standings = computeRoundRobinStandings(memberIds, groupMatches);
    return {
      id: g.id,
      name: g.name,
      position: g.position,
      rows: standings.map((s) => {
        const b = basicById.get(s.player_id);
        const partnerId = partnerByCaptain.get(s.player_id) ?? null;
        const partner = partnerId ? basicById.get(partnerId) : undefined;
        return {
          ...s,
          name: isDoubles
            ? composePairName(b?.display_name ?? null, partner?.display_name ?? null)
            : (b?.display_name ?? null),
          avatar_url: b?.avatar_url ?? null,
        };
      }),
    };
  });

  return {
    tournament: {
      id: row.id,
      name: row.name,
      description: row.description,
      format: row.format,
      discipline: row.discipline,
      surface: row.surface,
      starts_on: row.starts_on,
      start_time: row.start_time,
      ends_on: row.ends_on,
      registration_deadline: row.registration_deadline,
      max_participants: row.max_participants,
      entry_fee_byn: row.entry_fee_byn,
      participants_count,
      privacy: row.privacy,
      status: row.status,
      organizer_name: organizerBasic?.display_name ?? null,
      organizer_id: row.hide_organizer ? null : row.owner_id,
      match_rules: row.match_rules,
      venues,
      branding: tournamentBrandingFromRow(row.branding),
      regulations_text: row.regulations_text,
      regulations_file_url: row.regulations_file_url,
    },
    participants,
    matches: matchesOut,
    groups,
    ladder:
      row.format === "court_ladder"
        ? buildPublicLadder(
            row.format_settings,
            row.start_time,
            parts ?? [],
            matches ?? [],
            basicById,
          )
        : null,
  };
}

function buildPublicLadder(
  rawSettings: unknown,
  startTime: string | null,
  parts: Array<{
    player_id: string;
    seed: number | null;
    status: string;
    withdrawn: boolean;
    registered_at: string;
  }>,
  matches: Array<{
    id: string;
    round: number | null;
    bracket_slot: number | null;
    p1_id: string | null;
    p1_partner_id: string | null;
    p2_id: string | null;
    p2_partner_id: string | null;
    winner_side: "p1" | "p2" | null;
    outcome: string;
    sets: Array<{ p1?: number; p2?: number; p1_games?: number; p2_games?: number }> | null;
    created_at?: string | null;
  }>,
  basicById: Map<string, { display_name: string | null }>,
): PublicLadder {
  const settings = courtLadderSettingsFromRow(rawSettings);
  const view = buildLadderView({
    settings,
    startTime: startTime ? startTime.slice(0, 5) : null,
    participants: parts,
    rows: matches.map((m) => ({
      ...m,
      sets:
        m.sets?.map((x) => ({
          p1: (x.p1 ?? x.p1_games ?? 0) as number,
          p2: (x.p2 ?? x.p2_games ?? 0) as number,
        })) ?? null,
    })),
  });
  const names: Record<string, string | null> = {};
  for (const r of view.standings)
    names[r.player_id] = basicById.get(r.player_id)?.display_name ?? null;
  for (const round of view.rounds) {
    for (const m of round.matches) {
      for (const id of [...m.a, ...m.b]) names[id] ??= basicById.get(id)?.display_name ?? null;
    }
  }
  return { settings, view, names };
}
