import { cache } from "react";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { sortPublicTournaments } from "@/lib/tournaments/public-order";
import { LT_RESULTS_SINCE } from "@/lib/external-tournaments/liga-tennisa-results";
import {
  ExternalMatchRow,
  ExternalPlayerRow,
  ExternalTournamentRow,
} from "@/lib/validators/external-tournaments";

const MAX_ROWS = 40;
const MAX_SEASON_ROWS = 600;

const TOURNAMENT_COLUMNS =
  "id, source, external_id, name, starts_on, ends_on, city, venue, category, discipline, registration_status, registration_url, participants_count, max_participants, fee_byn, image_url, status, winner_name, finalist_name, matches_count";

type DbResult = { data: unknown[] | null; error: { message: string } | null };

function todayInMinsk(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Minsk" }).format(new Date());
}

function parseRows(data: unknown[] | null): ExternalTournamentRow[] {
  const rows: ExternalTournamentRow[] = [];
  for (const raw of data ?? []) {
    const parsed = ExternalTournamentRow.safeParse(raw);
    if (parsed.success) rows.push(parsed.data);
  }
  return rows;
}

/**
 * Partner-league tournaments with open registration that haven't started
 * yet, soonest first. Failures degrade to an empty list — the section is
 * simply hidden.
 */
export async function loadOpenExternalTournaments(): Promise<ExternalTournamentRow[]> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = (await supabase
    .from("external_tournaments")
    .select(TOURNAMENT_COLUMNS)
    .eq("registration_status", "open")
    .gte("starts_on", todayInMinsk())
    .order("starts_on", { ascending: true })
    .order("name", { ascending: true })
    .limit(MAX_ROWS)) as DbResult;

  if (error) {
    console.error("[external-tournaments] load failed", { message: error.message });
    return [];
  }
  return parseRows(data);
}

export type ExternalCatalog = {
  registration: ExternalTournamentRow[];
  in_progress: ExternalTournamentRow[];
  finished: ExternalTournamentRow[];
};

/**
 * Season catalogue for /tournaments: open registration, in progress and
 * finished (since LT_RESULTS_SINCE), each ordered like our own tournaments
 * (`sortPublicTournaments`: upcoming/live soonest first, finished newest first).
 */
export async function loadExternalCatalog(): Promise<ExternalCatalog> {
  const supabase = await createSupabaseServerClient();
  const [open, season] = await Promise.all([
    loadOpenExternalTournaments(),
    supabase
      .from("external_tournaments")
      .select(TOURNAMENT_COLUMNS)
      .in("status", ["in_progress", "finished"])
      .gte("starts_on", LT_RESULTS_SINCE)
      .order("starts_on", { ascending: false })
      .limit(MAX_SEASON_ROWS) as unknown as Promise<DbResult>,
  ]);
  if (season.error) {
    console.error("[external-tournaments] season load failed", { message: season.error.message });
  }
  const sorted = sortPublicTournaments(
    parseRows(season.error ? null : season.data).map((r) => ({ ...r, start_time: null })),
  );
  return {
    registration: open,
    in_progress: sorted.filter((r) => r.status === "in_progress"),
    finished: sorted.filter((r) => r.status === "finished"),
  };
}

/** The Liga Tennisa club row (logo for the «Лига тенниса» section), if it exists. */
export async function loadLtClubBadge(): Promise<{ logo_url: string | null } | null> {
  const supabase = await createSupabaseServerClient();
  const { data } = (await supabase
    .from("clubs")
    .select("logo_url")
    .eq("slug", "liga-tennisa")
    .maybeSingle()) as { data: { logo_url: string | null } | null };
  return data;
}

export type ExternalTournamentPlayer = ExternalPlayerRow & {
  /** Our profile id when the player linked this LT account via external_ratings. */
  our_player_id: string | null;
};

export type ExternalTournamentDetail = {
  tournament: ExternalTournamentRow;
  matches: ExternalMatchRow[];
  players: Record<string, ExternalTournamentPlayer>;
};

const MATCH_COLUMNS =
  "id, external_id, round, stage_index, position, played_at, side1_player1_id, side1_player2_id, side2_player1_id, side2_player2_id, score_text, score, winner_side";

/** Request-scoped cache: generateMetadata and the page share one load. */
export const loadExternalTournamentDetail = cache(async function loadExternalTournamentDetail(
  externalId: string,
): Promise<ExternalTournamentDetail | null> {
  if (!/^\d{1,10}$/u.test(externalId)) return null;
  const supabase = await createSupabaseServerClient();
  const { data: tRaw, error } = (await supabase
    .from("external_tournaments")
    .select(TOURNAMENT_COLUMNS)
    .eq("source", "liga_tennisa")
    .eq("external_id", externalId)
    .maybeSingle()) as { data: unknown; error: { message: string } | null };
  if (error) {
    console.error("[external-tournaments] detail load failed", { message: error.message });
    return null;
  }
  const tournament = ExternalTournamentRow.safeParse(tRaw);
  if (!tournament.success) return null;

  const { data: mRaw, error: mErr } = (await supabase
    .from("external_matches")
    .select(MATCH_COLUMNS)
    .eq("external_tournament_id", tournament.data.id)
    .order("stage_index", { ascending: true, nullsFirst: false })
    .order("position", { ascending: true, nullsFirst: false })
    .order("played_at", { ascending: true, nullsFirst: false })
    .limit(1000)) as DbResult;
  if (mErr) console.error("[external-tournaments] matches load failed", { message: mErr.message });
  const matches: ExternalMatchRow[] = [];
  for (const raw of mErr ? [] : (mRaw ?? [])) {
    const parsed = ExternalMatchRow.safeParse(raw);
    if (parsed.success) matches.push(parsed.data);
  }

  const playerIds = [
    ...new Set(
      matches.flatMap((m) =>
        [m.side1_player1_id, m.side1_player2_id, m.side2_player1_id, m.side2_player2_id].filter(
          (v): v is string => v != null,
        ),
      ),
    ),
  ];
  const players: Record<string, ExternalTournamentPlayer> = {};
  if (playerIds.length > 0) {
    const { data: pRaw } = (await supabase
      .from("external_players")
      .select("id, external_id, display_name, profile_url")
      .in("id", playerIds)) as DbResult;
    const parsedPlayers: ExternalPlayerRow[] = [];
    for (const raw of pRaw ?? []) {
      const parsed = ExternalPlayerRow.safeParse(raw);
      if (parsed.success) parsedPlayers.push(parsed.data);
    }
    const { data: links } = (await supabase
      .from("external_ratings")
      .select("player_id, external_id")
      .eq("source", "liga_tennisa")
      .in(
        "external_id",
        parsedPlayers.map((p) => p.external_id),
      )) as { data: Array<{ player_id: string; external_id: string }> | null };
    const ourByExt = new Map((links ?? []).map((l) => [l.external_id, l.player_id] as const));
    for (const p of parsedPlayers) {
      players[p.id] = { ...p, our_player_id: ourByExt.get(p.external_id) ?? null };
    }
  }

  return { tournament: tournament.data, matches, players };
});
