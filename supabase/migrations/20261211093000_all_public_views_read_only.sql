-- ============================================================
-- Every view in `public` is read-only for anon / authenticated.
--
-- Supabase's default privileges grant anon and authenticated ALL on every
-- new relation in `public`, views included, and `create or replace view`
-- keeps those grants. A view that later becomes auto-updatable (single
-- table, no aggregates/joins) with security_invoker = false then lets the
-- caller write the underlying table as the view owner, bypassing RLS.
--
-- The default privileges are left alone: they cover tables too, and the
-- app's table writes rely on them (guarded by RLS). New views must revoke
-- explicitly instead — enforced by lib/db-lint/view-grants.ts.
-- ============================================================

do $$
declare
  v record;
begin
  for v in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('v', 'm')
  loop
    execute format(
      'revoke insert, update, delete, truncate, references, trigger on public.%I from anon, authenticated',
      v.relname
    );
  end loop;
end $$;
