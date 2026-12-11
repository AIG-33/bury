/**
 * Static lint: every view created in `public` by a migration must revoke
 * write privileges from anon and authenticated in the same file.
 *
 * Supabase's default privileges grant anon/authenticated ALL on new views;
 * an auto-updatable view with security_invoker = false then writes the base
 * table as the view owner, bypassing RLS. The live counterpart of this check
 * is supabase/checks/view-grants.sql.
 */

/** Migrations up to this version are covered by 20261211093000_all_public_views_read_only.sql. */
export const VIEW_GRANTS_BASELINE = "20261211093000";

const WRITE_PRIVILEGES = ["insert", "update", "delete", "truncate"] as const;
const ROLES = ["anon", "authenticated"] as const;

export type ViewGrantViolation = {
  file: string;
  view: string;
  missing: string[];
};

function stripSql(sql: string): string {
  return sql
    .replace(/\$([a-z_]*)\$[\s\S]*?\$\1\$/gi, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ")
    .replace(/'(?:[^']|'')*'/g, "''")
    .toLowerCase();
}

function normalizeName(raw: string): string | null {
  const parts = raw.replace(/"/g, "").split(".");
  if (parts.length === 1) return parts[0] ?? null;
  return parts[0] === "public" ? (parts[1] ?? null) : null;
}

const IDENT = String.raw`(?:"[^"]+"|[a-z_][a-z0-9_$]*)(?:\.(?:"[^"]+"|[a-z_][a-z0-9_$]*))?`;

export function lintViewGrants(file: string, sql: string): ViewGrantViolation[] {
  const statements = stripSql(sql)
    .split(";")
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  const createRe = new RegExp(
    String.raw`^create (?:or replace )?(?:materialized )?view (?:if not exists )?(${IDENT})`,
  );
  const revokeRe = new RegExp(String.raw`^revoke (.+?) on (?:table )?(.+?) from (.+)$`);

  const pending = new Map<string, Set<string>>();
  for (const stmt of statements) {
    const created = createRe.exec(stmt);
    if (created?.[1]) {
      const view = normalizeName(created[1]);
      if (view) {
        pending.set(
          view,
          new Set(ROLES.flatMap((r) => WRITE_PRIVILEGES.map((p) => `${p} from ${r}`))),
        );
      }
      continue;
    }

    const revoked = revokeRe.exec(stmt);
    if (!revoked?.[1] || !revoked[2] || !revoked[3]) continue;
    const privs = revoked[1].split(",").map((p) => p.trim());
    const all = privs.some((p) => p === "all" || p === "all privileges");
    const targets = revoked[2].split(",").map((t) => normalizeName(t.trim()));
    const roles = revoked[3]
      .replace(/ (cascade|restrict)$/, "")
      .split(",")
      .map((r) => r.trim());

    for (const view of targets) {
      const missing = view ? pending.get(view) : undefined;
      if (!missing) continue;
      for (const role of roles) {
        for (const p of WRITE_PRIVILEGES) {
          if (all || privs.includes(p)) missing.delete(`${p} from ${role}`);
        }
      }
    }
  }

  return [...pending.entries()]
    .filter(([, missing]) => missing.size > 0)
    .map(([view, missing]) => ({ file, view, missing: [...missing].sort() }));
}

export function lintMigrations(files: Array<{ name: string; sql: string }>): ViewGrantViolation[] {
  return files
    .filter((f) => f.name.slice(0, 14) > VIEW_GRANTS_BASELINE)
    .flatMap((f) => lintViewGrants(f.name, f.sql));
}
