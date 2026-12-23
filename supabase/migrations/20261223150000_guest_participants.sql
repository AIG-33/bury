-- ============================================================
-- Guest participants: an organizer adds a player who has no PlayTennis
-- account (name + optional Liga Tennisa player). Spec:
-- docs/guest-participants.md.
--
-- A guest is a `profiles` row without an auth user (profiles.id has no FK
-- to auth.users), so every existing tournament path — participants,
-- brackets, groups, ladder, live score — works unchanged.
--   * Hidden like an anonymised account: not in find-player / leaderboard,
--     all notification channels off (notifyUser also skips is_guest).
--   * Guest fields are writable only by SECURITY DEFINER functions, the
--     service role and admins (trigger below).
--   * Elo: matches with a guest on any side are never rated
--     (lib/rating/recalc.ts, club-recalc.ts, recalc_ratings_full).
--   * Merge into a real account: merge_guest_profile() (organizer / admin)
--     or automatically when a user links the same LT player.
-- ============================================================

alter table public.profiles
  add column if not exists is_guest boolean not null default false,
  add column if not exists guest_external_player_id uuid
    references public.external_players(id) on delete set null,
  add column if not exists guest_created_by uuid
    references public.profiles(id) on delete set null;

alter table public.profiles drop constraint if exists profiles_guest_fields_check;
alter table public.profiles
  add constraint profiles_guest_fields_check
  check (is_guest or (guest_external_player_id is null and guest_created_by is null));

create unique index if not exists profiles_guest_external_player_key
  on public.profiles (guest_external_player_id)
  where is_guest and guest_external_player_id is not null;

comment on column public.profiles.is_guest is
  'true = organizer-created guest without an auth account (docs/guest-participants.md). '
  'Never notified, never rated, hidden from catalogues.';
comment on column public.profiles.guest_external_player_id is
  'Guest only: the Liga Tennisa player this guest is (rating, avatar, link, auto-merge).';
comment on column public.profiles.guest_created_by is
  'Guest only: organizer who created the guest.';

-- ------------------------------------------------------------
-- Guard: API users (anon / authenticated, non-admin) can neither create a
-- guest nor flip guest fields — otherwise anyone could mark their own
-- profile as a guest and get it merged into another account.
-- SECURITY DEFINER functions run as the owner, so current_user differs.
-- ------------------------------------------------------------
create or replace function public.protect_profile_guest_columns()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user not in ('anon', 'authenticated') or public.is_admin() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.is_guest or new.guest_external_player_id is not null or new.guest_created_by is not null then
      raise exception 'guest_fields_protected' using errcode = '42501';
    end if;
  elsif new.is_guest is distinct from old.is_guest
     or new.guest_external_player_id is distinct from old.guest_external_player_id
     or new.guest_created_by is distinct from old.guest_created_by then
    raise exception 'guest_fields_protected' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_protect_guest on public.profiles;
create trigger trg_profiles_protect_guest
  before insert or update on public.profiles
  for each row execute function public.protect_profile_guest_columns();

-- ------------------------------------------------------------
-- add_tournament_guest: organizer / co-organizer / admin adds a guest as an
-- approved singles participant. Re-uses the guest already created for the
-- same LT player; refuses when that LT player belongs to a real account
-- (add the account instead). Errors are stable codes (raise message).
-- ------------------------------------------------------------
create or replace function public.add_tournament_guest(
  p_tournament_id uuid,
  p_first_name text,
  p_last_name text,
  p_external_player_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_t      record;
  v_first  text := nullif(btrim(coalesce(p_first_name, '')), '');
  v_last   text := nullif(btrim(coalesce(p_last_name, '')), '');
  v_guest  uuid;
  v_pid    uuid;
  v_count  int;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not (public.can_manage_tournament(p_tournament_id) or public.is_admin()) then
    raise exception 'not_owner' using errcode = '42501';
  end if;

  select id, status, discipline, max_participants into v_t
    from tournaments where id = p_tournament_id for update;
  if not found then raise exception 'tournament_not_found'; end if;
  if v_t.status in ('in_progress', 'finished', 'cancelled') then
    raise exception 'tournament_locked';
  end if;
  if v_t.discipline = 'doubles' then raise exception 'guest_doubles_unsupported'; end if;
  if v_first is null and v_last is null then raise exception 'invalid'; end if;
  if char_length(coalesce(v_first, '')) > 60 or char_length(coalesce(v_last, '')) > 60 then
    raise exception 'invalid';
  end if;

  if p_external_player_id is not null then
    if not exists (select 1 from external_players where id = p_external_player_id) then
      raise exception 'lt_player_not_found';
    end if;
    if exists (
      select 1 from external_ratings er
        join external_players ep on ep.source = er.source and ep.external_id = er.external_id
       where ep.id = p_external_player_id
    ) then
      raise exception 'guest_lt_has_account';
    end if;
    select id into v_guest from profiles
     where is_guest and guest_external_player_id = p_external_player_id;
  end if;

  if v_guest is not null and exists (
    select 1 from tournament_participants
     where tournament_id = p_tournament_id and (player_id = v_guest or partner_id = v_guest)
  ) then
    raise exception 'already_registered';
  end if;

  if v_t.max_participants is not null then
    select count(*) into v_count from tournament_participants
     where tournament_id = p_tournament_id and status = 'approved' and not withdrawn;
    if v_count >= v_t.max_participants then raise exception 'tournament_full'; end if;
  end if;

  if v_guest is null then
    insert into profiles (
      id, first_name, last_name, is_guest, guest_external_player_id, guest_created_by,
      is_player, visible_in_find_player, visible_in_leaderboard,
      notification_email, notification_telegram, notification_whatsapp
    ) values (
      gen_random_uuid(), v_first, v_last, true, p_external_player_id, auth.uid(),
      true, false, false,
      false, false, false
    )
    returning id into v_guest;
  end if;

  insert into tournament_participants (tournament_id, player_id, status)
  values (p_tournament_id, v_guest, 'approved')
  returning id into v_pid;
  return v_pid;
end;
$$;

revoke all on function public.add_tournament_guest(uuid, text, text, uuid) from public, anon;
grant execute on function public.add_tournament_guest(uuid, text, text, uuid) to authenticated, service_role;

-- ------------------------------------------------------------
-- Merge a guest into a real account: every participant row and match side
-- moves to the account, then the guest row is deleted. Refused when both
-- play the same tournament. Returns the number of match sides moved.
-- Internal (no permission check) — used by the wrapper and the LT trigger.
-- ------------------------------------------------------------
create or replace function public._merge_guest_profile(p_guest uuid, p_target uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_moved int := 0;
  v_n     int;
begin
  perform 1 from profiles where id = p_guest and is_guest for update;
  if not found then raise exception 'guest_not_found'; end if;
  if p_target is null or not exists (select 1 from profiles where id = p_target and not is_guest) then
    raise exception 'merge_target_not_found';
  end if;
  if exists (
    select 1
      from tournament_participants g
      join tournament_participants a on a.tournament_id = g.tournament_id
     where p_guest in (g.player_id, g.partner_id)
       and p_target in (a.player_id, a.partner_id)
  ) then
    raise exception 'guest_merge_conflict';
  end if;

  update tournament_participants set player_id = p_target where player_id = p_guest;
  update tournament_participants set partner_id = p_target where partner_id = p_guest;
  update matches set p1_id = p_target where p1_id = p_guest;
  get diagnostics v_n = row_count; v_moved := v_moved + v_n;
  update matches set p1_partner_id = p_target where p1_partner_id = p_guest;
  get diagnostics v_n = row_count; v_moved := v_moved + v_n;
  update matches set p2_id = p_target where p2_id = p_guest;
  get diagnostics v_n = row_count; v_moved := v_moved + v_n;
  update matches set p2_partner_id = p_target where p2_partner_id = p_guest;
  get diagnostics v_n = row_count; v_moved := v_moved + v_n;

  delete from profiles where id = p_guest;
  return v_moved;
end;
$$;

revoke all on function public._merge_guest_profile(uuid, uuid) from public, anon, authenticated;
grant execute on function public._merge_guest_profile(uuid, uuid) to service_role;

-- Admin: any guest. Organizer: only a guest whose every tournament they
-- manage (or a guest they created that plays nowhere yet).
create or replace function public.merge_guest_profile(p_guest_id uuid, p_target_id uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not public.is_admin() then
    if exists (
      select 1 from tournament_participants tp
       where p_guest_id in (tp.player_id, tp.partner_id)
         and not public.can_manage_tournament(tp.tournament_id)
    ) then
      raise exception 'not_owner' using errcode = '42501';
    end if;
    if not exists (
      select 1 from tournament_participants tp where p_guest_id in (tp.player_id, tp.partner_id)
    ) and not exists (
      select 1 from profiles where id = p_guest_id and guest_created_by = auth.uid()
    ) then
      raise exception 'not_owner' using errcode = '42501';
    end if;
  end if;
  return public._merge_guest_profile(p_guest_id, p_target_id);
end;
$$;

revoke all on function public.merge_guest_profile(uuid, uuid) from public, anon;
grant execute on function public.merge_guest_profile(uuid, uuid) to authenticated, service_role;

-- ------------------------------------------------------------
-- Auto-merge: a user links the LT player a guest stands for. A conflict
-- (both in one tournament) must not block the LT link — it is logged and
-- left for a manual merge.
-- ------------------------------------------------------------
create or replace function public.external_ratings_merge_guest()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_guest uuid;
begin
  select p.id into v_guest
    from profiles p
    join external_players ep on ep.id = p.guest_external_player_id
   where p.is_guest and ep.source = new.source and ep.external_id = new.external_id;
  if v_guest is null then return new; end if;
  begin
    perform public._merge_guest_profile(v_guest, new.player_id);
  exception when others then
    raise warning 'guest auto-merge skipped (guest %, account %): %', v_guest, new.player_id, sqlerrm;
  end;
  return new;
end;
$$;

revoke all on function public.external_ratings_merge_guest() from public, anon, authenticated;

drop trigger if exists trg_external_ratings_merge_guest on public.external_ratings;
create trigger trg_external_ratings_merge_guest
  after insert or update of external_id on public.external_ratings
  for each row execute function public.external_ratings_merge_guest();

-- ------------------------------------------------------------
-- public_player_basic: + is_guest, guest_external_player_id (appended), and
-- a guest's avatar falls back to their LT player photo.
-- ------------------------------------------------------------
create or replace view public.public_player_basic
  with (security_invoker = false) as
select
  p.id,
  p.display_name,
  coalesce(
    p.avatar_url,
    (select x.lt_avatar_url
       from public.external_ratings r
       join public.external_players x on x.source = r.source and x.external_id = r.external_id
      where r.player_id = p.id and r.source = 'liga_tennisa'),
    (select g.lt_avatar_url from public.external_players g where g.id = p.guest_external_player_id)
  ) as avatar_url,
  p.current_elo,
  p.elo_status,
  p.rated_matches_count,
  p.city,
  p.district_id,
  d.name as district_name,
  p.visible_in_leaderboard,
  p.is_coach,
  p.created_at,
  p.current_elo_doubles,
  p.elo_status_doubles,
  p.rated_matches_count_doubles,
  p.country,
  p.is_guest,
  p.guest_external_player_id
from public.profiles p
left join public.districts d on d.id = p.district_id;

revoke insert, update, delete, truncate, references, trigger on public.public_player_basic from anon, authenticated;
grant select on public.public_player_basic to anon, authenticated;

-- ------------------------------------------------------------
-- Full replay: identical to 20261223120000 plus the guest predicate.
-- ------------------------------------------------------------
create or replace function public.recalc_ratings_full(
  p_trigger text default 'manual',
  p_force boolean default false,
  p_dry_run boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_started      timestamptz := clock_timestamp();
  v_cfg          jsonb;
  v_ok_cfg       boolean;
  v_k_prov       int := 40;
  v_prov_n       int := 5;
  v_k_int        int := 32;
  v_k_est        int := 20;
  v_k_elite      int := 16;
  v_m_friendly   float8 := 0.5;
  v_m_tour       float8 := 1.0;
  v_m_final      float8 := 1.25;
  v_floor        constant int := 100;
  v_elite_elo    constant int := 2200;
  v_divisor      constant float8 := 400;
  v_unlevelled   constant int := 1250;
  v_default      constant int := 1000;
  v_fp           text;
  v_prev_fp      text;
  r              record;
  e1 int; e2 int; e3 int; e4 int;
  c1 int; c2 int; c3 int; c4 int;
  kf1 int; kf2 int; kf3 int; kf4 int;
  n1 int; n2 int; n3 int; n4 int;
  v_m            float8;
  v_ex           float8;
  v_s1           float8;
  v_old          int;
  v_stats        jsonb;
  v_changes      jsonb;
  v_changed_n    int := 0;
  v_hist_del     int := 0;
  v_hist_ins     int := 0;
  v_fixed_upd    int := 0;
  v_run_id       uuid;
  v_skipped      jsonb;
begin
  if p_trigger not in ('lt_sync', 'lt_link', 'lt_unlink', 'admin', 'manual') then
    raise exception 'recalc_ratings_full: unknown trigger %', p_trigger;
  end if;

  perform pg_advisory_xact_lock(hashtext('public.recalc_ratings_full'));
  -- Block incremental rating writes while the timeline is rebuilt.
  lock table public.rating_history in share row exclusive mode;

  -- Same mapping as lib/rating/config.ts (algorithmConfigToRatingConfig).
  select config into v_cfg
    from rating_algorithm_config where is_active order by version desc limit 1;
  v_ok_cfg := v_cfg is not null
    and jsonb_typeof(v_cfg->'k_factors') = 'object'
    and jsonb_typeof(v_cfg->'multipliers') = 'object'
    and (v_cfg->'k_factors') ?& array['provisional', 'intermediate', 'established', 'provisional_until_n_matches']
    and (v_cfg->'multipliers') ?& array['friendly', 'tournament', 'tournament_final'];
  if v_ok_cfg then
    v_k_prov     := (v_cfg->'k_factors'->>'provisional')::int;
    v_k_int      := (v_cfg->'k_factors'->>'intermediate')::int;
    v_k_est      := (v_cfg->'k_factors'->>'established')::int;
    v_prov_n     := (v_cfg->'k_factors'->>'provisional_until_n_matches')::int;
    v_k_elite    := greatest(8, floor(v_k_est * 0.8 + 0.5)::int);
    v_m_friendly := (v_cfg->'multipliers'->>'friendly')::float8;
    v_m_tour     := (v_cfg->'multipliers'->>'tournament')::float8;
    v_m_final    := (v_cfg->'multipliers'->>'tournament_final')::float8;
  end if;

  drop table if exists _rr_link, _rr_ev, _rr_lt, _rr_st, _rr_hist, _rr_seed;

  create temp table _rr_link on commit drop as
    select ep.id as ext, er.player_id as profile
      from external_ratings er
      join external_players ep on ep.source = er.source and ep.external_id = er.external_id;
  alter table _rr_link add primary key (ext);

  create temp table _rr_ev (
    id          uuid not null,
    kind        text not null,      -- match | fixed
    source      text not null,
    ts          timestamptz not null,
    tie         text not null,
    discipline  text not null,
    k1 text, k2 text, k3 text, k4 text,
    winner      smallint,
    mtype       text,
    fixed_delta int,
    fixed_k     int,
    fixed_mult  numeric(3,2)
  ) on commit drop;

  -- Our rated matches (mirrors the skip rules of lib/rating/recalc.ts).
  insert into _rr_ev (id, kind, source, ts, tie, discipline, k1, k2, k3, k4, winner, mtype)
  select m.id, 'match', 'playtennis',
         coalesce(m.played_at, m.created_at),
         lpad(coalesce(m.round, 0)::text, 4, '0') || ':' || lpad(coalesce(m.bracket_slot, 0)::text, 5, '0'),
         case when m.is_doubles then 'doubles' else 'singles' end,
         m.p1_id::text,
         case when m.is_doubles then m.p1_partner_id::text end,
         m.p2_id::text,
         case when m.is_doubles then m.p2_partner_id::text end,
         case when m.winner_side = 'p1' then 1 else 2 end,
         case
           when m.tournament_id is null then 'friendly'
           when m.round is null then 'tournament'
           when m.round = (select max(x.round) from matches x where x.tournament_id = m.tournament_id)
             then 'tournament_final'
           else 'tournament'
         end
    from matches m
   where m.outcome in ('completed', 'retired_p1', 'retired_p2', 'dsq_p1', 'dsq_p2')
     and m.winner_side is not null
     and m.p2_id is not null
     and m.p1_id <> m.p2_id
     and (not m.is_doubles
          or (m.p1_partner_id is not null and m.p2_partner_id is not null
              and m.p1_partner_id not in (m.p1_id, m.p2_id)
              and m.p2_partner_id not in (m.p1_id, m.p2_id, m.p1_partner_id)))
     -- Unrated tournaments (e.g. a court_ladder fun event) never move Elo.
     and not exists (select 1 from tournaments ut
                       where ut.id = m.tournament_id and not ut.is_rated)
     -- Guests have no PlayTennis rating: their matches never move Elo.
     and not exists (select 1 from profiles gp
                       where gp.is_guest
                         and gp.id in (m.p1_id, m.p2_id, m.p1_partner_id, m.p2_partner_id));

  -- History rows of deleted PlayTennis matches: fixed deltas.
  insert into _rr_ev (id, kind, source, ts, tie, discipline, k1, fixed_delta, fixed_k, fixed_mult)
  select rh.id, 'fixed', 'playtennis', rh.created_at, '', rh.discipline, rh.player_id::text,
         rh.new_elo - rh.old_elo, rh.k_factor, rh.multiplier
    from rating_history rh
   where rh.reason = 'match' and rh.source = 'playtennis' and rh.match_id is null;

  -- LT matches with their skip reason (order of checks = classifyLtMatch).
  create temp table _rr_lt on commit drop as
  select m.id,
         coalesce(m.played_at, (t.starts_on::timestamp + interval '12 hours') at time zone 'Europe/Minsk') as ts,
         lpad(coalesce(m.stage_index + 1, 0)::text, 4, '0') || ':' || lpad(coalesce(m.position, 0)::text, 5, '0') as tie,
         t.category,
         case when m.round = 'final' then 'tournament_final' else 'tournament' end as mtype,
         m.winner_side as winner,
         m.side1_player1_id as a1, m.side1_player2_id as a2,
         m.side2_player1_id as b1, m.side2_player2_id as b2,
         case
           when m.winner_side is null then 'no_result'
           when coalesce((m.score->>'walkover')::boolean, false) then 'walkover'
           when coalesce(jsonb_array_length(case when jsonb_typeof(m.score->'sets') = 'array' then m.score->'sets' end), 0) = 0
             then 'no_score'
           when not exists (
             select 1 from jsonb_array_elements(m.score->'sets') s
              where coalesce((s->>'p1')::int, 0) + coalesce((s->>'p2')::int, 0) > 1)
             then 'one_point_format'
           when m.side1_player1_id is null or m.side2_player1_id is null then 'missing_player'
           when (m.side1_player2_id is null) <> (m.side2_player2_id is null) then 'mixed_sides'
           when m.side1_player1_id = m.side2_player1_id
             or m.side1_player2_id in (m.side1_player1_id, m.side2_player1_id)
             or m.side2_player2_id in (m.side1_player1_id, m.side2_player1_id, m.side1_player2_id)
             then 'self_match'
           else null
         end as skip,
         null::text as k1, null::text as k2, null::text as k3, null::text as k4,
         false as all_linked
    from external_matches m
    join external_tournaments t on t.id = m.external_tournament_id;

  update _rr_lt l
     set k1 = coalesce(x1.profile::text, 'x:' || l.a1::text),
         k2 = case when l.a2 is not null then coalesce(x2.profile::text, 'x:' || l.a2::text) end,
         k3 = coalesce(x3.profile::text, 'x:' || l.b1::text),
         k4 = case when l.b2 is not null then coalesce(x4.profile::text, 'x:' || l.b2::text) end,
         all_linked = x1.profile is not null and x3.profile is not null
                      and (l.a2 is null or x2.profile is not null)
                      and (l.b2 is null or x4.profile is not null)
    from _rr_lt l0
    left join _rr_link x1 on x1.ext = l0.a1
    left join _rr_link x2 on x2.ext = l0.a2
    left join _rr_link x3 on x3.ext = l0.b1
    left join _rr_link x4 on x4.ext = l0.b2
   where l.id = l0.id and l.skip is null;

  -- Duplicates of our own matches (see isDuplicateOfOurMatch).
  with sig_ours as (
    select case when a < b collate "C" then a || '|' || b else b || '|' || a end as sig,
           floor((extract(epoch from ts) + 10800) / 86400) as day
      from (
        select ts,
               case when k2 is null then k1
                    when k1 < k2 collate "C" then k1 || '+' || k2 else k2 || '+' || k1 end as a,
               case when k4 is null then k3
                    when k3 < k4 collate "C" then k3 || '+' || k4 else k4 || '+' || k3 end as b
          from _rr_ev where kind = 'match'
      ) s
  ), sig_lt as (
    select id, case when a < b collate "C" then a || '|' || b else b || '|' || a end as sig,
           floor((extract(epoch from ts) + 10800) / 86400) as day
      from (
        select id, ts,
               case when k2 is null then k1
                    when k1 < k2 collate "C" then k1 || '+' || k2 else k2 || '+' || k1 end as a,
               case when k4 is null then k3
                    when k3 < k4 collate "C" then k3 || '+' || k4 else k4 || '+' || k3 end as b
          from _rr_lt where skip is null and all_linked
      ) s
  )
  update _rr_lt l set skip = 'duplicate'
    from sig_lt s
   where l.id = s.id
     and exists (select 1 from sig_ours o where o.sig = s.sig and abs(o.day - s.day) <= 1);

  insert into _rr_ev (id, kind, source, ts, tie, discipline, k1, k2, k3, k4, winner, mtype)
  select id, 'match', 'liga_tennisa', ts, tie,
         case when a2 is null then 'singles' else 'doubles' end,
         k1, k2, k3, k4, winner, mtype
    from _rr_lt where skip is null;

  -- Seeds.
  create temp table _rr_seed (k text not null, d text not null, elo int not null, cnt int not null,
                              primary key (k, d)) on commit drop;

  -- Level of the first levelled LT event per (LT player, discipline).
  with lvl as (
    select distinct on (p.ext, l.d)
           p.ext, l.d,
           case l.category
             when 'Rookies' then 1000 when 'Satellite' then 1150 when 'Futures' then 1350
             when 'Challenger' then 1600 when 'Masters' then 1700 when 'Supreme' then 1850
           end as seed
      from (select *, case when a2 is null then 'singles' else 'doubles' end as d
              from _rr_lt where skip is null
               and category in ('Rookies', 'Satellite', 'Futures', 'Challenger', 'Masters', 'Supreme')) l
      cross join lateral (values (l.a1), (l.a2), (l.b1), (l.b2)) p(ext)
     where p.ext is not null
     order by p.ext, l.d, l.ts, l.tie collate "C", l.id::text collate "C"
  ), players as (
    select distinct p.ext, case when l.a2 is null then 'singles' else 'doubles' end as d
      from _rr_lt l
      cross join lateral (values (l.a1), (l.a2), (l.b1), (l.b2)) p(ext)
     where l.skip is null and p.ext is not null
  )
  insert into _rr_seed (k, d, elo, cnt)
  select coalesce(lk.profile::text, 'x:' || pl.ext::text), pl.d,
         case when lk.profile is null then coalesce(lv.seed, v_unlevelled) else lv.seed end, 0
    from players pl
    left join lvl lv on lv.ext = pl.ext and lv.d = pl.d
    left join _rr_link lk on lk.ext = pl.ext
   where lk.profile is null or lv.seed is not null;
  -- ^ linked rows are level seeds used only for untouched ladders (below).

  create temp table _rr_st (k text not null, d text not null, elo int not null, cnt int not null,
                            primary key (k, d)) on commit drop;

  insert into _rr_st (k, d, elo, cnt)
  select k, d, elo, cnt from _rr_seed where k like 'x:%';

  -- Profile seeds (see profileSeed in lib/rating/replay.ts).
  insert into _rr_st (k, d, elo, cnt)
  select p.id::text, dd.d,
         case when coalesce(h.any_rows, 0) = 0 and dd.cnt = 0 and dd.elo = v_default and ls.elo is not null
              then ls.elo else dd.elo - coalesce(h.sum_delta, 0) end,
         case when coalesce(h.any_rows, 0) = 0 and dd.cnt = 0 and dd.elo = v_default and ls.elo is not null
              then 0 else greatest(0, dd.cnt - coalesce(h.match_rows, 0)) end
    from profiles p
    cross join lateral (values ('singles', p.current_elo, p.rated_matches_count),
                               ('doubles', p.current_elo_doubles, p.rated_matches_count_doubles)) dd(d, elo, cnt)
    left join (
      select player_id, discipline,
             count(*) as any_rows,
             count(*) filter (where reason = 'match') as match_rows,
             sum(new_elo - old_elo) filter (where reason = 'match') as sum_delta
        from rating_history group by 1, 2
    ) h on h.player_id = p.id and h.discipline = dd.d
    left join _rr_seed ls on ls.k = p.id::text and ls.d = dd.d;

  -- Input fingerprint: config + seeds + ordered events.
  select md5(
           coalesce(v_cfg::text, '') || '#' ||
           coalesce((select string_agg(k || '|' || d || '|' || elo || '|' || cnt, ',' order by k collate "C", d)
                       from _rr_st), '') || '#' ||
           coalesce((select string_agg(
                       id::text || kind || source || ts::text || tie || discipline ||
                       coalesce(k1, '') || coalesce(k2, '') || coalesce(k3, '') || coalesce(k4, '') ||
                       coalesce(winner::text, '') || coalesce(mtype, '') || coalesce(fixed_delta::text, ''),
                       ',' order by ts, tie collate "C", id::text collate "C")
                       from _rr_ev), ''))
    into v_fp;

  select fingerprint into v_prev_fp
    from rating_recalc_runs
   where ok and not skipped and not dry_run
   order by created_at desc limit 1;

  select coalesce(jsonb_object_agg(skip, n), '{}'::jsonb) into v_skipped
    from (select skip, count(*) as n from _rr_lt where skip is not null group by 1) s;

  v_stats := jsonb_build_object(
    'events', (select count(*) from _rr_ev),
    'our_matches', (select count(*) from _rr_ev where kind = 'match' and source = 'playtennis'),
    'lt_rated', (select count(*) from _rr_ev where source = 'liga_tennisa'),
    'lt_skipped', v_skipped,
    'fixed', (select count(*) from _rr_ev where kind = 'fixed'),
    'linked_players', (select count(*) from _rr_link)
  );

  if not p_force and not p_dry_run and v_prev_fp is not null and v_prev_fp = v_fp then
    insert into rating_recalc_runs (trigger, ok, skipped, dry_run, fingerprint, duration_ms, stats)
    values (p_trigger, true, true, false, v_fp,
            greatest(0, (extract(epoch from clock_timestamp() - v_started) * 1000)::int),
            v_stats || jsonb_build_object('players_changed', 0))
    returning id into v_run_id;
    return jsonb_build_object('ok', true, 'skipped', true, 'run_id', v_run_id,
                              'fingerprint', v_fp, 'players_changed', 0) || v_stats;
  end if;

  -- Replay.
  create temp table _rr_hist (
    player_id         uuid not null,
    match_id          uuid,
    external_match_id uuid,
    fixed_id          uuid,
    source            text not null,
    discipline        text not null,
    old_elo           int not null,
    new_elo           int not null,
    k_factor          int not null,
    multiplier        numeric(3,2) not null,
    created_at        timestamptz not null
  ) on commit drop;

  for r in select * from _rr_ev order by ts, tie collate "C", id::text collate "C" loop
    if r.kind = 'fixed' then
      insert into _rr_st (k, d, elo, cnt) values (r.k1, r.discipline, v_default, 0)
        on conflict (k, d) do nothing;
      update _rr_st set elo = elo + r.fixed_delta, cnt = cnt + 1
       where k = r.k1 and d = r.discipline
       returning elo - r.fixed_delta into v_old;
      insert into _rr_hist values (r.k1::uuid, null, null, r.id, 'playtennis', r.discipline,
                                   v_old, v_old + r.fixed_delta, r.fixed_k, r.fixed_mult, r.ts);
      continue;
    end if;

    insert into _rr_st (k, d, elo, cnt)
    select x.k, r.discipline, v_default, 0
      from (values (r.k1), (r.k2), (r.k3), (r.k4)) x(k)
     where x.k is not null
    on conflict (k, d) do nothing;

    v_m := case r.mtype when 'friendly' then v_m_friendly
                        when 'tournament_final' then v_m_final
                        else v_m_tour end;
    v_s1 := case when r.winner = 1 then 1 else 0 end;

    select elo, cnt into e1, c1 from _rr_st where k = r.k1 and d = r.discipline;
    select elo, cnt into e3, c3 from _rr_st where k = r.k3 and d = r.discipline;
    kf1 := case when c1 < v_prov_n then v_k_prov when e1 >= v_elite_elo then v_k_elite
               when c1 < 30 then v_k_int else v_k_est end;
    kf3 := case when c3 < v_prov_n then v_k_prov when e3 >= v_elite_elo then v_k_elite
               when c3 < 30 then v_k_int else v_k_est end;

    if r.discipline = 'singles' then
      v_ex := 1 / (1 + power(10::float8, (e3 - e1)::float8 / v_divisor));
      n1 := greatest(v_floor, e1 + floor(kf1 * (v_s1 - v_ex) * v_m + 0.5)::int);
      n3 := greatest(v_floor, e3 + floor(kf3 * ((1 - v_s1) - (1 - v_ex)) * v_m + 0.5)::int);
    else
      select elo, cnt into e2, c2 from _rr_st where k = r.k2 and d = r.discipline;
      select elo, cnt into e4, c4 from _rr_st where k = r.k4 and d = r.discipline;
      kf2 := case when c2 < v_prov_n then v_k_prov when e2 >= v_elite_elo then v_k_elite
                 when c2 < 30 then v_k_int else v_k_est end;
      kf4 := case when c4 < v_prov_n then v_k_prov when e4 >= v_elite_elo then v_k_elite
                 when c4 < 30 then v_k_int else v_k_est end;
      v_ex := 1 / (1 + power(10::float8, ((e3 + e4)::float8 / 2 - (e1 + e2)::float8 / 2) / v_divisor));
      n1 := greatest(v_floor, e1 + floor(kf1 * (v_s1 - v_ex) * v_m + 0.5)::int);
      n2 := greatest(v_floor, e2 + floor(kf2 * (v_s1 - v_ex) * v_m + 0.5)::int);
      n3 := greatest(v_floor, e3 + floor(kf3 * ((1 - v_s1) - (1 - v_ex)) * v_m + 0.5)::int);
      n4 := greatest(v_floor, e4 + floor(kf4 * ((1 - v_s1) - (1 - v_ex)) * v_m + 0.5)::int);
      update _rr_st set elo = n2, cnt = cnt + 1 where k = r.k2 and d = r.discipline;
      update _rr_st set elo = n4, cnt = cnt + 1 where k = r.k4 and d = r.discipline;
      if r.k2 not like 'x:%' then
        insert into _rr_hist values (r.k2::uuid,
          case when r.source = 'playtennis' then r.id end, case when r.source = 'liga_tennisa' then r.id end,
          null, r.source, r.discipline, e2, n2, kf2, v_m::numeric(3,2), r.ts);
      end if;
      if r.k4 not like 'x:%' then
        insert into _rr_hist values (r.k4::uuid,
          case when r.source = 'playtennis' then r.id end, case when r.source = 'liga_tennisa' then r.id end,
          null, r.source, r.discipline, e4, n4, kf4, v_m::numeric(3,2), r.ts);
      end if;
    end if;

    update _rr_st set elo = n1, cnt = cnt + 1 where k = r.k1 and d = r.discipline;
    update _rr_st set elo = n3, cnt = cnt + 1 where k = r.k3 and d = r.discipline;
    if r.k1 not like 'x:%' then
      insert into _rr_hist values (r.k1::uuid,
        case when r.source = 'playtennis' then r.id end, case when r.source = 'liga_tennisa' then r.id end,
        null, r.source, r.discipline, e1, n1, kf1, v_m::numeric(3,2), r.ts);
    end if;
    if r.k3 not like 'x:%' then
      insert into _rr_hist values (r.k3::uuid,
        case when r.source = 'playtennis' then r.id end, case when r.source = 'liga_tennisa' then r.id end,
        null, r.source, r.discipline, e3, n3, kf3, v_m::numeric(3,2), r.ts);
    end if;
  end loop;

  -- Players whose public rating changes.
  with cur as (
    select p.id, dd.d, dd.elo, dd.cnt
      from profiles p
      cross join lateral (values ('singles', p.current_elo, p.rated_matches_count),
                                 ('doubles', p.current_elo_doubles, p.rated_matches_count_doubles)) dd(d, elo, cnt)
  )
  select count(*), coalesce(jsonb_agg(jsonb_build_object(
           'player_id', c.id, 'discipline', c.d, 'old_elo', c.elo, 'new_elo', s.elo,
           'old_count', c.cnt, 'new_count', s.cnt) order by abs(s.elo - c.elo) desc), '[]'::jsonb)
    into v_changed_n, v_changes
    from cur c join _rr_st s on s.k = c.id::text and s.d = c.d
   where s.elo <> c.elo or s.cnt <> c.cnt;

  if not p_dry_run then
    -- History: minimal diff on the match rows, fixed rows rewritten in place.
    with gone as (
      delete from rating_history rh
       where rh.reason = 'match'
         and (rh.match_id is not null or rh.source = 'liga_tennisa')
         and not exists (
           select 1 from _rr_hist h
            where h.fixed_id is null
              and h.player_id = rh.player_id
              and h.match_id is not distinct from rh.match_id
              and h.external_match_id is not distinct from rh.external_match_id
              and h.source = rh.source and h.discipline = rh.discipline
              and h.old_elo = rh.old_elo and h.new_elo = rh.new_elo
              and h.k_factor = rh.k_factor and h.multiplier = rh.multiplier
              and h.created_at = rh.created_at)
      returning 1
    )
    select count(*) into v_hist_del from gone;

    with added as (
      insert into rating_history (player_id, match_id, external_match_id, source, discipline,
                                  old_elo, new_elo, k_factor, multiplier, reason, created_at)
      select h.player_id, h.match_id, h.external_match_id, h.source, h.discipline,
             h.old_elo, h.new_elo, h.k_factor, h.multiplier, 'match', h.created_at
        from _rr_hist h
       where h.fixed_id is null
         and not exists (
           select 1 from rating_history rh
            where rh.reason = 'match'
              and rh.player_id = h.player_id
              and rh.match_id is not distinct from h.match_id
              and rh.external_match_id is not distinct from h.external_match_id
              and rh.source = h.source and rh.discipline = h.discipline
              and rh.old_elo = h.old_elo and rh.new_elo = h.new_elo
              and rh.k_factor = h.k_factor and rh.multiplier = h.multiplier
              and rh.created_at = h.created_at)
      returning 1
    )
    select count(*) into v_hist_ins from added;

    with upd as (
      update rating_history rh
         set old_elo = h.old_elo, new_elo = h.new_elo
        from _rr_hist h
       where h.fixed_id = rh.id
         and (rh.old_elo <> h.old_elo or rh.new_elo <> h.new_elo)
      returning 1
    )
    select count(*) into v_fixed_upd from upd;

    update profiles p
       set current_elo = s.elo,
           rated_matches_count = s.cnt,
           elo_status = case when s.cnt >= v_prov_n then 'established' else 'provisional' end
      from _rr_st s
     where s.k = p.id::text and s.d = 'singles'
       and (p.current_elo <> s.elo or p.rated_matches_count <> s.cnt
            or p.elo_status <> case when s.cnt >= v_prov_n then 'established' else 'provisional' end);

    update profiles p
       set current_elo_doubles = s.elo,
           rated_matches_count_doubles = s.cnt,
           elo_status_doubles = case when s.cnt >= v_prov_n then 'established' else 'provisional' end
      from _rr_st s
     where s.k = p.id::text and s.d = 'doubles'
       and (p.current_elo_doubles <> s.elo or p.rated_matches_count_doubles <> s.cnt
            or p.elo_status_doubles <> case when s.cnt >= v_prov_n then 'established' else 'provisional' end);

    -- Shadow ratings: exactly the unlinked LT players of this replay.
    delete from external_player_ratings epr
     where not exists (select 1 from _rr_st s
                        where s.k = 'x:' || epr.external_player_id::text and s.d = epr.discipline);
    insert into external_player_ratings (external_player_id, discipline, elo, rated_matches_count)
    select substr(s.k, 3)::uuid, s.d, s.elo, s.cnt
      from _rr_st s
     where s.k like 'x:%'
    on conflict (external_player_id, discipline) do update
      set elo = excluded.elo, rated_matches_count = excluded.rated_matches_count
      where external_player_ratings.elo <> excluded.elo
         or external_player_ratings.rated_matches_count <> excluded.rated_matches_count;

    delete from rating_recalc_runs where created_at < now() - interval '90 days';
  end if;

  v_stats := v_stats || jsonb_build_object(
    'players_changed', v_changed_n,
    'shadow_players', (select count(*) from _rr_st where k like 'x:%'),
    'history_deleted', v_hist_del,
    'history_inserted', v_hist_ins,
    'fixed_updated', v_fixed_upd,
    'changes', (select coalesce(jsonb_agg(x), '[]'::jsonb)
                  from (select x from jsonb_array_elements(v_changes) x limit 200) t));

  insert into rating_recalc_runs (trigger, ok, skipped, dry_run, fingerprint, duration_ms, stats)
  values (p_trigger, true, false, p_dry_run, v_fp,
          greatest(0, (extract(epoch from clock_timestamp() - v_started) * 1000)::int), v_stats)
  returning id into v_run_id;

  return jsonb_build_object('ok', true, 'skipped', false, 'dry_run', p_dry_run, 'run_id', v_run_id,
                            'fingerprint', v_fp,
                            'duration_ms', greatest(0, (extract(epoch from clock_timestamp() - v_started) * 1000)::int))
         || v_stats;
end;
$$;

revoke all on function public.recalc_ratings_full(text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.recalc_ratings_full(text, boolean, boolean) to service_role;
