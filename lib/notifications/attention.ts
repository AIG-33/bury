/**
 * «Требует внимания» — the single source of every counter in the app.
 *
 * `loadAttentionCounts` returns one number per source; every badge (mobile
 * «Ещё» tab, home bell, items inside «Ещё», the web profile menu, the coach
 * dashboard KPI) is derived from it, so a tab badge always equals the sum of
 * the item badges it summarises and each item leads to where its entries
 * are. Read with the caller's client (RLS: own matches, outbox rows, clubs
 * and tournaments the user manages).
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnySupabase = any;

export const ATTENTION_SOURCES = [
  "proposals",
  "score_confirmations",
  "live_score_approvals",
  "tournament_applications",
  "club_requests",
  "club_ownership_offers",
  "coach_applications",
  "notifications",
] as const;

export type AttentionSource = (typeof ATTENTION_SOURCES)[number];
export type AttentionCounts = Record<AttentionSource, number>;

/** Where each counter's entries live (locale-less in-app paths). */
export const ATTENTION_HREFS: Record<AttentionSource, string> = {
  proposals: "/me/find/proposals",
  score_confirmations: "/me/matches",
  // One /m/live/<id> per match, listed in the feed's «Требует внимания» block.
  live_score_approvals: "/m/notifications",
  tournament_applications: "/me/tournaments/organized",
  club_requests: "/me/clubs/owned",
  club_ownership_offers: "/me/clubs",
  coach_applications: "/admin/coach-applications",
  notifications: "/m/notifications",
};

/** Sources the user must act on (everything except the informational feed). */
export const ACTIONABLE_SOURCES = ATTENTION_SOURCES.filter(
  (s): s is Exclude<AttentionSource, "notifications"> => s !== "notifications",
);

/**
 * Feed templates whose "to-do" is already tracked live by an actionable
 * source (and clears when acted on) — never counted as unread notifications,
 * otherwise one proposal would show up as 2.
 */
export const ACTIONABLE_TEMPLATES: ReadonlySet<string> = new Set([
  "match_proposal",
  "match_result_reported",
  "tournament_application_submitted",
  "club_application_submitted",
  "club_ownership_offered",
]);

/** Unread window: older entries never light the badge even if never opened. */
export const UNREAD_WINDOW_MS = 14 * 24 * 3600_000;

export const EMPTY_ATTENTION: AttentionCounts = {
  proposals: 0,
  score_confirmations: 0,
  live_score_approvals: 0,
  tournament_applications: 0,
  club_requests: 0,
  club_ownership_offers: 0,
  coach_applications: 0,
  notifications: 0,
};

export function attentionTotal(
  counts: AttentionCounts,
  sources: readonly AttentionSource[] = ATTENTION_SOURCES,
): number {
  return sources.reduce((sum, s) => sum + counts[s], 0);
}

export type OutboxFeedRow = {
  template: string;
  payload: unknown;
  created_at: string;
};

/** One event is queued once per channel (email, telegram) — one feed entry. */
export function dedupeOutboxRows<T extends OutboxFeedRow>(rows: readonly T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = `${row.template}:${JSON.stringify(row.payload ?? null)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Is this (de-duplicated) feed entry unread for a user who last opened the feed at `seenAt`? */
export function isUnreadNotification(
  row: OutboxFeedRow,
  seenAt: string | null,
  now: Date = new Date(),
): boolean {
  if (ACTIONABLE_TEMPLATES.has(row.template)) return false;
  const at = Date.parse(row.created_at);
  if (!Number.isFinite(at)) return false;
  if (at < now.getTime() - UNREAD_WINDOW_MS) return false;
  if (seenAt && at <= Date.parse(seenAt)) return false;
  return true;
}

export function countUnreadNotifications(
  rows: readonly OutboxFeedRow[],
  seenAt: string | null,
  now: Date = new Date(),
): number {
  return dedupeOutboxRows(rows).filter((r) => isUnreadNotification(r, seenAt, now)).length;
}

// =============================================================================
// Incoming friendly-match proposals (p2 = user, no answer yet)
// =============================================================================

export type PendingProposal = {
  match_id: string;
  from_id: string;
  from_name: string | null;
  from_avatar: string | null;
  message: string | null;
  created_at: string;
};

export async function loadPendingProposals(
  supabase: AnySupabase,
  userId: string,
): Promise<PendingProposal[]> {
  const { data: rows } = (await supabase
    .from("matches")
    .select("id, p1_id, proposal_message, created_at")
    .eq("p2_id", userId)
    .eq("outcome", "proposed")
    .is("tournament_id", null)
    .is("proposal_responded_at", null)
    .order("created_at", { ascending: false })
    .limit(10)) as {
    data: Array<{
      id: string;
      p1_id: string;
      proposal_message: string | null;
      created_at: string;
    }> | null;
  };
  if (!rows || rows.length === 0) return [];

  const initiatorIds = Array.from(new Set(rows.map((r) => r.p1_id)));
  const { data: profiles } = (await supabase
    .from("public_player_basic")
    .select("id, display_name, avatar_url")
    .in("id", initiatorIds)) as {
    data: Array<{ id: string; display_name: string | null; avatar_url: string | null }> | null;
  };
  const byId = new Map((profiles ?? []).map((p) => [p.id, p]));

  return rows.map((r) => ({
    match_id: r.id,
    from_id: r.p1_id,
    from_name: byId.get(r.p1_id)?.display_name ?? null,
    from_avatar: byId.get(r.p1_id)?.avatar_url ?? null,
    message: r.proposal_message,
    created_at: r.created_at,
  }));
}

type CountRes = { count: number | null };

function countPendingProposals(supabase: AnySupabase, userId: string): Promise<number> {
  return (
    supabase
      .from("matches")
      .select("id", { count: "exact", head: true })
      .eq("p2_id", userId)
      .eq("outcome", "proposed")
      .is("tournament_id", null)
      .is("proposal_responded_at", null) as Promise<CountRes>
  ).then((r) => r.count ?? 0);
}

/**
 * Friendly results the other side reported and the user still has to
 * confirm or dispute — the «Ждут твоего подтверждения» group of /me/matches.
 */
function countScoreConfirmations(supabase: AnySupabase, userId: string): Promise<number> {
  const mine = (slot: string, own: string, other: string) =>
    `and(${slot}.eq.${userId},${own}.eq.false,${other}.eq.true)`;
  return (
    supabase
      .from("matches")
      .select("id", { count: "exact", head: true })
      .eq("outcome", "scheduled")
      .is("tournament_id", null)
      .not("sets", "is", null)
      .not("winner_side", "is", null)
      .or(
        [
          mine("p1_id", "confirmed_by_p1", "confirmed_by_p2"),
          mine("p1_partner_id", "confirmed_by_p1", "confirmed_by_p2"),
          mine("p2_id", "confirmed_by_p2", "confirmed_by_p1"),
          mine("p2_partner_id", "confirmed_by_p2", "confirmed_by_p1"),
        ].join(","),
      ) as Promise<CountRes>
  ).then((r) => r.count ?? 0);
}

/** Running tournaments the user owns or co-administers. */
async function loadManagedTournamentIds(supabase: AnySupabase, userId: string): Promise<string[]> {
  const { data: links } = (await supabase
    .from("tournament_admins")
    .select("tournament_id")
    .eq("player_id", userId)) as { data: Array<{ tournament_id: string }> | null };
  const coAdminIds = (links ?? []).map((r) => r.tournament_id);
  const { data: tournaments } = (await supabase
    .from("tournaments")
    .select("id")
    .or(
      coAdminIds.length > 0
        ? `owner_id.eq.${userId},id.in.(${coAdminIds.join(",")})`
        : `owner_id.eq.${userId}`,
    )
    .in("status", ["draft", "registration", "in_progress"])) as {
    data: Array<{ id: string }> | null;
  };
  return (tournaments ?? []).map((t) => t.id);
}

async function countTournamentApplications(
  supabase: AnySupabase,
  tournamentIds: string[],
): Promise<number> {
  if (tournamentIds.length === 0) return 0;
  const { count } = (await supabase
    .from("tournament_participants")
    .select("id", { count: "exact", head: true })
    .in("tournament_id", tournamentIds)
    .eq("status", "pending")
    .eq("withdrawn", false)) as CountRes;
  return count ?? 0;
}

/** Live scores stay meaningful for 48 h after finishing (see match_live_scores). */
const LIVE_FINISHED_TTL_MS = 48 * 3600_000;

export type LiveScoreApproval = { match_id: string; tournament_id: string };

/**
 * Tournament matches a player finished in live scoring that the organizer
 * still has to approve (the match has no official result yet).
 */
export async function loadLiveScoreApprovals(
  supabase: AnySupabase,
  userId: string,
  now: Date = new Date(),
  tournamentIds?: string[],
): Promise<LiveScoreApproval[]> {
  const ids = tournamentIds ?? (await loadManagedTournamentIds(supabase, userId));
  if (ids.length === 0) return [];
  const { data: live } = (await supabase
    .from("match_live_scores")
    .select("match_id")
    .eq("status", "finished")
    .not("match_id", "is", null)
    .gte("finished_at", new Date(now.getTime() - LIVE_FINISHED_TTL_MS).toISOString())
    .limit(200)) as { data: Array<{ match_id: string }> | null };
  const matchIds = (live ?? []).map((r) => r.match_id);
  if (matchIds.length === 0) return [];
  const { data: matches } = (await supabase
    .from("matches")
    .select("id, tournament_id")
    .in("id", matchIds)
    .in("tournament_id", ids)
    .in("outcome", ["pending", "scheduled"])) as {
    data: Array<{ id: string; tournament_id: string }> | null;
  };
  return (matches ?? []).map((m) => ({ match_id: m.id, tournament_id: m.tournament_id }));
}

/** Join requests waiting in clubs the user owns or administers. */
async function countClubRequests(supabase: AnySupabase, userId: string): Promise<number> {
  const [owned, adminOf] = (await Promise.all([
    supabase.from("clubs").select("id").eq("owner_id", userId),
    supabase
      .from("club_members")
      .select("club_id")
      .eq("user_id", userId)
      .eq("role", "admin")
      .eq("status", "approved"),
  ])) as [{ data: Array<{ id: string }> | null }, { data: Array<{ club_id: string }> | null }];
  const ids = Array.from(
    new Set([
      ...(owned.data ?? []).map((r) => r.id),
      ...(adminOf.data ?? []).map((r) => r.club_id),
    ]),
  );
  if (ids.length === 0) return 0;
  const { count } = (await supabase
    .from("club_members")
    .select("id", { count: "exact", head: true })
    .in("club_id", ids)
    .eq("status", "pending")) as CountRes;
  return count ?? 0;
}

function countOwnershipOffers(supabase: AnySupabase, userId: string): Promise<number> {
  return (
    supabase
      .from("clubs")
      .select("id", { count: "exact", head: true })
      .eq("pending_owner_id", userId)
      .not("pending_owner_at", "is", null) as Promise<CountRes>
  ).then((r) => r.count ?? 0);
}

function countCoachApplications(supabase: AnySupabase): Promise<number> {
  return (
    supabase
      .from("coach_applications")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending") as Promise<CountRes>
  ).then((r) => r.count ?? 0);
}

async function countNotifications(
  supabase: AnySupabase,
  userId: string,
  seenAt: string | null,
  now: Date,
): Promise<number> {
  const windowStart = now.getTime() - UNREAD_WINDOW_MS;
  const since = new Date(
    seenAt ? Math.max(windowStart, Date.parse(seenAt)) : windowStart,
  ).toISOString();
  const { data } = (await supabase
    .from("notifications_outbox")
    .select("template, payload, created_at")
    .eq("recipient_id", userId)
    .gt("created_at", since)
    .order("created_at", { ascending: false })
    .limit(200)) as { data: OutboxFeedRow[] | null };
  return countUnreadNotifications(data ?? [], seenAt, now);
}

/** Every attention counter for the user; independent query chains run concurrently. */
export async function loadAttentionCounts(
  supabase: AnySupabase,
  userId: string,
  now: Date = new Date(),
): Promise<AttentionCounts> {
  const profileP = (
    supabase
      .from("profiles")
      .select("is_admin, notifications_seen_at")
      .eq("id", userId)
      .maybeSingle() as Promise<{
      data: { is_admin: boolean; notifications_seen_at: string | null } | null;
    }>
  )
    .then((r) => r.data)
    .catch(() => null);
  const managedP = loadManagedTournamentIds(supabase, userId).catch((): string[] => []);
  const safe = (p: Promise<number>) => p.catch(() => 0);
  const [
    proposals,
    score_confirmations,
    live_score_approvals,
    tournament_applications,
    club_requests,
    club_ownership_offers,
    coach_applications,
    notifications,
  ] = await Promise.all([
    safe(countPendingProposals(supabase, userId)),
    safe(countScoreConfirmations(supabase, userId)),
    safe(
      managedP
        .then((ids) => loadLiveScoreApprovals(supabase, userId, now, ids))
        .then((r) => r.length),
    ),
    safe(managedP.then((ids) => countTournamentApplications(supabase, ids))),
    safe(countClubRequests(supabase, userId)),
    safe(countOwnershipOffers(supabase, userId)),
    safe(profileP.then((p) => (p?.is_admin ? countCoachApplications(supabase) : 0))),
    safe(
      profileP.then((p) =>
        countNotifications(supabase, userId, p?.notifications_seen_at ?? null, now),
      ),
    ),
  ]);
  return {
    proposals,
    score_confirmations,
    live_score_approvals,
    tournament_applications,
    club_requests,
    club_ownership_offers,
    coach_applications,
    notifications,
  };
}
