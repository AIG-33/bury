-- ============================================================
-- Liga Tennisa avatars: the photo URL a player set on ligatennisa.com.
--
--   * external_players.lt_avatar_url — read by the Elo snapshot from the
--     player's page JSON (pageProps.player.avatar). Only the URL is kept
--     (https, VK CDN / ligatennisa.com hosts, see lib/external-tournaments/
--     lt-avatar.ts); the image is shown straight from the league's CDN and
--     is never copied. Cleared on the next snapshot when the league drops it.
--     Covered by the existing public read policy on external_players.
--   * public_player_basic / public_player_directory: a PlayTennis player
--     without their own photo falls back to the avatar of the LT account
--     they linked. Columns are unchanged — create or replace keeps the
--     dependent views.
--   * public_match_feed: Liga Tennisa rows carry the avatar (linked account's
--     PlayTennis photo first, then the league one). public_match_feed_search
--     selects the same columns and is untouched.
--   * public_match_feed_players: LT-only players get their league avatar.
-- ============================================================

alter table public.external_players
  add column if not exists lt_avatar_url text
    check (lt_avatar_url ~ '^https://' and char_length(lt_avatar_url) <= 2048);

comment on column public.external_players.lt_avatar_url is
  'Avatar URL from the player''s ligatennisa.com page (hotlinked, never copied). Null = no photo.';

-- ------------------------------------------------------------------
-- PlayTennis profiles: own photo, else the linked LT account's
-- ------------------------------------------------------------------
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
      where r.player_id = p.id and r.source = 'liga_tennisa')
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
  p.country
from public.profiles p
left join public.districts d on d.id = p.district_id;

create or replace view public.public_player_directory
  with (security_invoker = false) as
select
  p.id,
  p.display_name,
  coalesce(
    p.avatar_url,
    (select x.lt_avatar_url
       from public.external_ratings r
       join public.external_players x on x.source = r.source and x.external_id = r.external_id
      where r.player_id = p.id and r.source = 'liga_tennisa')
  ) as avatar_url,
  p.city,
  p.district_id,
  p.dominant_hand,
  p.backhand_style,
  p.favorite_surface,
  p.current_elo,
  p.elo_status,
  p.rated_matches_count,
  p.availability,
  p.last_match_at,
  p.is_coach,
  p.created_at,
  p.current_elo_doubles,
  p.elo_status_doubles,
  p.rated_matches_count_doubles,
  p.country
from public.profiles p
where p.visible_in_find_player = true;

-- ------------------------------------------------------------------
-- Feed: avatars on Liga Tennisa rows (same columns as 20261207130000)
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
    coalesce(o11.avatar_url, x11.lt_avatar_url) as s1_p1_avatar,
    x11.profile_url       as s1_p1_url,
    r12.player_id         as s1_p2_id,
    x12.display_name      as s1_p2_name,
    coalesce(o12.avatar_url, x12.lt_avatar_url) as s1_p2_avatar,
    x12.profile_url       as s1_p2_url,
    r21.player_id         as s2_p1_id,
    x21.display_name      as s2_p1_name,
    coalesce(o21.avatar_url, x21.lt_avatar_url) as s2_p1_avatar,
    x21.profile_url       as s2_p1_url,
    r22.player_id         as s2_p2_id,
    x22.display_name      as s2_p2_name,
    coalesce(o22.avatar_url, x22.lt_avatar_url) as s2_p2_avatar,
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
  left join public.profiles o11            on o11.id = r11.player_id
  left join public.profiles o12            on o12.id = r12.player_id
  left join public.profiles o21            on o21.id = r21.player_id
  left join public.profiles o22            on o22.id = r22.player_id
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

-- ------------------------------------------------------------------
-- Player search: league avatar for LT-only players
-- ------------------------------------------------------------------
create or replace view public.public_match_feed_players
  with (security_invoker = false) as
select
  case when s.pt is not null then 'pt:' || s.pt::text else 'lt:' || s.lt end as player_key,
  s.pt                                                as player_id,
  max(s.lt)                                           as lt_external_id,
  coalesce(max(pb.display_name), max(s.name))         as display_name,
  coalesce(max(pb.avatar_url), max(s.avatar))         as avatar_url,
  count(*)::int                                       as matches_count,
  (count(*) filter (where f_source = 'playtennis'))::int   as pt_matches,
  (count(*) filter (where f_source = 'liga_tennisa'))::int as lt_matches,
  lower(concat_ws(' ', max(pb.display_name), string_agg(distinct s.name, ' '))) as search_names
from (
  select f.source as f_source, x.pt, null::text as lt, x.name, null::text as avatar
  from public.public_match_feed f
  cross join lateral (values
    (f.s1_p1_id, f.s1_p1_name),
    (f.s1_p2_id, f.s1_p2_name),
    (f.s2_p1_id, f.s2_p1_name),
    (f.s2_p2_id, f.s2_p2_name)
  ) as x(pt, name)
  where f.source = 'playtennis' and x.pt is not null
  union all
  select 'liga_tennisa', er.player_id, xp.external_id, xp.display_name, xp.lt_avatar_url
  from public.external_matches em
  join public.external_tournaments et on et.id = em.external_tournament_id
  cross join lateral (values
    (em.side1_player1_id), (em.side1_player2_id), (em.side2_player1_id), (em.side2_player2_id)
  ) as slot(xid)
  join public.external_players xp on xp.id = slot.xid
  left join public.external_ratings er on er.source = xp.source and er.external_id = xp.external_id
  where em.side1_player1_id is not null
    and em.side2_player1_id is not null
    and (em.winner_side is not null
         or coalesce((em.score->>'walkover')::boolean, false)
         or jsonb_array_length(coalesce(em.score->'sets', '[]'::jsonb)) > 0
         or et.status <> 'finished')
) s
left join public.public_player_basic pb on pb.id = s.pt
group by 1, s.pt;

grant select on public.public_match_feed_players to anon, authenticated;
