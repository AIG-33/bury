import { Link } from "@/i18n/routing";
import { cn } from "@/lib/utils";

/** «По клубам / По дате» segmented switch for the tournament lists (plain links). */
export function ListViewToggle({
  items,
  label,
}: {
  items: Array<{ href: string; label: string; active: boolean }>;
  label: string;
}) {
  return (
    <nav
      aria-label={label}
      className="inline-flex rounded-full border border-[rgba(20,60,30,0.12)] bg-white p-1"
    >
      {items.map((it) => (
        <Link
          key={it.href}
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          href={it.href as any}
          aria-current={it.active ? "page" : undefined}
          className={cn(
            "inline-flex h-8 items-center rounded-full px-3.5 text-[12.5px] font-bold transition-colors",
            it.active ? "bg-grass-700 text-white" : "text-ink-600 hover:text-grass-800",
          )}
        >
          {it.label}
        </Link>
      ))}
    </nav>
  );
}
