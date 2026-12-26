-- Mandarin Slam day-of fixes for the Mexicano (court_ladder) format.
--
-- 1) One match per (tournament, round, court) for stage-less bracket rows
--    (court_ladder, round-robin, legacy single elimination): a double tap on
--    «generate round» or two organizers at once can no longer insert the same
--    round twice — the second insert fails and the action reports it.
-- 2) add_tournament_guest accepts a running court_ladder (late entry); every
--    other running / finished format stays locked as before.

create unique index if not exists matches_bracket_round_slot_uniq
  on public.matches (tournament_id, round, bracket_slot)
  where tournament_id is not null and stage is null
    and round is not null and bracket_slot is not null;

create or replace function public.add_tournament_guest(
  p_tournament_id uuid,
  p_first_name text,
  p_last_name text,
  p_external_player_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_t      record;
  v_first  text := nullif(btrim(coalesce(p_first_name, '')), '');
  v_last   text := nullif(btrim(coalesce(p_last_name, '')), '');
  v_guest  uuid;
  v_pid    uuid;
  v_count  int;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not (public.can_manage_tournament(p_tournament_id) or public.is_admin()) then
    raise exception 'not_owner' using errcode = '42501';
  end if;

  select id, status, format, discipline, max_participants into v_t
    from tournaments where id = p_tournament_id for update;
  if not found then raise exception 'tournament_not_found'; end if;
  -- A running Mexicano (court_ladder) takes late entries: every round is drawn afresh.
  if v_t.status in ('finished', 'cancelled')
     or (v_t.status = 'in_progress' and v_t.format <> 'court_ladder') then
    raise exception 'tournament_locked';
  end if;
  if v_t.discipline = 'doubles' then raise exception 'guest_doubles_unsupported'; end if;
  if v_first is null and v_last is null then raise exception 'invalid'; end if;
  if char_length(coalesce(v_first, '')) > 60 or char_length(coalesce(v_last, '')) > 60 then
    raise exception 'invalid';
  end if;

  if p_external_player_id is not null then
    if not exists (select 1 from external_players where id = p_external_player_id) then
      raise exception 'lt_player_not_found';
    end if;
    if exists (
      select 1 from external_ratings er
        join external_players ep on ep.source = er.source and ep.external_id = er.external_id
       where ep.id = p_external_player_id
    ) then
      raise exception 'guest_lt_has_account';
    end if;
    select id into v_guest from profiles
     where is_guest and guest_external_player_id = p_external_player_id;
  end if;

  if v_guest is not null and exists (
    select 1 from tournament_participants
     where tournament_id = p_tournament_id and (player_id = v_guest or partner_id = v_guest)
  ) then
    raise exception 'already_registered';
  end if;

  if v_t.max_participants is not null then
    select count(*) into v_count from tournament_participants
     where tournament_id = p_tournament_id and status = 'approved' and not withdrawn;
    if v_count >= v_t.max_participants then raise exception 'tournament_full'; end if;
  end if;

  if v_guest is null then
    insert into profiles (
      id, first_name, last_name, is_guest, guest_external_player_id, guest_created_by,
      is_player, visible_in_find_player, visible_in_leaderboard,
      notification_email, notification_telegram, notification_whatsapp
    ) values (
      gen_random_uuid(), v_first, v_last, true, p_external_player_id, auth.uid(),
      true, false, false,
      false, false, false
    )
    returning id into v_guest;
  end if;

  insert into tournament_participants (tournament_id, player_id, status)
  values (p_tournament_id, v_guest, 'approved')
  returning id into v_pid;
  return v_pid;
end;
$$;

revoke all on function public.add_tournament_guest(uuid, text, text, uuid) from public, anon;
grant execute on function public.add_tournament_guest(uuid, text, text, uuid) to authenticated, service_role;
