"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Loader2, Search, Trophy, X } from "lucide-react";
import { TennisBall } from "@/components/icons/tennis-ball";
import { FallbackImg } from "@/components/ui/fallback-img";
import { cn } from "@/lib/utils";
import { avatarSrc } from "@/lib/external-tournaments/lt-avatar";
import { playerInitials } from "@/lib/matches/feed";
import { PLAYER_QUERY_MIN, type PlayerSuggestion } from "@/lib/matches/player-search";
import { highlightTokens, searchTokens, type HighlightPart } from "@/lib/matches/text-search";
import {
  MatchSuggestResponse,
  formatTournamentDates,
  type TournamentSuggestion,
} from "@/lib/matches/tournament-search";

const DEBOUNCE_MS = 200;
/** Fewer people when tournaments also match, so both groups fit without scrolling. */
const MIXED_PLAYER_LIMIT = 5;

type Status = "idle" | "loading" | "done" | "error";
type Suggestions = { players: PlayerSuggestion[]; tournaments: TournamentSuggestion[] };
type Option =
  | { kind: "player"; item: PlayerSuggestion }
  | { kind: "tournament"; item: TournamentSuggestion };

const EMPTY: Suggestions = { players: [], tournaments: [] };

function Avatar({ p, size }: { p: PlayerSuggestion; size: number }) {
  const initials = (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center rounded-full font-display font-bold ring-2 ring-white",
        p.isOurs ? "bg-grass-100 text-grass-800" : "bg-[#E8ECF6] text-[#3A4A7A]",
      )}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}
    >
      {playerInitials(p.name)}
    </span>
  );
  if (!p.avatarUrl) return initials;
  return (
    <FallbackImg
      src={avatarSrc(p.avatarUrl, size)}
      fallback={initials}
      width={size}
      height={size}
      loading="lazy"
      fetchPriority="low"
      className="shrink-0 rounded-full bg-ink-100 object-cover ring-2 ring-white"
      style={{ width: size, height: size }}
    />
  );
}

function TournamentIcon({
  source,
  size,
}: {
  source: TournamentSuggestion["source"];
  size: number;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center rounded-[10px] ring-2 ring-white",
        source === "playtennis" ? "bg-ball-100 text-grass-800" : "bg-[#1C2541] text-[#7FA7FF]",
      )}
      style={{ width: size, height: size }}
    >
      <Trophy style={{ width: size * 0.5, height: size * 0.5 }} />
    </span>
  );
}

function PtBadge() {
  const t = useTranslations("matchFeed");
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full bg-grass-50 px-1.5 py-[2px] text-[10px] font-bold leading-none text-grass-800 ring-1 ring-grass-200">
      <TennisBall className="h-2.5 w-2.5 text-ball-500" />
      {t("badge.playtennis")}
    </span>
  );
}

function LtBadge() {
  const t = useTranslations("matchFeed");
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full bg-[#1C2541] px-1.5 py-[2px] text-[10px] font-bold leading-none text-white">
      <span aria-hidden className="h-1 w-1 rounded-full bg-[#7FA7FF]" />
      {t("badge.liga_tennisa")}
    </span>
  );
}

function PlayerMarks({ p }: { p: PlayerSuggestion }) {
  return (
    <span className="inline-flex items-center gap-1">
      {p.isOurs ? <PtBadge /> : null}
      {p.ltMatches > 0 ? <LtBadge /> : null}
    </span>
  );
}

function Highlighted({ parts }: { parts: HighlightPart[] }) {
  return (
    <>
      {parts.map((part, k) =>
        part.match ? (
          <mark key={k} className="rounded-[3px] bg-ball-200/80 font-extrabold text-ink-900">
            {part.text}
          </mark>
        ) : (
          <span key={k}>{part.text}</span>
        ),
      )}
    </>
  );
}

function Chip({
  label,
  icon,
  name,
  meta,
  clearLabel,
  onClear,
}: {
  label: string;
  icon: React.ReactNode;
  name: string;
  meta: React.ReactNode;
  clearLabel: string;
  onClear: () => void;
}) {
  return (
    <div className="flex h-10 min-w-0 max-w-full items-center gap-2 rounded-full border border-grass-300 bg-[#F1F8EC] pl-1 pr-1">
      <span className="sr-only">{label}:</span>
      {icon}
      <span className="min-w-0 truncate font-display text-[13.5px] font-bold text-ink-900">
        {name}
      </span>
      {meta}
      <button
        type="button"
        onClick={onClear}
        aria-label={clearLabel}
        title={clearLabel}
        className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-500 transition hover:bg-white hover:text-clay-600"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

/**
 * «Игрок или турнир» search (WAI-ARIA combobox + grouped listbox). Typing 2+
 * characters fetches players and tournaments from both sources; picking one
 * adds a chip and filters the feed (`player=` / `tournament=`, both can be
 * set). Enter without a pick runs the free-text search (`q=`).
 */
export function MatchSearchCombobox({
  initialQuery,
  selectedPlayer,
  selectedTournament,
  onQuerySubmit,
  onSelectPlayer,
  onSelectTournament,
  onClearPlayer,
  onClearTournament,
  variant = "web",
  autoFocus = false,
  submitLabel,
  pending = false,
}: {
  initialQuery: string;
  selectedPlayer: PlayerSuggestion | null;
  selectedTournament: TournamentSuggestion | null;
  onQuerySubmit: (q: string) => void;
  onSelectPlayer: (p: PlayerSuggestion) => void;
  onSelectTournament: (t: TournamentSuggestion) => void;
  onClearPlayer: () => void;
  onClearTournament: () => void;
  variant?: "web" | "mobile";
  autoFocus?: boolean;
  /** Renders a submit button next to the field (web). */
  submitLabel?: string;
  pending?: boolean;
}) {
  const t = useTranslations("matchFeed");
  const locale = useLocale();
  const id = useId();
  const listId = `${id}-list`;
  const [value, setValue] = useState(initialQuery);
  const [found, setFound] = useState<Suggestions>(EMPTY);
  const [status, setStatus] = useState<Status>("idle");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abort = useRef<AbortController | null>(null);
  const cache = useRef(new Map<string, Suggestions>());
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      abort.current?.abort();
    },
    [],
  );

  const options: Option[] = [
    ...found.players.map((item): Option => ({ kind: "player", item })),
    ...found.tournaments.map((item): Option => ({ kind: "tournament", item })),
  ];

  const fetchSuggestions = (q: string) => {
    const key = q.toLowerCase();
    const cached = cache.current.get(key);
    if (cached) {
      setFound(cached);
      setStatus("done");
      return;
    }
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    fetch(`/api/matches/suggest?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((json: unknown) => {
        const parsed = MatchSuggestResponse.safeParse(json);
        if (!parsed.success) throw new Error("bad_response");
        const { players, tournaments } = parsed.data;
        const next = {
          players: players.slice(0, tournaments.length > 0 ? MIXED_PLAYER_LIMIT : players.length),
          tournaments,
        };
        cache.current.set(key, next);
        setFound(next);
        setActive(-1);
        setStatus("done");
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setFound(EMPTY);
        setStatus("error");
      });
  };

  const onChange = (next: string) => {
    setValue(next);
    setActive(-1);
    if (timer.current) clearTimeout(timer.current);
    const q = next.replace(/\s+/gu, " ").trim();
    if (q.length < PLAYER_QUERY_MIN) {
      abort.current?.abort();
      setFound(EMPTY);
      setStatus("idle");
      setOpen(false);
      return;
    }
    setOpen(true);
    setStatus("loading");
    timer.current = setTimeout(() => fetchSuggestions(q), DEBOUNCE_MS);
  };

  const pick = (o: Option) => {
    setOpen(false);
    setActive(-1);
    setValue("");
    if (o.kind === "player") onSelectPlayer(o.item);
    else onSelectTournament(o.item);
  };

  const submit = () => {
    if (open && active >= 0 && options[active]) {
      pick(options[active]);
      return;
    }
    setOpen(false);
    onQuerySubmit(value.replace(/\s+/gu, " ").trim());
  };

  const refocus = () => requestAnimationFrame(() => inputRef.current?.focus());

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const n = options.length;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open && n > 0) setOpen(true);
      setActive((i) => (n === 0 ? -1 : (i + 1) % n));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (n === 0 ? -1 : i <= 0 ? n - 1 : i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        setOpen(false);
        setActive(-1);
      } else if (value) {
        e.preventDefault();
        setValue("");
      }
    } else if (e.key === "Backspace" && value === "") {
      if (selectedTournament) onClearTournament();
      else if (selectedPlayer) onClearPlayer();
    }
  };

  const mobile = variant === "mobile";
  const showList = open && value.trim().length >= PLAYER_QUERY_MIN;
  const q = value.trim();
  const tokens = searchTokens(q);
  const hasChips = selectedPlayer != null || selectedTournament != null;

  const renderOption = (o: Option, i: number) => (
    <li
      key={`${o.kind}-${o.item.key}`}
      id={`${id}-opt-${i}`}
      role="option"
      aria-selected={i === active}
      onMouseDown={(e) => e.preventDefault()}
      onMouseEnter={() => setActive(i)}
      onClick={() => pick(o)}
      className={cn(
        "flex cursor-pointer items-center gap-2.5 px-3 py-2 transition-colors",
        i === active ? "bg-grass-50" : "hover:bg-ink-50/70",
      )}
    >
      {o.kind === "player" ? (
        <Avatar p={o.item} size={34} />
      ) : (
        <TournamentIcon source={o.item.source} size={34} />
      )}
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block text-[14px] font-semibold text-ink-900",
            o.kind === "player" ? "truncate" : "line-clamp-2 break-words leading-snug",
          )}
        >
          <Highlighted parts={highlightTokens(o.item.name, tokens)} />
        </span>
        <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
          {o.kind === "player" ? (
            <PlayerMarks p={o.item} />
          ) : (
            <>
              {o.item.source === "playtennis" ? <PtBadge /> : <LtBadge />}
              <span className="whitespace-nowrap text-[11.5px] font-medium tabular-nums text-ink-500">
                {formatTournamentDates(o.item.startsOn, o.item.endsOn, locale)}
              </span>
            </>
          )}
        </span>
      </span>
      <span className="shrink-0 font-mono text-[11.5px] font-bold tabular-nums text-ink-500">
        {t("player_search.matches", { count: o.item.matches })}
      </span>
    </li>
  );

  const groupHeading = (key: "group_players" | "group_tournaments") => (
    <li
      role="presentation"
      id={`${id}-${key}`}
      className="px-3 pb-1 pt-2 text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-ink-400"
    >
      {t(`player_search.${key}`)}
    </li>
  );

  return (
    <div className="flex flex-col gap-2">
      {hasChips ? (
        <div className="flex min-w-0 flex-wrap gap-2">
          {selectedPlayer ? (
            <Chip
              label={t("player_search.selected")}
              icon={<Avatar p={selectedPlayer} size={30} />}
              name={selectedPlayer.name}
              meta={
                <>
                  <span className="hidden shrink-0 min-[400px]:inline-flex">
                    <PlayerMarks p={selectedPlayer} />
                  </span>
                  <span className="shrink-0 font-mono text-[11px] font-bold tabular-nums text-ink-500">
                    {t("player_search.matches", { count: selectedPlayer.matches })}
                  </span>
                </>
              }
              clearLabel={t("player_search.clear_player")}
              onClear={() => {
                onClearPlayer();
                refocus();
              }}
            />
          ) : null}
          {selectedTournament ? (
            <Chip
              label={t("player_search.selected_tournament")}
              icon={<TournamentIcon source={selectedTournament.source} size={30} />}
              name={selectedTournament.name}
              meta={
                <span className="hidden shrink-0 font-mono text-[11px] font-bold tabular-nums text-ink-500 min-[400px]:inline">
                  {formatTournamentDates(
                    selectedTournament.startsOn,
                    selectedTournament.endsOn,
                    locale,
                  )}
                </span>
              }
              clearLabel={t("player_search.clear_tournament")}
              onClear={() => {
                onClearTournament();
                refocus();
              }}
            />
          ) : null}
        </div>
      ) : null}

      <form
        role="search"
        className="relative z-40 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="relative min-w-0 flex-1">
          <label htmlFor={`${id}-input`} className="sr-only">
            {t("filter.search_label")}
          </label>
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400"
            aria-hidden
          />
          <input
            ref={inputRef}
            id={`${id}-input`}
            type="text"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="words"
            spellCheck={false}
            autoFocus={autoFocus}
            role="combobox"
            aria-expanded={showList}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={showList && active >= 0 ? `${id}-opt-${active}` : undefined}
            value={value}
            maxLength={80}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            onFocus={() => {
              if (q.length >= PLAYER_QUERY_MIN && (options.length > 0 || status !== "idle"))
                setOpen(true);
            }}
            onBlur={() => setTimeout(() => setOpen(false), 120)}
            placeholder={t("filter.search_placeholder")}
            className="h-11 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] pl-10 pr-10 text-[16px] text-ink-900 outline-none transition placeholder:text-ink-400 focus:border-grass-500 focus:ring-2 focus:ring-grass-100 sm:text-sm"
          />
          {value ? (
            <button
              type="button"
              aria-label={t("filter.search_clear")}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onChange("");
                if (initialQuery) onQuerySubmit("");
                inputRef.current?.focus();
              }}
              className="absolute right-2 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full text-ink-400 hover:bg-ink-50 hover:text-ink-700"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>
        {submitLabel ? (
          <button
            type="submit"
            className="hidden h-11 shrink-0 items-center gap-1.5 rounded-[13px] bg-pt-primary px-4 font-display text-[13.5px] font-bold text-white shadow-glow transition hover:-translate-y-0.5 sm:inline-flex"
          >
            {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            {submitLabel}
          </button>
        ) : null}
        <div
          className={cn(
            "absolute inset-x-0 top-full z-[60] mt-1.5 overflow-hidden rounded-[16px] border border-[rgba(20,60,30,0.1)] bg-white shadow-[0_18px_44px_-16px_rgba(15,27,20,0.35)]",
            showList ? "block" : "hidden",
          )}
        >
          <ul
            id={listId}
            role="listbox"
            aria-label={t("player_search.listbox")}
            className={cn(
              "overflow-y-auto overscroll-contain pb-1",
              mobile ? "max-h-[60dvh]" : "max-h-[460px]",
            )}
          >
            {found.players.length > 0 ? (
              <li role="presentation">
                <ul role="group" aria-labelledby={`${id}-group_players`}>
                  {groupHeading("group_players")}
                  {found.players.map((item, i) => renderOption({ kind: "player", item }, i))}
                </ul>
              </li>
            ) : null}
            {found.tournaments.length > 0 ? (
              <li
                role="presentation"
                className={cn(found.players.length > 0 && "mt-1 border-t border-ink-100/80")}
              >
                <ul role="group" aria-labelledby={`${id}-group_tournaments`}>
                  {groupHeading("group_tournaments")}
                  {found.tournaments.map((item, i) =>
                    renderOption({ kind: "tournament", item }, found.players.length + i),
                  )}
                </ul>
              </li>
            ) : null}
          </ul>
          {status === "loading" && options.length === 0 ? (
            <p
              className="flex items-center gap-2 px-3 py-3 text-[13px] font-medium text-ink-500"
              role="status"
            >
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              {t("player_search.loading")}
            </p>
          ) : null}
          {status === "done" && options.length === 0 ? (
            <p className="px-3 py-3 text-[13px] font-medium text-ink-500" role="status">
              {t("player_search.none")}
            </p>
          ) : null}
          {status === "error" ? (
            <p className="px-3 py-3 text-[13px] font-medium text-clay-600" role="status">
              {t("player_search.error")}
            </p>
          ) : null}
          {options.length > 0 ? (
            <p className="flex items-center gap-1.5 border-t border-ink-100/80 bg-ink-50/50 px-3 py-1.5 text-[11px] font-semibold text-ink-400">
              {status === "loading" ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              ) : null}
              {t("player_search.hint")}
            </p>
          ) : null}
        </div>
      </form>
    </div>
  );
}
