-- ============================================================
-- Live score: participants keep the set/game score of a match while it is
-- being played; viewers see it next to the «Играют» badge in real time.
--
--   * match_live_scores — one row per match (ours: match_id, Liga Tennisa:
--     external_match_id). `state` is the scoreboard (LiveScoreState in
--     lib/validators/live-score.ts: format, finished sets, current set,
--     undo stack); `version` is bumped on every change — writers send the
--     version they saw and lose with a conflict instead of double-counting
--     a game the other participant already entered. `subject_id` mirrors
--     the feed row id (= match id / external match id) for Realtime filters.
--     status: live → finished (result handed to the usual confirmation /
--     organizer / LT sync) or abandoned (scoring cancelled).
--   * match_live_score_events — audit log: who changed what and when, with
--     the scoreboard before/after.
--   * live_score_role(match, external) — the caller's right to score:
--     'side1' / 'side2' (participant; for LT the linked PlayTennis account),
--     'organizer' (owner / co-admin of the match's tournament), 'admin', or
--     null. Used by RLS here and by the server actions.
--   * live_score_commit(...) — compare-and-swap write + audit row in one
--     transaction; service role only (the actions check the role first).
--   * public_match_feed: a friendly with an active live score shows up in
--     the feed (as upcoming → «Играют»), and a live score started before the
--     scheduled time pulls event_at back to the start of scoring, so the
--     match reads as live everywhere (time_tbd no longer applies). Columns
--     are unchanged — create or replace keeps the dependent views.
--
-- Freshness: a live score untouched for 6 h, or finished over 48 h ago, is
-- ignored (abandoned scoring must not keep a match «Играют» forever).
--
-- RLS: live scores are readable where the match itself is public (Liga
-- Tennisa, public tournaments, friendlies — like the feed) or by those who
-- may score it; events only by those who may score it. No write policies —
-- writes go through live_score_commit with the service role.
-- ============================================================

create table if not exists public.match_live_scores (
  id                 uuid primary key default gen_random_uuid(),
  match_id           uuid unique references public.matches(id) on delete cascade,
  external_match_id  uuid unique references public.external_matches(id) on delete cascade,
  subject_id         uuid generated always as (coalesce(match_id, external_match_id)) stored,
  state              jsonb not null,
  status             text not null default 'live'
                       check (status in ('live', 'finished', 'abandoned')),
  version            integer not null default 1 check (version >= 1),
  started_by         uuid references public.profiles(id) on delete set null,
  updated_by         uuid references public.profiles(id) on delete set null,
  started_at         timestamptz not null default now(),
  finished_at        timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (num_nonnulls(match_id, external_match_id) = 1)
);

create index if not exists match_live_scores_subject_idx on public.match_live_scores (subject_id);
create index if not exists match_live_scores_active_idx
  on public.match_live_scores (updated_at desc) where status in ('live', 'finished');

alter table public.match_live_scores enable row level security;

drop trigger if exists trg_match_live_scores_updated on public.match_live_scores;
create trigger trg_match_live_scores_updated
  before update on public.match_live_scores
  for each row execute function set_updated_at();

comment on table public.match_live_scores is
  'Live set/game score of a match being played (ours or Liga Tennisa). state: LiveScoreState (lib/validators/live-score.ts). Display overlay only — the official result stays in matches / external_matches.';

create table if not exists public.match_live_score_events (
  id             uuid primary key default gen_random_uuid(),
  live_score_id  uuid not null references public.match_live_scores(id) on delete cascade,
  actor_id       uuid references public.profiles(id) on delete set null,
  action         text not null
                   check (action in ('start', 'game', 'tiebreak', 'undo', 'finish', 'approve', 'cancel')),
  payload        jsonb not null default '{}'::jsonb,
  version        integer not null,
  state_before   jsonb,
  state_after    jsonb not null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index if not exists match_live_score_events_score_idx
  on public.match_live_score_events (live_score_id, created_at desc);

alter table public.match_live_score_events enable row level security;

drop trigger if exists trg_match_live_score_events_updated on public.match_live_score_events;
create trigger trg_match_live_score_events_updated
  before update on public.match_live_score_events
  for each row execute function set_updated_at();

comment on table public.match_live_score_events is
  'Audit log of live score changes: actor, action (payload: LiveScoreAction), scoreboard before/after.';

-- ------------------------------------------------------------------
-- Who may score
-- ------------------------------------------------------------------
create or replace function public.live_score_role(_match_id uuid, _external_match_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  m record;
begin
  if uid is null then
    return null;
  end if;
  if _match_id is not null then
    select p1_id, p1_partner_id, p2_id, p2_partner_id, tournament_id
      into m
      from matches
     where id = _match_id;
    if not found then
      return null;
    end if;
    if uid = m.p1_id or uid = m.p1_partner_id then
      return 'side1';
    end if;
    if uid = m.p2_id or uid = m.p2_partner_id then
      return 'side2';
    end if;
    if m.tournament_id is not null and public.can_manage_tournament(m.tournament_id) then
      return 'organizer';
    end if;
  elsif _external_match_id is not null then
    select side1_player1_id, side1_player2_id, side2_player1_id, side2_player2_id
      into m
      from external_matches
     where id = _external_match_id;
    if not found then
      return null;
    end if;
    if exists (
      select 1
        from external_players x
        join external_ratings r on r.source = x.source and r.external_id = x.external_id
       where r.player_id = uid
         and x.id in (m.side1_player1_id, m.side1_player2_id)
    ) then
      return 'side1';
    end if;
    if exists (
      select 1
        from external_players x
        join external_ratings r on r.source = x.source and r.external_id = x.external_id
       where r.player_id = uid
         and x.id in (m.side2_player1_id, m.side2_player2_id)
    ) then
      return 'side2';
    end if;
  else
    return null;
  end if;
  if public.is_admin() then
    return 'admin';
  end if;
  return null;
end;
$$;

revoke all on function public.live_score_role(uuid, uuid) from public;
grant execute on function public.live_score_role(uuid, uuid) to anon, authenticated, service_role;

create or replace function public.live_score_visible(_match_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from matches m
     where m.id = _match_id
       and m.outcome not in ('proposed', 'cancelled')
       and (m.tournament_id is null or public.is_tournament_visible(m.tournament_id))
  )
  or public.live_score_role(_match_id, null) is not null;
$$;

revoke all on function public.live_score_visible(uuid) from public;
grant execute on function public.live_score_visible(uuid) to anon, authenticated, service_role;

drop policy if exists match_live_scores_read on public.match_live_scores;
create policy match_live_scores_read on public.match_live_scores
  for select to anon, authenticated
  using (external_match_id is not null or public.live_score_visible(match_id));

grant select on public.match_live_scores to anon, authenticated;

drop policy if exists match_live_score_events_read on public.match_live_score_events;
create policy match_live_score_events_read on public.match_live_score_events
  for select to authenticated
  using (
    exists (
      select 1
        from public.match_live_scores s
       where s.id = live_score_id
         and public.live_score_role(s.match_id, s.external_match_id) is not null
    )
  );

grant select on public.match_live_score_events to authenticated;

-- ------------------------------------------------------------------
-- Compare-and-swap write + audit row
-- ------------------------------------------------------------------
create or replace function public.live_score_commit(
  p_match_id          uuid,
  p_external_match_id uuid,
  p_actor             uuid,
  p_expected_version  integer,
  p_action            text,
  p_payload           jsonb,
  p_state             jsonb,
  p_status            text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row    match_live_scores;
  v_before jsonb;
begin
  if num_nonnulls(p_match_id, p_external_match_id) <> 1 then
    raise exception 'live_score_commit: exactly one of match / external match';
  end if;

  select *
    into v_row
    from match_live_scores
   where (p_match_id is not null and match_id = p_match_id)
      or (p_external_match_id is not null and external_match_id = p_external_match_id)
   for update;

  if not found then
    if p_expected_version <> 0 then
      return jsonb_build_object('ok', false, 'conflict', true, 'row', null);
    end if;
    begin
      insert into match_live_scores (match_id, external_match_id, state, status, version,
                                     started_by, updated_by, finished_at)
      values (p_match_id, p_external_match_id, p_state, p_status, 1,
              p_actor, p_actor, case when p_status = 'finished' then now() end)
      returning * into v_row;
    exception when unique_violation then
      select *
        into v_row
        from match_live_scores
       where (p_match_id is not null and match_id = p_match_id)
          or (p_external_match_id is not null and external_match_id = p_external_match_id);
      return jsonb_build_object('ok', false, 'conflict', true, 'row', to_jsonb(v_row));
    end;
    v_before := null;
  else
    if v_row.version <> p_expected_version then
      return jsonb_build_object('ok', false, 'conflict', true, 'row', to_jsonb(v_row));
    end if;
    v_before := v_row.state;
    update match_live_scores
       set state       = p_state,
           status      = p_status,
           version     = version + 1,
           updated_by  = p_actor,
           started_by  = case when p_action = 'start' then p_actor else started_by end,
           started_at  = case when p_action = 'start' then now() else started_at end,
           finished_at = case
                           when p_status = 'finished' then coalesce(finished_at, now())
                           when p_status = 'live' then null
                           else finished_at
                         end
     where id = v_row.id
    returning * into v_row;
  end if;

  insert into match_live_score_events (live_score_id, actor_id, action, payload, version,
                                       state_before, state_after)
  values (v_row.id, p_actor, p_action, coalesce(p_payload, '{}'::jsonb), v_row.version,
          v_before, p_state);

  return jsonb_build_object('ok', true, 'conflict', false, 'row', to_jsonb(v_row));
end;
$$;

revoke all on function public.live_score_commit(uuid, uuid, uuid, integer, text, jsonb, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.live_score_commit(uuid, uuid, uuid, integer, text, jsonb, jsonb, text)
  to service_role;

-- ------------------------------------------------------------------
-- Realtime (postgres_changes honours the RLS policy above)
-- ------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'match_live_scores'
     ) then
    alter publication supabase_realtime add table public.match_live_scores;
  end if;
end;
$$;

-- ------------------------------------------------------------------
-- Feed: live friendlies + early starts (same columns as 20261203090000)
-- ------------------------------------------------------------------
create or replace view public.public_match_feed
  with (security_invoker = false) as
with tournament_first_venue as (
  select distinct on (tv.tournament_id)
    tv.tournament_id,
    tv.venue_id
  from public.tournament_venues tv
  join public.venues v on v.id = tv.venue_id
  order by tv.tournament_id, lower(v.name)
),
playoff_depth as (
  select tournament_id, max(round) as max_round
  from public.matches
  where tournament_id is not null
    and round is not null
    and coalesce(stage, 'playoff') = 'playoff'
    and coalesce(bracket_side, 'main') = 'main'
  group by tournament_id
),
active_live as (
  select ls.id, ls.match_id, ls.external_match_id, ls.started_at
  from public.match_live_scores ls
  where (ls.status = 'live' and ls.updated_at > now() - interval '6 hours')
     or (ls.status = 'finished' and coalesce(ls.finished_at, ls.updated_at) > now() - interval '48 hours')
),
ours as (
  select
    m.id,
    'playtennis'::text as source,
    case when m.outcome in ('pending', 'scheduled') then 'upcoming' else 'played' end as status,
    coalesce(
      m.played_at,
      case when al.id is not null then least(coalesce(m.scheduled_at, al.started_at), al.started_at) end,
      m.scheduled_at,
      case when t.starts_on is not null
        then (t.starts_on::timestamp + interval '12 hours') at time zone 'Europe/Minsk'
      end,
      m.updated_at
    ) as event_at,
    m.is_doubles,
    case
      when m.sets is null or jsonb_typeof(m.sets) <> 'array' then '[]'::jsonb
      else coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'p1',    coalesce((s->>'p1_games')::int, (s->>'p1')::int),
            'p2',    coalesce((s->>'p2_games')::int, (s->>'p2')::int),
            'tb_p1', coalesce(nullif(s->>'tiebreak_p1', '')::int, nullif(s->>'tb_p1', '')::int),
            'tb_p2', coalesce(nullif(s->>'tiebreak_p2', '')::int, nullif(s->>'tb_p2', '')::int)
          )
          order by ord
        )
        from jsonb_array_elements(m.sets) with ordinality as x(s, ord)
      ), '[]'::jsonb)
    end as sets,
    null::text as score_note,
    (case
      when m.winner_side = 'p1' then 1
      when m.winner_side = 'p2' then 2
      when m.outcome in ('walkover_p1', 'retired_p2', 'dsq_p2') then 1
      when m.outcome in ('walkover_p2', 'retired_p1', 'dsq_p1') then 2
    end)::smallint as winner_side,
    m.outcome like 'walkover_%' as walkover,
    m.outcome like 'retired_%' as retired,
    m.outcome like 'dsq_%' as dsq,
    m.p1_id               as s1_p1_id,
    p1.display_name       as s1_p1_name,
    p1.avatar_url         as s1_p1_avatar,
    null::text            as s1_p1_url,
    m.p1_partner_id       as s1_p2_id,
    pp1.display_name      as s1_p2_name,
    pp1.avatar_url        as s1_p2_avatar,
    null::text            as s1_p2_url,
    m.p2_id               as s2_p1_id,
    p2.display_name       as s2_p1_name,
    p2.avatar_url         as s2_p1_avatar,
    null::text            as s2_p1_url,
    m.p2_partner_id       as s2_p2_id,
    pp2.display_name      as s2_p2_name,
    pp2.avatar_url        as s2_p2_avatar,
    null::text            as s2_p2_url,
    m.tournament_id,
    null::text            as tournament_external_id,
    t.name                as tournament_name,
    case
      when m.tournament_id is null then null
      when m.stage = 'group' then 'group'
      when m.stage = 'third_place' then 'third_place'
      when m.round is not null and pd.max_round is not null
           and coalesce(m.bracket_side, 'main') = 'main' then
        case pd.max_round - m.round
          when 0 then 'final'
          when 1 then 'semifinal'
          when 2 then 'quarterfinal'
          else 'round_of_' || (power(2, pd.max_round - m.round + 1))::int::text
        end
    end as round_code,
    nullif(btrim(v.city), '') as city,
    lower(concat_ws(' ', p1.display_name, pp1.display_name, p2.display_name, pp2.display_name))
                          as search_names,
    null::text            as s1_p1_lt,
    null::text            as s1_p2_lt,
    null::text            as s2_p1_lt,
    null::text            as s2_p2_lt,
    (m.outcome in ('pending', 'scheduled')
      and m.played_at is null and m.scheduled_at is null and al.id is null) as time_tbd
  from public.matches m
  left join public.public_player_basic p1  on p1.id  = m.p1_id
  left join public.public_player_basic p2  on p2.id  = m.p2_id
  left join public.public_player_basic pp1 on pp1.id = m.p1_partner_id
  left join public.public_player_basic pp2 on pp2.id = m.p2_partner_id
  left join public.tournaments t           on t.id   = m.tournament_id
  left join playoff_depth pd               on pd.tournament_id = m.tournament_id
  left join public.courts c                on c.id   = m.court_id
  left join tournament_first_venue tfv     on tfv.tournament_id = m.tournament_id
  left join public.venues v                on v.id   = coalesce(c.venue_id, tfv.venue_id)
  left join active_live al                 on al.match_id = m.id
  where m.outcome not in ('proposed', 'cancelled')
    and (
      (m.tournament_id is null
        and m.outcome not in ('pending', 'scheduled'))
      or (m.tournament_id is null
        and m.outcome = 'scheduled'
        and al.id is not null)
      or (m.tournament_id is not null
        and t.privacy = 'public'
        and (m.outcome not in ('pending', 'scheduled')
             or (m.p1_id is not null and m.p2_id is not null)))
    )
),
lt as (
  select
    em.id,
    'liga_tennisa'::text as source,
    case
      when em.winner_side is not null
        or coalesce((em.score->>'walkover')::boolean, false)
        or jsonb_array_length(coalesce(em.score->'sets', '[]'::jsonb)) > 0
      then 'played'
      else 'upcoming'
    end as status,
    case
      when al.id is not null
        and em.winner_side is null
        and not coalesce((em.score->>'walkover')::boolean, false)
        and jsonb_array_length(coalesce(em.score->'sets', '[]'::jsonb)) = 0
      then least(coalesce(em.played_at, al.started_at), al.started_at)
      when em.played_at is not null then em.played_at
      when em.winner_side is null
        and not coalesce((em.score->>'walkover')::boolean, false)
        and jsonb_array_length(coalesce(em.score->'sets', '[]'::jsonb)) = 0
      then (greatest(et.starts_on, (now() at time zone 'Europe/Minsk')::date)::timestamp
             + interval '12 hours') at time zone 'Europe/Minsk'
      else (et.starts_on::timestamp + interval '12 hours') at time zone 'Europe/Minsk'
    end as event_at,
    (em.side1_player2_id is not null or em.side2_player2_id is not null) as is_doubles,
    coalesce((
      select jsonb_agg(
        jsonb_build_object('p1', (s->>'p1')::int, 'p2', (s->>'p2')::int, 'tb_p1', null, 'tb_p2', null)
        order by ord
      )
      from jsonb_array_elements(coalesce(em.score->'sets', '[]'::jsonb)) with ordinality as x(s, ord)
    ), '[]'::jsonb) as sets,
    case when em.score is null then em.score_text end as score_note,
    em.winner_side,
    coalesce((em.score->>'walkover')::boolean, false) as walkover,
    coalesce((em.score->>'retired')::boolean, false) as retired,
    false as dsq,
    r11.player_id         as s1_p1_id,
    x11.display_name      as s1_p1_name,
    null::text            as s1_p1_avatar,
    x11.profile_url       as s1_p1_url,
    r12.player_id         as s1_p2_id,
    x12.display_name      as s1_p2_name,
    null::text            as s1_p2_avatar,
    x12.profile_url       as s1_p2_url,
    r21.player_id         as s2_p1_id,
    x21.display_name      as s2_p1_name,
    null::text            as s2_p1_avatar,
    x21.profile_url       as s2_p1_url,
    r22.player_id         as s2_p2_id,
    x22.display_name      as s2_p2_name,
    null::text            as s2_p2_avatar,
    x22.profile_url       as s2_p2_url,
    null::uuid            as tournament_id,
    et.external_id        as tournament_external_id,
    et.name               as tournament_name,
    em.round              as round_code,
    nullif(btrim(et.city), '') as city,
    lower(concat_ws(' ', x11.display_name, x12.display_name, x21.display_name, x22.display_name))
                          as search_names,
    x11.external_id       as s1_p1_lt,
    x12.external_id       as s1_p2_lt,
    x21.external_id       as s2_p1_lt,
    x22.external_id       as s2_p2_lt,
    (em.played_at is null
      and al.id is null
      and em.winner_side is null
      and not coalesce((em.score->>'walkover')::boolean, false)
      and jsonb_array_length(coalesce(em.score->'sets', '[]'::jsonb)) = 0) as time_tbd
  from public.external_matches em
  join public.external_tournaments et      on et.id = em.external_tournament_id
  join public.external_players x11         on x11.id = em.side1_player1_id
  join public.external_players x21         on x21.id = em.side2_player1_id
  left join public.external_players x12    on x12.id = em.side1_player2_id
  left join public.external_players x22    on x22.id = em.side2_player2_id
  left join public.external_ratings r11    on r11.source = x11.source and r11.external_id = x11.external_id
  left join public.external_ratings r12    on r12.source = x12.source and r12.external_id = x12.external_id
  left join public.external_ratings r21    on r21.source = x21.source and r21.external_id = x21.external_id
  left join public.external_ratings r22    on r22.source = x22.source and r22.external_id = x22.external_id
  left join active_live al                 on al.external_match_id = em.id
  where em.winner_side is not null
     or coalesce((em.score->>'walkover')::boolean, false)
     or jsonb_array_length(coalesce(em.score->'sets', '[]'::jsonb)) > 0
     or et.status <> 'finished'
)
select * from ours
union all
select * from lt;

grant select on public.public_match_feed to anon, authenticated;
