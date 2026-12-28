-- ============================================================
-- «Создать турнир на основе этого»: remember which tournament a new
-- one was cloned from (attribution / analytics only — nothing reads
-- it for access decisions). SET NULL keeps the copy alive when the
-- source is deleted. Covered by the existing tournaments RLS
-- (owner/co-admin writes, tournaments_read reads).
-- ============================================================

alter table public.tournaments
  add column if not exists based_on_tournament_id uuid
    references public.tournaments(id) on delete set null;

create index if not exists tournaments_based_on_tournament_id_idx
  on public.tournaments (based_on_tournament_id)
  where based_on_tournament_id is not null;

comment on column public.tournaments.based_on_tournament_id is
  'Tournament this one was created from via «Создать турнир на основе этого» '
  '(settings copied, branding/participants not). Null for plain creates.';
