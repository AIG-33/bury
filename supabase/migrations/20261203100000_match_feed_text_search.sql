-- ============================================================
-- /matches search by player name AND tournament name.
--
--   * match_search_tokens(q) — lower-case, ё→е, split on non-alphanumerics,
--     distinct, max 6 tokens. Tokens are alphanumeric only, so they are safe
--     inside LIKE / PostgREST ilike patterns without escaping.
--   * public_match_feed_search — public_match_feed + normalised (ё→е,
--     lower) player names and tournament name for token search. Built on
--     top of the feed so the base view is not redefined.
--   * public_match_feed_tournaments — tournaments that can appear in the
--     feed: our public, non-draft/cancelled tournaments and Liga Tennisa
--     tournaments, with the number of feed matches each.
--   * search_match_feed_tournaments(q, limit) — suggestions for the
--     combobox «Турниры» group.
--   * search_match_feed_players(q, limit) — now token-based: every query
--     word must occur in the name, any order («Иванов Иван» = «Иван
--     Иванов», «иван ив»), ё/е-insensitive.
--
-- Privacy: only names, dates and counts of already-public tournaments.
-- Views cannot carry RLS; base tables keep RLS ON.
-- ============================================================

create or replace function public.match_search_tokens(p_query text)
returns text[]
language sql
immutable
parallel safe
as $$
  select coalesce(array_agg(tok order by first_pos), '{}'::text[])
  from (
    select tok, min(pos) as first_pos
    from unnest(
      regexp_split_to_array(translate(lower(coalesce(p_query, '')), 'ё', 'е'), '[^[:alnum:]]+')
    ) with ordinality as x(tok, pos)
    where tok <> ''
    group by tok
    order by min(pos)
    limit 6
  ) t;
$$;

comment on function public.match_search_tokens(text) is
  'Search tokens for /matches: lower-case, ё→е, alphanumeric words, distinct, max 6.';

grant execute on function public.match_search_tokens(text) to anon, authenticated;

create or replace view public.public_match_feed_search
  with (security_invoker = false) as
select
  f.*,
  translate(coalesce(f.search_names, ''), 'ё', 'е')            as names_norm,
  translate(lower(coalesce(f.tournament_name, '')), 'ё', 'е')  as tournament_norm
from public.public_match_feed f;

comment on view public.public_match_feed_search is
  'public_match_feed + ё/е-normalised lower-case player names and tournament name for token search.';

grant select on public.public_match_feed_search to anon, authenticated;

create or replace view public.public_match_feed_tournaments
  with (security_invoker = false) as
select
  'pt:' || t.id::text                                   as tournament_key,
  'playtennis'::text                                    as source,
  t.id                                                  as tournament_id,
  null::text                                            as external_id,
  t.name,
  t.starts_on,
  t.ends_on,
  coalesce(c.n, 0)::int                                 as matches_count,
  translate(lower(t.name), 'ё', 'е')                    as name_norm
from public.tournaments t
left join (
  select tournament_id, count(*) as n
  from public.public_match_feed
  where source = 'playtennis' and tournament_id is not null
  group by tournament_id
) c on c.tournament_id = t.id
where t.privacy = 'public'
  and t.status not in ('draft', 'cancelled')
union all
select
  'lt:' || et.external_id,
  'liga_tennisa',
  null::uuid,
  et.external_id,
  et.name,
  et.starts_on,
  et.ends_on,
  coalesce(c.n, 0)::int,
  translate(lower(et.name), 'ё', 'е')
from public.external_tournaments et
left join (
  -- Same inclusion rule as the `lt` branch of public_match_feed.
  select em.external_tournament_id, count(*) as n
  from public.external_matches em
  join public.external_tournaments e2 on e2.id = em.external_tournament_id
  where em.side1_player1_id is not null
    and em.side2_player1_id is not null
    and (em.winner_side is not null
         or coalesce((em.score->>'walkover')::boolean, false)
         or jsonb_array_length(coalesce(em.score->'sets', '[]'::jsonb)) > 0
         or e2.status <> 'finished')
  group by em.external_tournament_id
) c on c.external_tournament_id = et.id;

comment on view public.public_match_feed_tournaments is
  'Tournaments that can appear in /matches (our public non-draft + Liga Tennisa) with feed match counts.';

grant select on public.public_match_feed_tournaments to anon, authenticated;

create or replace function public.search_match_feed_tournaments(p_query text, p_limit int default 12)
returns table (
  tournament_key text,
  source         text,
  name           text,
  starts_on      date,
  ends_on        date,
  matches_count  int,
  prefix_match   boolean
)
language sql
stable
security invoker
set search_path = public
as $$
  with tok as (
    select public.match_search_tokens(p_query) as t,
           char_length(btrim(coalesce(p_query, ''))) as len
  )
  select
    v.tournament_key, v.source, v.name, v.starts_on, v.ends_on, v.matches_count,
    not exists (
      select 1 from unnest(tok.t) x
      where not (v.name_norm like x || '%' or v.name_norm ~ ('[^[:alnum:]]' || x))
    ) as prefix_match
  from public.public_match_feed_tournaments v, tok
  where tok.len between 2 and 80
    and cardinality(tok.t) > 0
    and v.matches_count > 0
    and not exists (select 1 from unnest(tok.t) x where strpos(v.name_norm, x) = 0)
  order by prefix_match desc, v.starts_on desc nulls last, v.matches_count desc, v.name
  limit least(greatest(coalesce(p_limit, 12), 1), 30);
$$;

comment on function public.search_match_feed_tournaments(text, int) is
  'Tournament suggestions for /matches: every query token in the name; word-prefix matches first, then newest.';

grant execute on function public.search_match_feed_tournaments(text, int) to anon, authenticated;

create or replace function public.search_match_feed_players(p_query text, p_limit int default 24)
returns table (
  player_key     text,
  player_id      uuid,
  lt_external_id text,
  display_name   text,
  avatar_url     text,
  matches_count  int,
  pt_matches     int,
  lt_matches     int,
  prefix_match   boolean
)
language sql
stable
security invoker
set search_path = public
as $$
  with tok as (
    select public.match_search_tokens(p_query) as t,
           char_length(btrim(coalesce(p_query, ''))) as len
  ),
  p as (
    select v.*, translate(v.search_names, 'ё', 'е') as norm
    from public.public_match_feed_players v
  )
  select
    p.player_key, p.player_id, p.lt_external_id, p.display_name, p.avatar_url,
    p.matches_count, p.pt_matches, p.lt_matches,
    not exists (
      select 1 from unnest(tok.t) x
      where not (p.norm like x || '%' or p.norm ~ ('[^[:alnum:]]' || x))
    ) as prefix_match
  from p, tok
  where tok.len between 2 and 80
    and cardinality(tok.t) > 0
    and not exists (select 1 from unnest(tok.t) x where strpos(p.norm, x) = 0)
  order by prefix_match desc, p.matches_count desc, p.display_name
  limit least(greatest(coalesce(p_limit, 24), 1), 50);
$$;

comment on function public.search_match_feed_players(text, int) is
  'Player suggestions for /matches: every query token in the name (any order, ё/е-insensitive); '
  'word-prefix matches first, then by matches played.';
