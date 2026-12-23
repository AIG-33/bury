import { ArrowUpRight, Globe } from "lucide-react";
import { cn } from "@/lib/utils";
import { websiteDisplayLabel } from "@/lib/validators/tournament-branding";

// Organizer-supplied URL on a public page: any organizer can set it, so it is
// marked `nofollow ugc` (no SEO endorsement) and opened with `noopener`.
export function TournamentWebsiteLink({
  url,
  label,
  className,
}: {
  url: string;
  label: string;
  className?: string;
}) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener nofollow ugc"
      title={url}
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-xs font-bold text-white ring-1 ring-white/30 backdrop-blur-[6px] transition hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
        className,
      )}
    >
      <Globe aria-hidden className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} />
      <span className="shrink-0">{label}</span>
      <span className="min-w-0 truncate font-semibold text-white/70">
        {websiteDisplayLabel(url)}
      </span>
      <ArrowUpRight aria-hidden className="h-3.5 w-3.5 shrink-0" strokeWidth={2.4} />
    </a>
  );
}
