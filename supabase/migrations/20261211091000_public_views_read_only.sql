-- ============================================================
-- Public directory views are read-only.
--
-- public_profile_basic, public_coach_directory and public_player_directory
-- select from a single table, so Postgres makes them auto-updatable; with
-- security_invoker = false the write runs as the view owner (bypasses RLS on
-- profiles) and the default Supabase grants let anon/authenticated insert,
-- update and delete through them. Nothing writes via these views — keep
-- SELECT only.
-- ============================================================

revoke insert, update, delete, truncate, references, trigger
  on public.public_profile_basic, public.public_coach_directory, public.public_player_directory
  from anon, authenticated;

grant select
  on public.public_profile_basic, public.public_coach_directory, public.public_player_directory
  to anon, authenticated;
