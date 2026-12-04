-- ============================================================
-- Liga Tennisa player Elo: current snapshot + archive + per-match change.
--
-- The league's public player page exposes, besides PII we never read, four
-- numbers per discipline: Elo (`eloPoints` / `doublesEloPoints`), place in
-- the ranking and the change after the player's last match
-- (`differenceElo` / `differenceDoublesElo`). It keeps no public history,
-- so we archive what we observe:
--   * external_players.lt_*            — the latest observed numbers.
--   * external_player_elo_history      — one row per observed change
--     (source 'match' when attributed to exactly one match, 'snapshot'
--     otherwise / for the first observation). The chart starts at the first
--     observation; no history is reconstructed.
--   * external_matches.result_seen_at  — when our sync first saw the result;
--     a change is attributed to a match only if it is the player's single
--     new result (in that discipline) since the previous snapshot.
-- Still no email, phone, birth date, photo or any other upstream field.
--
-- RLS: public read (ids + numbers only), writes via service role only.
-- ============================================================

alter table public.external_players
  add column if not exists lt_elo integer check (lt_elo between 0 and 5000),
  add column if not exists lt_doubles_elo integer check (lt_doubles_elo between 0 and 5000),
  add column if not exists lt_rank integer check (lt_rank > 0),
  add column if not exists lt_doubles_rank integer check (lt_doubles_rank > 0),
  add column if not exists lt_elo_at timestamptz,
  add column if not exists lt_doubles_elo_at timestamptz,
  add column if not exists lt_elo_checked_at timestamptz;

comment on column public.external_players.lt_elo is
  'Latest observed Liga Tennisa singles Elo (public player page).';
comment on column public.external_players.lt_elo_at is
  'When the current lt_elo value was first observed (baseline for attributing the next change).';
comment on column public.external_players.lt_elo_checked_at is
  'Last time the player page was fetched (refresh queue order).';

create index if not exists external_players_lt_elo_checked_idx
  on public.external_players (lt_elo_checked_at nulls first);

alter table public.external_matches
  add column if not exists result_seen_at timestamptz;

comment on column public.external_matches.result_seen_at is
  'When the sync first stored a result for this match; null for results synced before 2026-12-04.';

create index if not exists external_matches_result_seen_idx
  on public.external_matches (result_seen_at) where result_seen_at is not null;

-- ------------------------------------------------------------------
-- external_player_elo_history
-- ------------------------------------------------------------------
create table if not exists public.external_player_elo_history (
  id                  uuid primary key default gen_random_uuid(),
  external_player_id  uuid not null references public.external_players(id) on delete cascade,
  discipline          text not null check (discipline in ('singles', 'doubles')),
  elo_after           integer not null check (elo_after between 0 and 5000),
  delta               integer check (delta between -1000 and 1000),
  external_match_id   uuid references public.external_matches(id) on delete set null,
  observed_at         timestamptz not null default now(),
  source              text not null check (source in ('snapshot', 'match')),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (source = 'snapshot' or external_match_id is not null)
);

create index if not exists external_player_elo_history_player_idx
  on public.external_player_elo_history (external_player_id, discipline, observed_at);

create unique index if not exists external_player_elo_history_match_uq
  on public.external_player_elo_history (external_player_id, external_match_id)
  where external_match_id is not null;

create index if not exists external_player_elo_history_match_idx
  on public.external_player_elo_history (external_match_id)
  where external_match_id is not null;

alter table public.external_player_elo_history enable row level security;

drop trigger if exists trg_external_player_elo_history_updated on public.external_player_elo_history;
create trigger trg_external_player_elo_history_updated
  before update on public.external_player_elo_history
  for each row execute function set_updated_at();

drop policy if exists external_player_elo_history_public_read on public.external_player_elo_history;
create policy external_player_elo_history_public_read on public.external_player_elo_history
  for select to anon, authenticated using (true);

grant select on public.external_player_elo_history to anon, authenticated;

comment on table public.external_player_elo_history is
  'Observed Liga Tennisa Elo changes per player and discipline (numbers only).';

-- Per-match league Elo change keyed the way the match feed addresses LT
-- players (upstream player id), so cards can join it without the big views.
create or replace view public.external_match_lt_elo as
select h.external_match_id,
       p.external_id as player_lt_id,
       h.discipline,
       h.delta
  from public.external_player_elo_history h
  join public.external_players p on p.id = h.external_player_id
 where h.source = 'match' and h.external_match_id is not null and h.delta is not null;

grant select on public.external_match_lt_elo to anon, authenticated;
