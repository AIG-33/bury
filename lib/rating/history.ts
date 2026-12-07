import { createSupabaseServerClient } from "@/lib/supabase/server";
import { dropLateSeedRows } from "./timeline";

// =============================================================================
// Read-only helpers for the player's "Rating" tab.
//
// The tab is discipline-aware: singles and doubles are two fully separate
// ladders, so every query (profile columns, history rows, match list) is
// filtered by the requested discipline.
//
// Liga Tennisa matches of a linked player feed the same Elo (see
// lib/rating/replay.ts); their history rows carry source = 'liga_tennisa'
// and are listed next to our matches as `ltMatches`.
// =============================================================================

export type RatingDiscipline = "singles" | "doubles";

export type EloPoint = {
  id: string;
  created_at: string;
  old_elo: number;
  new_elo: number;
  delta: number;
  k_factor: number;
  multiplier: number;
  reason: "match" | "manual_adjustment" | "onboarding" | "seasonal_decay" | "external_import";
  match_id: string | null;
  external_match_id: string | null;
  source: "playtennis" | "liga_tennisa";
};

export type EloHero = {
  current_elo: number;
  elo_status: "provisional" | "established";
  rated_matches_count: number;
  delta_30d: number;
  best_elo: number;
  worst_elo: number;
};

export type RatingMatchSet = {
  p1_games: number;
  p2_games: number;
  tiebreak_p1?: number | null;
  tiebreak_p2?: number | null;
};

export type RatingMatchRow = {
  id: string;
  played_at: string;
  is_p1: boolean;
  is_doubles: boolean;
  my_partner_name: string | null;
  opponent_partner_name: string | null;
  i_am_winner: boolean | null;
  outcome: "completed" | "cancelled";
  sets: RatingMatchSet[] | null;
  opponent: {
    id: string;
    display_name: string | null;
    avatar_url: string | null;
    current_elo: number;
  };
  /** The opponent's Elo on this ladder right before the match. */
  opponent_elo_before?: number | null;
  tournament_id: string | null;
  tournament_name: string | null;
  /** null when no rating_history row was attached (e.g. cancelled match). */
  delta: number | null;
  /** new_elo right after this match was applied. null if no Elo change. */
  new_elo: number | null;
};

/** A rated Liga Tennisa match of the viewer (their LT account is linked). */
export type RatingLtMatchRow = {
  id: string;
  played_at: string;
  is_p1: boolean;
  is_doubles: boolean;
  i_am_winner: boolean;
  sets: RatingMatchSet[];
  /** Opponent captain; `profile_id` when they also have a PlayTennis account. */
  opponent: {
    name: string;
    profile_id: string | null;
    profile_url: string | null;
    /** Liga Tennisa player id — our mirror card is /players/lt/{external_id}. */
    external_id: string;
  };
  opponent_partner_name: string | null;
  my_partner_name: string | null;
  tournament: { external_id: string; name: string };
  delta: number;
  new_elo: number;
};

export type RatingTabPayload = {
  playerId: string;
  discipline: RatingDiscipline;
  hero: EloHero;
  history: EloPoint[];
  recentMatches: RatingMatchRow[];
  ltMatches: RatingLtMatchRow[];
  // True when the player still needs to take the onboarding quiz to get a
  // real starting Elo. The rating page uses this to surface a prominent CTA.
  needs_onboarding_quiz: boolean;
};

const HISTORY_LIMIT = 20;
const MATCHES_LIMIT = 30;

export async function loadMyRatingTab(
  discipline: RatingDiscipline = "singles",
  { historyLimit = HISTORY_LIMIT, matchesLimit = MATCHES_LIMIT } = {},
): Promise<RatingTabPayload | null> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const isDoubles = discipline === "doubles";

  const [profileRes, historyRes, matchesRes] = await Promise.all([
    supabase
      .from("profiles")
      .select(
        "current_elo, elo_status, rated_matches_count, " +
          "current_elo_doubles, elo_status_doubles, rated_matches_count_doubles, " +
          "onboarding_completed_at",
      )
      .eq("id", user.id)
      .single(),
    supabase
      .from("rating_history")
      .select(
        "id, created_at, old_elo, new_elo, delta, k_factor, multiplier, reason, match_id, external_match_id, source",
      )
      .eq("player_id", user.id)
      .eq("discipline", discipline)
      .order("created_at", { ascending: false })
      .limit(historyLimit),
    supabase
      .from("matches")
      .select(
        "id, p1_id, p2_id, p1_partner_id, p2_partner_id, is_doubles, outcome, sets, " +
          "winner_side, played_at, created_at, tournament_id",
      )
      .or(
        `p1_id.eq.${user.id},p2_id.eq.${user.id},` +
          `p1_partner_id.eq.${user.id},p2_partner_id.eq.${user.id}`,
      )
      .eq("is_doubles", isDoubles)
      .in("outcome", ["completed", "cancelled"])
      .order("played_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(matchesLimit),
  ]);

  const rawProfile = (profileRes.data as {
    current_elo: number;
    elo_status: "provisional" | "established";
    rated_matches_count: number;
    current_elo_doubles: number;
    elo_status_doubles: "provisional" | "established";
    rated_matches_count_doubles: number;
    onboarding_completed_at: string | null;
  } | null) ?? {
    current_elo: 1000,
    elo_status: "provisional" as const,
    rated_matches_count: 0,
    current_elo_doubles: 1000,
    elo_status_doubles: "provisional" as const,
    rated_matches_count_doubles: 0,
    onboarding_completed_at: null,
  };

  const profile = isDoubles
    ? {
        current_elo: rawProfile.current_elo_doubles,
        elo_status: rawProfile.elo_status_doubles,
        rated_matches_count: rawProfile.rated_matches_count_doubles,
      }
    : {
        current_elo: rawProfile.current_elo,
        elo_status: rawProfile.elo_status,
        rated_matches_count: rawProfile.rated_matches_count,
      };

  // chart consumes oldest → newest
  const history = dropLateSeedRows(((historyRes.data ?? []) as EloPoint[]).slice().reverse());

  const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const recent = history.filter((p) => Date.parse(p.created_at) >= thirtyDaysAgo);
  const delta_30d = recent.reduce((sum, p) => sum + (p.delta ?? 0), 0);
  const allElos = history.length > 0 ? history.map((p) => p.new_elo) : [profile.current_elo];

  const hero: EloHero = {
    current_elo: profile.current_elo,
    elo_status: profile.elo_status,
    rated_matches_count: profile.rated_matches_count,
    delta_30d,
    best_elo: Math.max(...allElos),
    worst_elo: Math.min(...allElos),
  };

  // -- Build the "recent matches with Elo delta" list --------------------
  const matchRows = (matchesRes.data ?? []) as Array<{
    id: string;
    p1_id: string;
    p2_id: string;
    p1_partner_id: string | null;
    p2_partner_id: string | null;
    is_doubles: boolean;
    outcome: "completed" | "cancelled";
    sets: RatingMatchSet[] | null;
    winner_side: "p1" | "p2" | null;
    played_at: string | null;
    created_at: string;
    tournament_id: string | null;
  }>;

  const sideOf = (m: (typeof matchRows)[number]) =>
    m.p1_id === user.id || m.p1_partner_id === user.id ? "p1" : "p2";

  // Everyone but the viewer — opposing captain plus (for doubles) both
  // partner slots and possibly the viewer's own captain.
  const opponentIds = Array.from(
    new Set(
      matchRows
        .flatMap((m) => [m.p1_id, m.p2_id, m.p1_partner_id, m.p2_partner_id])
        .filter((x): x is string => x != null && x !== user.id),
    ),
  );

  const opponentById = new Map<string, RatingMatchRow["opponent"]>();
  if (opponentIds.length > 0) {
    // profiles is self-read under RLS; opponents come from the public view.
    const { data } = (await supabase
      .from("public_player_basic")
      .select("id, display_name, avatar_url, current_elo, current_elo_doubles")
      .in("id", opponentIds)) as {
      data: Array<RatingMatchRow["opponent"] & { current_elo_doubles: number }> | null;
    };
    for (const p of data ?? []) {
      opponentById.set(p.id, {
        id: p.id,
        display_name: p.display_name,
        avatar_url: p.avatar_url,
        // Show the opponent's rating on the SAME ladder as the tab.
        current_elo: isDoubles ? p.current_elo_doubles : p.current_elo,
      });
    }
  }

  const tournamentIds = Array.from(
    new Set(matchRows.map((m) => m.tournament_id).filter((x): x is string => x != null)),
  );
  const tournamentNameById = new Map<string, string>();
  if (tournamentIds.length > 0) {
    const { data } = (await supabase
      .from("tournaments")
      .select("id, name")
      .in("id", tournamentIds)) as {
      data: Array<{ id: string; name: string }> | null;
    };
    for (const t of data ?? []) tournamentNameById.set(t.id, t.name);
  }

  // rating_history rows of every participant keyed by match × player: the
  // viewer's delta + the opponent's rating at match time.
  const matchIds = matchRows.map((m) => m.id);
  const eloByMatch = new Map<string, { delta: number; new_elo: number; old_elo: number }>();
  const eloKey = (matchId: string, playerId: string) => `${matchId}:${playerId}`;
  if (matchIds.length > 0) {
    const { data } = (await supabase
      .from("rating_history")
      .select("match_id, player_id, delta, old_elo, new_elo, created_at")
      .eq("reason", "match")
      .eq("discipline", discipline)
      .in("match_id", matchIds)
      .order("created_at", { ascending: false })) as {
      data: Array<{
        match_id: string | null;
        player_id: string;
        delta: number;
        old_elo: number;
        new_elo: number;
        created_at: string;
      }> | null;
    };
    // If there are duplicates (shouldn't be, but defensively), keep the
    // most recent one — the query returns newest first so first wins.
    for (const r of data ?? []) {
      if (!r.match_id) continue;
      const k = eloKey(r.match_id, r.player_id);
      if (eloByMatch.has(k)) continue;
      eloByMatch.set(k, { delta: r.delta, new_elo: r.new_elo, old_elo: r.old_elo });
    }
  }

  const recentMatches: RatingMatchRow[] = matchRows.flatMap((m) => {
    const side = sideOf(m);
    const isP1 = side === "p1";
    const otherId = isP1 ? m.p2_id : m.p1_id;
    const opponent = opponentById.get(otherId);
    if (!opponent) return [];
    const mySideIds = isP1 ? [m.p1_id, m.p1_partner_id] : [m.p2_id, m.p2_partner_id];
    const myPartnerId = mySideIds.find((x) => x != null && x !== user.id) ?? null;
    const opponentPartnerId = isP1 ? m.p2_partner_id : m.p1_partner_id;
    const iAmWinner =
      m.winner_side == null ? null : (m.winner_side === "p1") === isP1 ? true : false;
    const elo = eloByMatch.get(eloKey(m.id, user.id));
    return [
      {
        id: m.id,
        played_at: m.played_at ?? m.created_at,
        is_p1: isP1,
        is_doubles: m.is_doubles,
        my_partner_name: myPartnerId ? (opponentById.get(myPartnerId)?.display_name ?? null) : null,
        opponent_partner_name: opponentPartnerId
          ? (opponentById.get(opponentPartnerId)?.display_name ?? null)
          : null,
        i_am_winner: iAmWinner,
        outcome: m.outcome,
        sets: m.sets,
        opponent,
        opponent_elo_before: eloByMatch.get(eloKey(m.id, otherId))?.old_elo ?? null,
        tournament_id: m.tournament_id,
        tournament_name: m.tournament_id ? (tournamentNameById.get(m.tournament_id) ?? null) : null,
        delta: elo?.delta ?? null,
        new_elo: elo?.new_elo ?? null,
      },
    ];
  });

  const ltMatches = await loadLtMatchRows(supabase, user.id, discipline, matchesLimit);

  return {
    playerId: user.id,
    discipline,
    hero,
    history,
    recentMatches,
    ltMatches,
    needs_onboarding_quiz: !rawProfile.onboarding_completed_at,
  };
}

type ServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;

async function loadLtMatchRows(
  supabase: ServerClient,
  userId: string,
  discipline: RatingDiscipline,
  limit: number,
): Promise<RatingLtMatchRow[]> {
  const { data: hist } = (await supabase
    .from("rating_history")
    .select("external_match_id, delta, new_elo")
    .eq("player_id", userId)
    .eq("source", "liga_tennisa")
    .eq("discipline", discipline)
    .order("created_at", { ascending: false })
    .limit(limit)) as {
    data: Array<{ external_match_id: string | null; delta: number; new_elo: number }> | null;
  };
  const rows = (hist ?? []).filter((h): h is typeof h & { external_match_id: string } =>
    Boolean(h.external_match_id),
  );
  if (rows.length === 0) return [];

  const { data: link } = (await supabase
    .from("external_ratings")
    .select("external_id")
    .eq("player_id", userId)
    .eq("source", "liga_tennisa")
    .maybeSingle()) as { data: { external_id: string } | null };
  if (!link) return [];

  const { data: matches } = (await supabase
    .from("external_matches")
    .select(
      "id, played_at, score, winner_side, side1_player1_id, side1_player2_id, " +
        "side2_player1_id, side2_player2_id, " +
        "external_tournaments(external_id, name, starts_on)",
    )
    .in(
      "id",
      rows.map((r) => r.external_match_id),
    )) as {
    data: Array<{
      id: string;
      played_at: string | null;
      score: { sets?: Array<{ p1: number; p2: number }> } | null;
      winner_side: 1 | 2 | null;
      side1_player1_id: string | null;
      side1_player2_id: string | null;
      side2_player1_id: string | null;
      side2_player2_id: string | null;
      external_tournaments: { external_id: string; name: string; starts_on: string } | null;
    }> | null;
  };
  const matchById = new Map((matches ?? []).map((m) => [m.id, m] as const));

  const playerIds = Array.from(
    new Set(
      (matches ?? [])
        .flatMap((m) => [
          m.side1_player1_id,
          m.side1_player2_id,
          m.side2_player1_id,
          m.side2_player2_id,
        ])
        .filter((x): x is string => x != null),
    ),
  );
  const { data: players } = (await supabase
    .from("external_players")
    .select("id, external_id, display_name, profile_url")
    .in("id", playerIds)) as {
    data: Array<{
      id: string;
      external_id: string;
      display_name: string;
      profile_url: string;
    }> | null;
  };
  const playerById = new Map((players ?? []).map((p) => [p.id, p] as const));
  const me = (players ?? []).find((p) => p.external_id === link.external_id);
  if (!me) return [];

  const { data: linked } = (await supabase
    .from("external_ratings")
    .select("player_id, external_id")
    .eq("source", "liga_tennisa")
    .in(
      "external_id",
      (players ?? []).map((p) => p.external_id),
    )) as { data: Array<{ player_id: string; external_id: string }> | null };
  const profileByExternalId = new Map((linked ?? []).map((l) => [l.external_id, l.player_id]));

  return rows.flatMap((r) => {
    const m = matchById.get(r.external_match_id);
    if (!m || !m.external_tournaments || m.winner_side == null) return [];
    const side1 = [m.side1_player1_id, m.side1_player2_id];
    const isP1 = side1.includes(me.id);
    const mine = isP1 ? side1 : [m.side2_player1_id, m.side2_player2_id];
    const theirs = isP1 ? [m.side2_player1_id, m.side2_player2_id] : side1;
    const opp = theirs[0] ? playerById.get(theirs[0]) : undefined;
    if (!opp) return [];
    const partnerId = mine.find((x) => x != null && x !== me.id) ?? null;
    return [
      {
        id: m.id,
        played_at: m.played_at ?? m.external_tournaments.starts_on,
        is_p1: isP1,
        is_doubles: m.side1_player2_id != null,
        i_am_winner: (m.winner_side === 1) === isP1,
        sets: (m.score?.sets ?? []).map((s) => ({ p1_games: s.p1, p2_games: s.p2 })),
        opponent: {
          name: opp.display_name,
          profile_id: profileByExternalId.get(opp.external_id) ?? null,
          profile_url: opp.profile_url,
          external_id: opp.external_id,
        },
        opponent_partner_name: theirs[1] ? (playerById.get(theirs[1])?.display_name ?? null) : null,
        my_partner_name: partnerId ? (playerById.get(partnerId)?.display_name ?? null) : null,
        tournament: {
          external_id: m.external_tournaments.external_id,
          name: m.external_tournaments.name,
        },
        delta: r.delta,
        new_elo: r.new_elo,
      },
    ];
  });
}
