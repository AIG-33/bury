-- ============================================================
-- External tournaments — announcements mirrored from partner leagues.
--
-- Product shape:
--   * A cron job (/api/cron/external-tournaments) pulls the public feed of
--     Liga Tennisa (https://www.ligatennisa.com/api/tournaments) and upserts
--     the tournaments into this table. /tournaments and /m/tournaments show
--     the ones with open registration and link straight to the league's
--     registration page.
--   * Only tournament-level fields needed for the card are stored. The
--     upstream feed also carries player ids, draws and matches — none of it
--     is persisted (no personal data, no raw payload).
--   * Tournaments that disappear from the feed or close registration are
--     marked `registration_status = 'closed'`, never deleted.
--
-- RLS: public read (anon + authenticated); writes only via service role
-- (no insert/update/delete policies → denied for every non-service role).
-- ============================================================

create table if not exists public.external_tournaments (
  id                 uuid primary key default gen_random_uuid(),
  source             text not null default 'liga_tennisa'
                       check (source in ('liga_tennisa')),
  external_id        text not null,
  name               text not null check (char_length(name) between 1 and 300),
  starts_on          date not null,
  ends_on            date,
  city               text,
  venue              text,
  category           text,
  discipline         text check (discipline in ('singles', 'doubles')),
  registration_status text not null default 'open'
                       check (registration_status in ('open', 'closed')),
  registration_url   text not null check (registration_url ~ '^https://'),
  participants_count integer check (participants_count >= 0),
  max_participants   integer check (max_participants > 0),
  fee_byn            numeric(10, 2) check (fee_byn >= 0),
  image_url          text check (image_url ~ '^https://'),
  synced_at          timestamptz not null default now(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (source, external_id)
);

alter table public.external_tournaments enable row level security;

drop trigger if exists trg_external_tournaments_updated on public.external_tournaments;
create trigger trg_external_tournaments_updated
  before update on public.external_tournaments
  for each row execute function set_updated_at();

create index if not exists external_tournaments_open_idx
  on public.external_tournaments (starts_on)
  where registration_status = 'open';

comment on table public.external_tournaments is
  'Tournament announcements mirrored from partner leagues (Liga Tennisa). '
  'Synced by /api/cron/external-tournaments; card fields only, no player data.';

comment on column public.external_tournaments.ends_on is
  'Liga Tennisa does not publish an end date; derived as starts_on + 9 days '
  '(the 10-day window their tournament page shows).';

drop policy if exists external_tournaments_public_read on public.external_tournaments;
create policy external_tournaments_public_read on public.external_tournaments
  for select to anon, authenticated using (true);

grant select on public.external_tournaments to anon, authenticated;
