-- ============================================================
-- coach_reviews: column-level guard for non-admin updates.
--
-- `coach_reviews_update` lets both the reviewer and the reviewed coach
-- update the row with `with check (true)`, so either side could rewrite
-- any column (stars, status, target_coach_id, ...). RLS cannot compare
-- OLD and NEW, hence the trigger:
--
--   * reviewer        → stars, text, categories
--   * reviewed coach  → coach_reply
--   * everything else (reviewer_id, target_coach_id, status, source_*,
--     flagged_reason, created_at, id) → platform admin only
--
-- Service-role / direct DB writes (all current app flows go through the
-- service client) and admins are unrestricted. updated_at is maintained by
-- trg_coach_reviews_updated.
-- ============================================================

create or replace function public.coach_reviews_update_guard()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  jwt_role text :=
    nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role';
  uid uuid := auth.uid();
begin
  if jwt_role is null or jwt_role = 'service_role' then
    return new;
  end if;

  if public.is_admin() then
    return new;
  end if;

  if new.id              is distinct from old.id
     or new.reviewer_id     is distinct from old.reviewer_id
     or new.target_coach_id is distinct from old.target_coach_id
     or new.source_type     is distinct from old.source_type
     or new.source_id       is distinct from old.source_id
     or new.status          is distinct from old.status
     or new.flagged_reason  is distinct from old.flagged_reason
     or new.created_at      is distinct from old.created_at
  then
    raise exception 'coach_reviews: only an admin can change this column'
      using errcode = '42501';
  end if;

  if (new.stars      is distinct from old.stars
      or new.text       is distinct from old.text
      or new.categories is distinct from old.categories)
     and uid is distinct from old.reviewer_id
  then
    raise exception 'coach_reviews: only the reviewer can edit the review'
      using errcode = '42501';
  end if;

  if new.coach_reply is distinct from old.coach_reply
     and uid is distinct from old.target_coach_id
  then
    raise exception 'coach_reviews: only the reviewed coach can reply'
      using errcode = '42501';
  end if;

  return new;
end $$;

drop trigger if exists trg_coach_reviews_update_guard on public.coach_reviews;
create trigger trg_coach_reviews_update_guard
  before update on public.coach_reviews
  for each row execute function public.coach_reviews_update_guard();
