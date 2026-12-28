-- ============================================================
-- Tournament visibility «Только члены клуба» (privacy = 'club_members').
--
--   public        everyone
--   club_members  approved members and managers of tournaments.club_id
--   club          participants and organizers only (unchanged; the name is
--                 historical and predates clubs)
--
-- Participants, the owner, co-organizers and platform admins see all three.
-- Existing rows are not touched. The public views (public_matches_feed,
-- public_match_feed*, player_match_stats) filter on privacy = 'public', so
-- the new value stays out of them without a change.
-- ============================================================

alter table public.tournaments drop constraint if exists tournaments_privacy_check;
alter table public.tournaments
  add constraint tournaments_privacy_check
  check (privacy in ('club', 'club_members', 'public'));

alter table public.tournaments
  add constraint tournaments_club_members_needs_club
  check (privacy <> 'club_members' or club_id is not null);

-- Deleting a club sets club_id to null. Without a club there is nobody to
-- show the tournament to, so it falls back to the strictest setting instead
-- of blocking the deletion on the constraint above.
create or replace function public.tournament_visibility_without_club()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if new.club_id is null and old.club_id is not null and new.privacy = 'club_members' then
    new.privacy := 'club';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_tournaments_visibility_without_club on public.tournaments;
create trigger trg_tournaments_visibility_without_club
  before update on public.tournaments
  for each row execute function public.tournament_visibility_without_club();

-- Pending and rejected club applications give nothing: is_club_member and
-- is_club_admin both require an approved row (or club ownership).
create or replace function public.is_tournament_visible(_tournament_id uuid)
returns boolean
language sql
stable security definer
set search_path to 'public'
as $$
  select exists (
    select 1
      from tournaments t
     where t.id = _tournament_id
       and (
            t.privacy = 'public'
         or t.owner_id = auth.uid()
         or exists (
              select 1 from tournament_participants tp
               where tp.tournament_id = t.id
                 and tp.player_id = auth.uid()
            )
         or exists (
              select 1 from tournament_admins ta
               where ta.tournament_id = t.id
                 and ta.player_id = auth.uid()
            )
         or (
              t.privacy = 'club_members'
              and (public.is_club_member(t.club_id) or public.is_club_admin(t.club_id))
            )
       )
  );
$$;

drop policy if exists tournaments_read on public.tournaments;
create policy tournaments_read on public.tournaments
  for select using (
    privacy = 'public'
    or owner_id = auth.uid()
    or is_tournament_participant(id)
    or is_tournament_co_admin(id)
    or is_admin()
    or (privacy = 'club_members' and (is_club_member(club_id) or is_club_admin(club_id)))
  );

-- Being a participant (even a pending one) opens the tournament. A player
-- could therefore insert an application by id through the API and read a
-- tournament that is closed to them. Applications now require that the
-- player can already see it; the app has always checked this.
drop policy if exists tp_player_register on public.tournament_participants;
create policy tp_player_register on public.tournament_participants
  for insert with check (
    player_id = auth.uid()
    and status = 'pending'
    and withdrawn = false
    and is_tournament_visible(tournament_id)
  );
