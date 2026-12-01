-- ============================================================
-- External tournament results — Liga Tennisa draws and scores.
--
-- Product shape:
--   * `external_tournaments` now mirrors the whole season of Liga Tennisa
--     (registration → in progress → finished), not just open registration.
--     /tournaments shows them in the matching status groups and
--     /tournaments/lt/[externalId] renders the results page.
--   * `external_players` keeps the bare minimum to render a name and link
--     to the public profile on ligatennisa.com: upstream id + display name.
--     No email, phone, birth date, avatar, rating or any other upstream field.
--     These rows are NOT PlayTennis accounts and never touch our Elo.
--   * `external_matches` stores one row per upstream match: round, time,
--     both sides (1–2 players each), score and winner side.
--
-- RLS: public read (anon + authenticated); writes only via service role
-- (no insert/update/delete policies → denied for every non-service role).
-- ============================================================

alter table public.external_tournaments
  add column if not exists status text not null default 'registration'
    check (status in ('registration', 'in_progress', 'finished')),
  add column if not exists winner_name text,
  add column if not exists finalist_name text,
  add column if not exists matches_count integer check (matches_count >= 0),
  add column if not exists results_synced_at timestamptz;

update public.external_tournaments
   set status = 'in_progress'
 where registration_status = 'closed' and status = 'registration';

create index if not exists external_tournaments_status_idx
  on public.external_tournaments (source, status, starts_on desc);

comment on column public.external_tournaments.status is
  'Upstream lifecycle: registration (LT status 1), in_progress (2), finished (3).';
comment on column public.external_tournaments.winner_name is
  'Display name(s) of the final winner, " / "-joined for doubles. Null when the event has no final.';

-- ------------------------------------------------------------------
-- external_players
-- ------------------------------------------------------------------
create table if not exists public.external_players (
  id            uuid primary key default gen_random_uuid(),
  source        text not null default 'liga_tennisa'
                  check (source in ('liga_tennisa')),
  external_id   text not null,
  display_name  text not null check (char_length(display_name) between 1 and 200),
  profile_url   text not null check (profile_url ~ '^https://'),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (source, external_id)
);

alter table public.external_players enable row level security;

drop trigger if exists trg_external_players_updated on public.external_players;
create trigger trg_external_players_updated
  before update on public.external_players
  for each row execute function set_updated_at();

comment on table public.external_players is
  'Partner-league players referenced by external_matches: upstream id + public display name only.';

drop policy if exists external_players_public_read on public.external_players;
create policy external_players_public_read on public.external_players
  for select to anon, authenticated using (true);

grant select on public.external_players to anon, authenticated;

-- ------------------------------------------------------------------
-- external_matches
-- ------------------------------------------------------------------
create table if not exists public.external_matches (
  id                      uuid primary key default gen_random_uuid(),
  source                  text not null default 'liga_tennisa'
                            check (source in ('liga_tennisa')),
  external_id             text not null,
  external_tournament_id  uuid not null
                            references public.external_tournaments(id) on delete cascade,
  round                   text not null
                            check (round ~ '^(qualification|round_of_[0-9]+|quarterfinal|semifinal|final|third_place|group)$'),
  stage_index             smallint,
  position                smallint,
  played_at               timestamptz,
  side1_player1_id        uuid references public.external_players(id) on delete set null,
  side1_player2_id        uuid references public.external_players(id) on delete set null,
  side2_player1_id        uuid references public.external_players(id) on delete set null,
  side2_player2_id        uuid references public.external_players(id) on delete set null,
  score_text              text,
  score                   jsonb,
  winner_side             smallint check (winner_side in (1, 2)),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  unique (source, external_id)
);

alter table public.external_matches enable row level security;

drop trigger if exists trg_external_matches_updated on public.external_matches;
create trigger trg_external_matches_updated
  before update on public.external_matches
  for each row execute function set_updated_at();

create index if not exists external_matches_tournament_idx
  on public.external_matches (external_tournament_id, stage_index, position);
create index if not exists external_matches_side1_idx on public.external_matches (side1_player1_id);
create index if not exists external_matches_side2_idx on public.external_matches (side2_player1_id);

comment on table public.external_matches is
  'Partner-league match results (Liga Tennisa). Display only — never feeds Elo or rating_history.';
comment on column public.external_matches.score is
  'Parsed score, validated by ExternalMatchScore (lib/validators/external-tournaments.ts): '
  '{ sets: [{p1, p2}], walkover, retired }. score_text keeps the upstream string.';

drop policy if exists external_matches_public_read on public.external_matches;
create policy external_matches_public_read on public.external_matches
  for select to anon, authenticated using (true);

grant select on public.external_matches to anon, authenticated;
