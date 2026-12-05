-- ------------------------------------------------------------
-- player_match_stats: Liga Tennisa matches of linked players count too, as if
-- the league were one of our clubs. Only played-out results (a winner, no
-- walkover) — the same rule as ltRecord() in lib/external-tournaments/lt-elo.ts.
-- Columns and their order are unchanged.
-- ------------------------------------------------------------

create or replace view public.player_match_stats as
select
  m.player_id,
  count(*) as completed_count,
  count(*) filter (where m.won) as wins_count,
  count(*) filter (where not m.won) as losses_count,
  count(*) filter (where not m.is_doubles) as singles_completed_count,
  count(*) filter (where m.won and not m.is_doubles) as singles_wins_count,
  count(*) filter (where not m.won and not m.is_doubles) as singles_losses_count,
  count(*) filter (where m.is_doubles) as doubles_completed_count,
  count(*) filter (where m.won and m.is_doubles) as doubles_wins_count,
  count(*) filter (where not m.won and m.is_doubles) as doubles_losses_count
from (
  select p1_id as player_id, (winner_side = 'p1') as won, is_doubles
  from public.public_matches_feed
  where outcome = 'completed' and winner_side is not null and p1_id is not null
  union all
  select p2_id as player_id, (winner_side = 'p2') as won, is_doubles
  from public.public_matches_feed
  where outcome = 'completed' and winner_side is not null and p2_id is not null
  union all
  select p1_partner_id as player_id, (winner_side = 'p1') as won, is_doubles
  from public.public_matches_feed
  where outcome = 'completed' and winner_side is not null and p1_partner_id is not null
  union all
  select p2_partner_id as player_id, (winner_side = 'p2') as won, is_doubles
  from public.public_matches_feed
  where outcome = 'completed' and winner_side is not null and p2_partner_id is not null
  union all
  select
    r.player_id,
    (em.winner_side = case
      when ep.id in (em.side1_player1_id, em.side1_player2_id) then 1
      else 2
    end) as won,
    (em.side1_player2_id is not null or em.side2_player2_id is not null) as is_doubles
  from public.external_ratings r
  join public.external_players ep
    on ep.source = 'liga_tennisa' and ep.external_id = r.external_id
  join public.external_matches em
    on ep.id in (em.side1_player1_id, em.side1_player2_id, em.side2_player1_id, em.side2_player2_id)
  where r.source = 'liga_tennisa'
    and em.winner_side is not null
    and coalesce((em.score ->> 'walkover')::boolean, false) = false
) m
group by m.player_id;

comment on view public.player_match_stats is
  'Per-player W/L aggregate: public_matches_feed plus played-out Liga Tennisa '
  'matches of linked players (external_ratings). Overall columns include all '
  'disciplines (doubles partners counted); singles_* / doubles_* split them.';

grant select on public.player_match_stats to anon, authenticated;
