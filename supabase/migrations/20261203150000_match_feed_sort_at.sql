-- ============================================================
-- Chronological /matches timeline: public_match_feed_search gains `sort_at`.
--
--   sort_at = event_at, except time-TBD matches (`time_tbd`, an upcoming
--   match without a court slot that public_match_feed parks at noon) which
--   sort at the last second of their Minsk day — after the matches that
--   have a real time. The feed pages by keyset cursors on (sort_at, id) in
--   both directions from «now» (lib/matches/timeline.ts).
--
-- Rebuilt with drop + create because a view's `*` is expanded at creation
-- time; this also picks up every column public_match_feed has today.
-- Nothing else depends on this view.
-- ============================================================

drop view if exists public.public_match_feed_search;

create view public.public_match_feed_search
  with (security_invoker = false) as
select
  f.*,
  translate(coalesce(f.search_names, ''), 'ё', 'е')            as names_norm,
  translate(lower(coalesce(f.tournament_name, '')), 'ё', 'е')  as tournament_norm,
  case
    when f.time_tbd then
      ((date_trunc('day', f.event_at at time zone 'Europe/Minsk') + interval '1 day' - interval '1 second')
        at time zone 'Europe/Minsk')
    else f.event_at
  end                                                          as sort_at
from public.public_match_feed f;

comment on view public.public_match_feed_search is
  'public_match_feed + ё/е-normalised names / tournament name for token search + sort_at (time-TBD matches last in their Minsk day).';

grant select on public.public_match_feed_search to anon, authenticated;
