// =============================================================================
// Liga Tennisa tournament feed → `public.external_tournaments`.
//
//   * `parseLtTournamentFeed` / `mapLtTournament` are pure (unit-tested on a
//     trimmed real response in __tests__/fixtures).
//   * `fetchLtTournaments` is the only IO against ligatennisa.com; it shares
//     the User-Agent / timeout / error type with the rating import.
//   * `syncLigaTennisaTournaments` upserts by (source, external_id) and marks
//     rows that left the feed as closed — rows are never deleted.
//
// Privacy: the feed embeds player ids, draws and match slots. The validator
// whitelists tournament fields only; player ids are used transiently to count
// entries. Draws and results are mirrored separately by
// `liga-tennisa-results.ts` (id + public name per player, nothing else).
// =============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  LT_BASE_URL,
  LT_TIERS,
  LtUpstreamError,
  UPSTREAM_TIMEOUT_MS,
  fetchWithTimeout,
  type LtTier,
} from "@/lib/rating/external/liga-tennisa";
import {
  LtPlayersOrder,
  LtTournamentFeedItem,
  type ExternalTournamentRegistrationStatus,
  type ExternalTournamentStatus,
} from "@/lib/validators/external-tournaments";

export const LT_SOURCE = "liga_tennisa" as const;
export const LT_API_TOURNAMENTS = `${LT_BASE_URL}/api/tournaments`;
export const LT_TOURNAMENT_URL_PREFIX = `${LT_BASE_URL}/tournaments`;

/** Upstream `status`: 1 = «Запись», 2 = in progress, 3 = finished (archive). */
const LT_STATUS_REGISTRATION = 1;
const LT_STATUS_IN_PROGRESS = 2;
const LT_TYPE_DOUBLES = 201;
/** ligatennisa.com shows every tournament as a 10-day window from start_date. */
export const LT_TOURNAMENT_SPAN_DAYS = 9;
const VENUE_MAX_LENGTH = 120;

export type ExternalTournamentUpsert = {
  source: typeof LT_SOURCE;
  external_id: string;
  name: string;
  starts_on: string;
  ends_on: string;
  city: string | null;
  venue: string | null;
  category: LtTier | null;
  discipline: "singles" | "doubles";
  registration_status: ExternalTournamentRegistrationStatus;
  registration_url: string;
  participants_count: number | null;
  max_participants: null;
  fee_byn: null;
  image_url: string | null;
  status: ExternalTournamentStatus;
};

export function ltTournamentStatus(status: number): ExternalTournamentStatus {
  if (status === LT_STATUS_REGISTRATION) return "registration";
  if (status === LT_STATUS_IN_PROGRESS) return "in_progress";
  return status > LT_STATUS_IN_PROGRESS ? "finished" : "registration";
}

/**
 * Validate the feed row-by-row: one malformed tournament must not hide the
 * rest. Throws only when the payload is not an array or every row is broken
 * (a schema change upstream) so the sync never closes everything by mistake.
 */
export function parseLtTournamentFeed(json: unknown): LtTournamentFeedItem[] {
  if (!Array.isArray(json)) {
    throw new LtUpstreamError("liga_tennisa_schema_mismatch", 200);
  }
  const items: LtTournamentFeedItem[] = [];
  for (const row of json) {
    const parsed = LtTournamentFeedItem.safeParse(row);
    if (parsed.success) items.push(parsed.data);
  }
  if (json.length > 0 && items.length === 0) {
    throw new LtUpstreamError("liga_tennisa_schema_mismatch", 200);
  }
  return items;
}

/** Tier from the tournament name («ИТОГОВЫЙ LEGGER 2026»), else from the numeric level. */
export function ltTournamentCategory(name: string, level: number | null): LtTier | null {
  const upper = name.toUpperCase();
  for (const tier of [...LT_TIERS].reverse()) {
    if (new RegExp(`(^|[^A-Z])${tier.toUpperCase()}([^A-Z]|$)`, "u").test(upper)) return tier;
  }
  if (level != null && level >= 0 && level < LT_TIERS.length) return LT_TIERS[level] ?? null;
  return null;
}

/**
 * Number of entries as ligatennisa.com displays it: singles count players;
 * doubles count formed pairs plus players still looking for a partner.
 */
export function countLtEntries(playersOrder: string | null, doubles: boolean): number | null {
  if (!playersOrder) return null;
  let json: unknown;
  try {
    json = JSON.parse(playersOrder);
  } catch {
    return null;
  }
  const parsed = LtPlayersOrder.safeParse(json);
  if (!parsed.success) return null;
  const players = parsed.data.players;
  if (!doubles) return players.length;
  const pairs = parsed.data.pairs ?? [];
  const paired = new Set(pairs.flat());
  const solo = players.filter((id) => !paired.has(id)).length;
  return pairs.length + solo;
}

/** `address` doubles as a free-form description on some events — keep it only if it reads like a place. */
export function ltVenue(address: string | null): string | null {
  if (!address || address.includes("\n") || address.length > VENUE_MAX_LENGTH) return null;
  return address.charAt(0).toUpperCase() + address.slice(1);
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function mapLtTournament(item: LtTournamentFeedItem): ExternalTournamentUpsert | null {
  const startsOn = item.start_date.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(startsOn)) return null;
  const doubles = item.tournament_type === LT_TYPE_DOUBLES;
  const logo = item.logo_url;
  const imageUrl = logo
    ? logo.startsWith("https://")
      ? logo
      : logo.startsWith("/")
        ? `${LT_BASE_URL}${logo}`
        : null
    : null;

  return {
    source: LT_SOURCE,
    external_id: String(item.id),
    name: item.name.replace(/\s+/gu, " "),
    starts_on: startsOn,
    ends_on: addDays(startsOn, LT_TOURNAMENT_SPAN_DAYS),
    city: item.city,
    venue: ltVenue(item.address),
    category: ltTournamentCategory(item.name, item.tournament_level),
    discipline: doubles ? "doubles" : "singles",
    registration_status: item.status === LT_STATUS_REGISTRATION ? "open" : "closed",
    registration_url: `${LT_TOURNAMENT_URL_PREFIX}/${item.id}`,
    participants_count: countLtEntries(item.players_order, doubles),
    max_participants: null,
    fee_byn: null,
    image_url: imageUrl,
    status: ltTournamentStatus(item.status),
  };
}

export async function fetchLtTournaments(): Promise<LtTournamentFeedItem[]> {
  let resp: Response;
  try {
    resp = await fetchWithTimeout(LT_API_TOURNAMENTS, UPSTREAM_TIMEOUT_MS);
  } catch (err) {
    throw new LtUpstreamError("liga_tennisa_unreachable", 0, err);
  }
  if (!resp.ok) throw new LtUpstreamError("liga_tennisa_bad_status", resp.status);

  let json: unknown;
  try {
    json = await resp.json();
  } catch (err) {
    throw new LtUpstreamError("liga_tennisa_invalid_json", resp.status, err);
  }
  return parseLtTournamentFeed(json);
}

export type LtTournamentSyncResult = {
  fetched: number;
  upserted: number;
  /** Tournaments seen for the first time. */
  added: number;
  open: number;
  closed_missing: number;
};

export async function syncLigaTennisaTournaments(
  service: SupabaseClient,
): Promise<LtTournamentSyncResult> {
  const items = await fetchLtTournaments();
  const syncedAt = new Date().toISOString();
  const rows = items
    .map(mapLtTournament)
    .filter((r): r is ExternalTournamentUpsert => r !== null)
    .map((r) => ({ ...r, synced_at: syncedAt }));

  let added = 0;
  if (rows.length > 0) {
    const { data: existing, error: readError } = (await service
      .from("external_tournaments")
      .select("external_id")
      .eq("source", LT_SOURCE)
      .in(
        "external_id",
        rows.map((r) => r.external_id),
      )) as { data: Array<{ external_id: string }> | null; error: { message: string } | null };
    if (readError) throw new Error(`external_tournaments read failed: ${readError.message}`);
    const known = new Set((existing ?? []).map((r) => r.external_id));
    added = rows.filter((r) => !known.has(r.external_id)).length;
  }

  if (rows.length > 0) {
    const { error } = await service
      .from("external_tournaments")
      .upsert(rows as never, { onConflict: "source,external_id" });
    if (error) throw new Error(`external_tournaments upsert failed: ${error.message}`);
  }

  let closeQuery = service
    .from("external_tournaments")
    .update({ registration_status: "closed" } as never)
    .eq("source", LT_SOURCE)
    .eq("registration_status", "open");
  if (rows.length > 0) {
    closeQuery = closeQuery.not(
      "external_id",
      "in",
      `(${rows.map((r) => `"${r.external_id}"`).join(",")})`,
    );
  }
  const { data: closed, error: closeError } = (await closeQuery.select("id")) as {
    data: Array<{ id: string }> | null;
    error: { message: string } | null;
  };
  if (closeError) throw new Error(`external_tournaments close failed: ${closeError.message}`);

  return {
    fetched: items.length,
    upserted: rows.length,
    added,
    open: rows.filter((r) => r.registration_status === "open").length,
    closed_missing: closed?.length ?? 0,
  };
}
