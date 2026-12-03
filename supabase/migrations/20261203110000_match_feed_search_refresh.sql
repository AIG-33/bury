-- ============================================================
-- Rebuild public_match_feed_search so `f.*` picks up columns appended to
-- public_match_feed after it was created (`time_tbd`, 20261203090000).
-- A view's `*` is expanded once at creation time; re-run this pattern
-- whenever public_match_feed gains columns the feed query selects.
-- Nothing else depends on this view.
-- ============================================================

drop view if exists public.public_match_feed_search;

create view public.public_match_feed_search
  with (security_invoker = false) as
select
  f.*,
  translate(coalesce(f.search_names, ''), 'ё', 'е')            as names_norm,
  translate(lower(coalesce(f.tournament_name, '')), 'ё', 'е')  as tournament_norm
from public.public_match_feed f;

comment on view public.public_match_feed_search is
  'public_match_feed + ё/е-normalised lower-case player names and tournament name for token search.';

grant select on public.public_match_feed_search to anon, authenticated;
