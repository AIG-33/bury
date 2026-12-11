import { cache } from "react";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  buildLtEloSeries,
  ltRecord,
  type LtDiscipline,
  type LtEloHistoryRow,
  type LtEloPoint,
} from "@/lib/external-tournaments/lt-elo";
import { safeLtAvatarUrl } from "@/lib/external-tournaments/lt-avatar";
import { ExternalMatchScore } from "@/lib/validators/external-tournaments";
import { lookupEloBefore } from "@/lib/matches/elo-delta";
import { loadLtEloDeltas } from "@/lib/matches/elo-delta-query";

// Our mirror card of a Liga Tennisa player (/players/lt/[externalId]): the
// league Elo we observed, its archive, and the player's mirrored matches.
// Public data only (ids, names, numbers, avatar URL) — same tables the LT pages read.

const LtPlayerRow = z.object({
  id: z.string().uuid(),
  external_id: z.string(),
  display_name: z.string(),
  profile_url: z.string().url(),
  lt_elo: z.number().int().nullable(),
  lt_doubles_elo: z.number().int().nullable(),
  lt_rank: z.number().int().nullable(),
  lt_doubles_rank: z.number().int().nullable(),
  lt_elo_checked_at: z.string().nullable(),
  lt_elo_diff: z.number().int().nullable().optional(),
  lt_doubles_elo_diff: z.number().int().nullable().optional(),
  lt_avatar_url: z
    .string()
    .nullish()
    .transform((v) => safeLtAvatarUrl(v))
    .optional(),
});

const LtMatchRow = z.object({
  id: z.string().uuid(),
  played_at: z.string().nullable(),
  side1_player1_id: z.string().uuid().nullable(),
  side1_player2_id: z.string().uuid().nullable(),
  side2_player1_id: z.string().uuid().nullable(),
  side2_player2_id: z.string().uuid().nullable(),
  score_text: z.string().nullable(),
  score: ExternalMatchScore.nullable().catch(null),
  winner_side: z.union([z.literal(1), z.literal(2)]).nullable(),
  tournament: z
    .object({ external_id: z.string(), name: z.string(), starts_on: z.string() })
    .nullable(),
});

export type LtCardPerson = {
  name: string;
  href: string | null;
  /** League Elo at match time (attributed matches only). */
  elo?: number | null;
};

export type LtCardMatch = {
  id: string;
  playedAt: string | null;
  tournament: { externalId: string; name: string } | null;
  discipline: LtDiscipline;
  side: 1 | 2;
  partner: LtCardPerson | null;
  opponents: LtCardPerson[];
  winnerSide: 1 | 2 | null;
  sets: Array<{ p1: number; p2: number }>;
  walkover: boolean;
  retired: boolean;
  scoreText: string | null;
  ltDelta: number | null;
  /** The card player's league Elo right before the match (attributed matches only). */
  ltBefore?: number | null;
};

export type LtPlayerCard = {
  player: z.infer<typeof LtPlayerRow>;
  ourPlayerId: string | null;
  series: Record<LtDiscipline, LtEloPoint[]>;
  firstObservedAt: string | null;
  matches: LtCardMatch[];
  record: { wins: number; losses: number; walkovers: number };
  tournaments: number;
};

const PLAYER_COLUMNS =
  "id, external_id, display_name, profile_url, lt_elo, lt_doubles_elo, lt_rank, lt_doubles_rank, lt_elo_checked_at, lt_elo_diff, lt_doubles_elo_diff, lt_avatar_url";
const MATCH_COLUMNS =
  "id, played_at, side1_player1_id, side1_player2_id, side2_player1_id, side2_player2_id, score_text, score, winner_side, tournament:external_tournaments(external_id, name, starts_on)";
const MATCH_LIMIT = 400;

type Db = { data: unknown; error: { message: string } | null };

export const loadLtPlayerCard = cache(async function loadLtPlayerCard(
  externalId: string,
): Promise<LtPlayerCard | null> {
  if (!/^\d{1,10}$/u.test(externalId)) return null;
  const supabase = await createSupabaseServerClient();
  const { data: raw, error } = (await supabase
    .from("external_players")
    .select(PLAYER_COLUMNS)
    .eq("source", "liga_tennisa")
    .eq("external_id", externalId)
    .maybeSingle()) as Db;
  if (error) console.error("[lt-player] load failed", { message: error.message });
  const parsed = LtPlayerRow.safeParse(raw);
  if (!parsed.success) return null;
  const player = parsed.data;
  const slots = ["side1_player1_id", "side1_player2_id", "side2_player1_id", "side2_player2_id"];

  const [link, history, matchRes] = await Promise.all([
    supabase
      .from("external_ratings")
      .select("player_id")
      .eq("source", "liga_tennisa")
      .eq("external_id", externalId)
      .maybeSingle() as unknown as Promise<{ data: { player_id: string } | null }>,
    supabase
      .from("external_player_elo_history")
      .select("discipline, elo_after, delta, observed_at, source, external_match_id")
      .eq("external_player_id", player.id)
      .order("observed_at", { ascending: true })
      .limit(1000) as unknown as Promise<{ data: LtEloHistoryRow[] | null }>,
    supabase
      .from("external_matches")
      .select(MATCH_COLUMNS)
      .or(slots.map((c) => `${c}.eq.${player.id}`).join(","))
      .order("played_at", { ascending: false, nullsFirst: false })
      .limit(MATCH_LIMIT) as unknown as Promise<Db>,
  ]);
  if (matchRes.error)
    console.error("[lt-player] matches failed", { message: matchRes.error.message });

  const rows = (Array.isArray(matchRes.data) ? matchRes.data : [])
    .map((r) => LtMatchRow.safeParse(r))
    .flatMap((r) => (r.success ? [r.data] : []));

  const otherIds = [
    ...new Set(
      rows.flatMap((m) =>
        [m.side1_player1_id, m.side1_player2_id, m.side2_player1_id, m.side2_player2_id].filter(
          (v): v is string => v != null && v !== player.id,
        ),
      ),
    ),
  ];
  const leagueAtMatch = await loadLtEloDeltas(
    rows.filter((m) => m.winner_side != null && !m.score?.walkover).map((m) => m.id),
  );
  const people = new Map<string, { name: string; external_id: string }>();
  for (let i = 0; i < otherIds.length; i += 200) {
    const { data } = (await supabase
      .from("external_players")
      .select("id, external_id, display_name")
      .in("id", otherIds.slice(i, i + 200))) as {
      data: Array<{ id: string; external_id: string; display_name: string }> | null;
    };
    for (const p of data ?? [])
      people.set(p.id, { name: p.display_name, external_id: p.external_id });
  }
  const linkedByExt = new Map<string, string>();
  const extIds = [...people.values()].map((p) => p.external_id);
  for (let i = 0; i < extIds.length; i += 200) {
    const { data } = (await supabase
      .from("external_ratings")
      .select("player_id, external_id")
      .eq("source", "liga_tennisa")
      .in("external_id", extIds.slice(i, i + 200))) as {
      data: Array<{ player_id: string; external_id: string }> | null;
    };
    for (const l of data ?? []) linkedByExt.set(l.external_id, l.player_id);
  }
  const person = (id: string | null, matchId: string): LtCardPerson | null => {
    if (!id) return null;
    const p = people.get(id);
    if (!p) return null;
    const ours = linkedByExt.get(p.external_id);
    return {
      name: p.name,
      href: ours ? `/players/${ours}` : `/players/lt/${p.external_id}`,
      elo: lookupEloBefore(leagueAtMatch, matchId, p.external_id),
    };
  };

  const historyRows = history.data ?? [];
  const changeByMatch = new Map(
    historyRows
      .filter((h) => h.source === "match" && h.external_match_id && h.delta != null)
      .map(
        (h) =>
          [
            h.external_match_id as string,
            { delta: h.delta as number, before: h.elo_after - (h.delta as number) },
          ] as const,
      ),
  );

  const matches: LtCardMatch[] = rows
    .filter((m) => m.side1_player1_id && m.side2_player1_id)
    .map((m) => {
      const side: 1 | 2 =
        m.side1_player1_id === player.id || m.side1_player2_id === player.id ? 1 : 2;
      const mine =
        side === 1
          ? [m.side1_player1_id, m.side1_player2_id]
          : [m.side2_player1_id, m.side2_player2_id];
      const theirs =
        side === 1
          ? [m.side2_player1_id, m.side2_player2_id]
          : [m.side1_player1_id, m.side1_player2_id];
      return {
        id: m.id,
        playedAt: m.played_at,
        tournament: m.tournament
          ? { externalId: m.tournament.external_id, name: m.tournament.name }
          : null,
        discipline: m.side1_player2_id || m.side2_player2_id ? "doubles" : "singles",
        side,
        partner: person(mine.find((id) => id && id !== player.id) ?? null, m.id),
        opponents: theirs.map((id) => person(id, m.id)).filter((p): p is LtCardPerson => p != null),
        winnerSide: m.winner_side,
        sets: m.score?.sets ?? [],
        walkover: m.score?.walkover ?? false,
        retired: m.score?.retired ?? false,
        scoreText: m.score ? null : m.score_text,
        ltDelta: changeByMatch.get(m.id)?.delta ?? null,
        ltBefore: changeByMatch.get(m.id)?.before ?? null,
      };
    });

  return {
    player,
    ourPlayerId: link.data?.player_id ?? null,
    series: buildLtEloSeries(historyRows),
    firstObservedAt: historyRows[0]?.observed_at ?? null,
    matches,
    record: ltRecord(matches),
    tournaments: new Set(matches.map((m) => m.tournament?.externalId).filter(Boolean)).size,
  };
});

/** The LT card of a PlayTennis player who linked their league account, if any. */
export async function loadLtCardForProfile(playerId: string): Promise<LtPlayerCard | null> {
  const supabase = await createSupabaseServerClient();
  const { data } = (await supabase
    .from("external_ratings")
    .select("external_id")
    .eq("source", "liga_tennisa")
    .eq("player_id", playerId)
    .maybeSingle()) as { data: { external_id: string } | null };
  return data ? loadLtPlayerCard(data.external_id) : null;
}
