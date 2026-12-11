import { getTranslations } from "next-intl/server";
import { ChevronRight } from "lucide-react";
import { Link } from "@/i18n/routing";
import {
  ATTENTION_HREFS,
  ATTENTION_SOURCES,
  attentionTotal,
  type AttentionCounts,
} from "@/lib/notifications/attention";

/**
 * «Требует внимания» card: one row per non-zero attention source, each
 * opening where its entries are. Rendered where a total badge points to
 * (web Profile tab → /me/profile), so the number is always explained.
 */
export async function AttentionSummary({ counts }: { counts: AttentionCounts }) {
  const total = attentionTotal(counts);
  if (total === 0) return null;
  const t = await getTranslations("attention");
  const rows = ATTENTION_SOURCES.filter((s) => counts[s] > 0);

  return (
    <section
      aria-label={t("title")}
      className="rounded-[18px] border border-clay-200 bg-white p-4 shadow-[0_1px_2px_rgba(20,60,30,0.04)] md:p-5"
    >
      <div className="flex items-center gap-2">
        <h2 className="font-display text-[15px] font-extrabold text-ink-900">{t("title")}</h2>
        <span className="grid h-[20px] min-w-[20px] place-items-center rounded-full bg-clay-500 px-1.5 font-mono text-[11px] font-bold tabular-nums text-white">
          {total}
        </span>
      </div>
      <p className="mt-0.5 text-[12.5px] text-ink-500">{t("hint")}</p>
      <ul className="mt-3 divide-y divide-[rgba(20,60,30,0.06)]">
        {rows.map((source) => (
          <li key={source}>
            <Link
              href={
                (source === "live_score_approvals"
                  ? `${ATTENTION_HREFS[source]}#attention`
                  : ATTENTION_HREFS[source]) as never
              }
              className="flex min-h-[44px] items-center gap-3 py-2 text-[14px] font-semibold text-ink-900 transition-colors hover:text-grass-700"
            >
              <span className="flex-1">{t(`sources.${source}`)}</span>
              <span className="grid h-[20px] min-w-[20px] place-items-center rounded-full bg-clay-500 px-1.5 font-mono text-[11px] font-bold tabular-nums text-white">
                {counts[source] > 99 ? "99+" : counts[source]}
              </span>
              <ChevronRight className="h-4 w-4 text-ink-400" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
