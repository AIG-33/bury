-- ============================================================
-- Unified public match feed: PlayTennis matches + Liga Tennisa results.
--
-- Product shape:
--   /matches (and the «Все матчи» segment of /m/matches) shows ONE
--   chronological feed of every public match from both sources, with
--   date / player / source / status / city filters and server-side
--   pagination. The page queries this view with PostgREST filters only.
--
-- What is included:
--   * PlayTennis friendly matches — only finished outcomes (completed,
--     walkover_*, retired_*, dsq_*). Proposed / pending / scheduled /
--     cancelled friendlies stay private.
--   * PlayTennis tournament matches — only for tournaments with
--     privacy = 'public'. Finished outcomes + upcoming (pending/scheduled)
--     matches where both sides are already known. Cancelled never shown.
--   * Liga Tennisa matches (external_matches) — played (winner, sets or
--     walkover recorded) or upcoming in a not-yet-finished tournament.
--     Byes / TBD slots (a side without players) are skipped.
--
-- Privacy: Liga Tennisa players are exposed as upstream display name +
-- public ligatennisa.com profile URL only (same as /tournaments/lt/*), plus
-- our profile id when the player linked the LT account (external_ratings is
-- already public-read). No avatars, contacts or ratings for LT players.
-- Our players: display name + avatar from public_player_basic, as in
-- public_matches_feed.
--
-- RLS: views cannot carry RLS policies. Like public_matches_feed this view
-- runs with the owner's rights (security_invoker = false) so anon can see
-- confirmed friendlies; visibility is enforced by the explicit WHERE
-- clauses above and the column whitelist. Underlying tables keep RLS ON.
-- ============================================================

create index if not exists matches_played_at_idx
  on public.matches (played_at desc nulls last);

create index if not exists external_matches_played_at_idx
  on public.external_matches (played_at desc nulls last);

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
ours as (
  select
    m.id,
    'playtennis'::text as source,
    case when m.outcome in ('pending', 'scheduled') then 'upcoming' else 'played' end as status,
    coalesce(
      m.played_at,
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
                          as search_names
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
  where m.outcome not in ('proposed', 'cancelled')
    and (
      (m.tournament_id is null
        and m.outcome not in ('pending', 'scheduled'))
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
    coalesce(
      em.played_at,
      (et.starts_on::timestamp + interval '12 hours') at time zone 'Europe/Minsk'
    ) as event_at,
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
                          as search_names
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
  where em.winner_side is not null
     or coalesce((em.score->>'walkover')::boolean, false)
     or jsonb_array_length(coalesce(em.score->'sets', '[]'::jsonb)) > 0
     or et.status <> 'finished'
)
select * from ours
union all
select * from lt;

comment on view public.public_match_feed is
  'Unified public match feed for /matches: PlayTennis friendlies (finished only) '
  'and public-tournament matches + Liga Tennisa results. One row per match, '
  'sets normalised to {p1, p2, tb_p1, tb_p2}; sides s1/s2 × players p1/p2. '
  'LT players: display name + ligatennisa.com URL (+ our id when linked) only.';

grant select on public.public_match_feed to anon, authenticated;

create or replace view public.public_match_feed_cities
  with (security_invoker = false) as
select city, count(*)::int as matches_count
from public.public_match_feed
where city is not null
group by city;

comment on view public.public_match_feed_cities is
  'Distinct cities of public_match_feed with match counts — options for the /matches city filter.';

grant select on public.public_match_feed_cities to anon, authenticated;
