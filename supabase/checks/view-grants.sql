-- Live check: fails if any view in `public` is auto-updatable/insertable/
-- deletable while anon or authenticated holds a write privilege on it.
--
--   psql "$SUPABASE_DB_URL" -X -v ON_ERROR_STOP=1 -f supabase/checks/view-grants.sql
do $$
declare
  bad text;
begin
  select string_agg(c.relname, ', ' order by c.relname)
    into bad
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind in ('v', 'm')
    and pg_relation_is_updatable(c.oid::regclass, false) > 0
    and (has_table_privilege('anon', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')
      or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE'));

  if bad is not null then
    raise exception 'writable views exposed to anon/authenticated: %', bad;
  end if;
end $$;
