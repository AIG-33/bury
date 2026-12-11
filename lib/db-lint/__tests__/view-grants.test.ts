import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { VIEW_GRANTS_BASELINE, lintMigrations, lintViewGrants } from "../view-grants";

const CREATE = `create or replace view public.v_feed with (security_invoker = false) as
select id, name from public.t;
grant select on public.v_feed to anon, authenticated;`;

describe("lintViewGrants", () => {
  it("flags a view without a revoke", () => {
    const [v] = lintViewGrants("m.sql", CREATE);
    expect(v?.view).toBe("v_feed");
    expect(v?.missing).toHaveLength(8);
  });

  it("accepts an explicit revoke of write privileges", () => {
    const sql = `${CREATE}
revoke insert, update, delete, truncate, references, trigger
  on public.v_feed, public.other from anon, authenticated;`;
    expect(lintViewGrants("m.sql", sql)).toEqual([]);
  });

  it("accepts revoke all followed by grant select", () => {
    const sql = `${CREATE}
revoke all on table "public"."v_feed" from anon, authenticated;
grant select on public.v_feed to anon, authenticated;`;
    expect(lintViewGrants("m.sql", sql)).toEqual([]);
  });

  it("reports what is still missing for a partial revoke", () => {
    const sql = `${CREATE}
revoke update, delete on public.v_feed from anon;`;
    const [v] = lintViewGrants("m.sql", sql);
    expect(v?.missing).toEqual([
      "delete from authenticated",
      "insert from anon",
      "insert from authenticated",
      "truncate from anon",
      "truncate from authenticated",
      "update from authenticated",
    ]);
  });

  it("requires the revoke after the create, not before", () => {
    const sql = `revoke all on public.v_feed from anon, authenticated;
${CREATE}`;
    expect(lintViewGrants("m.sql", sql)).toHaveLength(1);
  });

  it("treats unqualified names as public and ignores other schemas", () => {
    expect(lintViewGrants("m.sql", "create view v_plain as select 1;")).toHaveLength(1);
    expect(lintViewGrants("m.sql", "create view private.v_x as select 1;")).toEqual([]);
  });

  it("covers materialized views and ignores views inside comments and function bodies", () => {
    expect(
      lintViewGrants("m.sql", "create materialized view public.mv as select 1;")[0]?.view,
    ).toBe("mv");
    const sql = `-- create view public.commented as select 1;
create function f() returns void language plpgsql as $$
begin execute 'create view public.dynamic as select 1'; end $$;`;
    expect(lintViewGrants("m.sql", sql)).toEqual([]);
  });
});

describe("lintMigrations", () => {
  it("skips migrations up to the baseline", () => {
    const files = [
      { name: `${VIEW_GRANTS_BASELINE}_old.sql`, sql: CREATE },
      { name: "29990101000000_new.sql", sql: CREATE },
    ];
    expect(lintMigrations(files).map((v) => v.file)).toEqual(["29990101000000_new.sql"]);
  });

  it("finds no violations in supabase/migrations", () => {
    const dir = path.resolve(__dirname, "../../../supabase/migrations");
    const files = readdirSync(dir)
      .filter((n) => n.endsWith(".sql"))
      .map((name) => ({ name, sql: readFileSync(path.join(dir, name), "utf8") }));
    expect(lintMigrations(files)).toEqual([]);
  });
});
