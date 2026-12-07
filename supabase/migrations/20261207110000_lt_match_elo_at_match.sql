-- ============================================================
-- Elo at match time.
--
-- PlayTennis: rating_history already keeps old_elo (rating before the match)
-- and new_elo per player and rated match — PlayTennis and Liga Tennisa
-- matches alike (recalc_ratings_full rewrites them on every replay), so the
-- rating at match time is read from there. No change needed.
--
-- Liga Tennisa: the league's rating after an attributed match is
-- external_player_elo_history.elo_after; before = elo_after − delta. Expose
-- elo_after on the per-match view so cards get both without the history
-- table. Columns are appended (create or replace keeps existing ones).
-- ============================================================

create or replace view public.external_match_lt_elo as
select h.external_match_id,
       p.external_id as player_lt_id,
       h.discipline,
       h.delta,
       h.elo_after
  from public.external_player_elo_history h
  join public.external_players p on p.id = h.external_player_id
 where h.source = 'match' and h.external_match_id is not null and h.delta is not null;

grant select on public.external_match_lt_elo to anon, authenticated;

comment on view public.external_match_lt_elo is
  'League Elo change per attributed LT match and LT player id; elo_after − delta = Elo at match time.';
