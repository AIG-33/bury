// Calendar-date formatting for tournament pages. Tournament dates are
// calendar days, not instants: `starts_on` / `ends_on` are `YYYY-MM-DD`, and
// `registration_deadline` is a timestamptz written as `<picked day>T23:59:59Z`
// (older rows: midnight UTC). Only the date part is meaningful — converting
// the instant to Europe/Minsk would push `23:59:59Z` into the next day.

const TZ = "Europe/Minsk";
const DATE_PART = /^(\d{4})-(\d{2})-(\d{2})/u;

/** Noon UTC of the value's calendar day — the same day in Europe/Minsk. */
function calendarDay(value: string): Date | null {
  const m = DATE_PART.exec(value.trim());
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatter(locale: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: TZ,
  });
}

// ru appends « г.» to the year — noise in compact chips and info rows.
const stripYearSuffix = (s: string) => s.replace(/\s*г\.$/u, "");

/** «22 дек. 2026» / "Dec 22, 2026". Unparseable input is returned as is. */
export function formatCalendarDate(value: string, locale: string): string {
  const day = calendarDay(value);
  return day ? stripYearSuffix(formatter(locale).format(day)) : value;
}

/** «26–28 дек. 2026» / "Dec 26 – 28, 2026"; a single day when `end` is empty or equal. */
export function formatDateRange(start: string, end: string | null, locale: string): string {
  const from = calendarDay(start);
  const to = end ? calendarDay(end) : null;
  if (!from) return start;
  if (!to || to.getTime() <= from.getTime()) return formatCalendarDate(start, locale);
  return stripYearSuffix(formatter(locale).formatRange(from, to));
}

/** «26–28 дек.» / "Dec 26 – 28" — compact range without the year (list previews). */
export function formatShortDateRange(start: string, end: string | null, locale: string): string {
  const from = calendarDay(start);
  const to = end ? calendarDay(end) : null;
  if (!from) return start;
  const fmt = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: TZ });
  if (!to || to.getTime() <= from.getTime()) return fmt.format(from);
  // formatRange brings the years back when the range crosses New Year.
  return from.getUTCFullYear() === to.getUTCFullYear()
    ? fmt.formatRange(from, to)
    : `${fmt.format(from)} – ${fmt.format(to)}`;
}
