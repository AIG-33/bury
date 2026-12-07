-- ============================================================
-- Liga Tennisa «after the last match» as the league shows it.
--
-- The league's eloPoints also move between matches (recalculations), so the
-- change between two of our snapshots is not the change of a match. Keep the
-- league's own differenceElo / differenceDoublesElo from the latest read; the
-- rating tiles show it as «после последнего матча».
-- Numbers only; RLS of external_players (public read, service writes) applies.
-- ============================================================

alter table public.external_players
  add column if not exists lt_elo_diff integer check (lt_elo_diff between -1000 and 1000),
  add column if not exists lt_doubles_elo_diff integer
    check (lt_doubles_elo_diff between -1000 and 1000);

comment on column public.external_players.lt_elo_diff is
  'League''s own singles Elo change after the player''s last match (latest read; null = none shown).';
comment on column public.external_players.lt_doubles_elo_diff is
  'League''s own doubles Elo change after the player''s last match (latest read; null = none shown).';
