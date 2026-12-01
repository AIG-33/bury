"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, Search, X } from "lucide-react";
import { TennisBall } from "@/components/icons/tennis-ball";
import { cn } from "@/lib/utils";
import { playerInitials } from "@/lib/matches/feed";
import {
  PLAYER_QUERY_MIN,
  PlayerSuggestionsResponse,
  highlightParts,
  type PlayerSuggestion,
} from "@/lib/matches/player-search";

const DEBOUNCE_MS = 200;

type Status = "idle" | "loading" | "done" | "error";

function Avatar({ p, size }: { p: PlayerSuggestion; size: number }) {
  if (p.avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={p.avatarUrl}
        alt=""
        width={size}
        height={size}
        className="shrink-0 rounded-full bg-ink-100 object-cover ring-2 ring-white"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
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
}

function SourceMarks({ p }: { p: PlayerSuggestion }) {
  const t = useTranslations("matchFeed");
  return (
    <span className="inline-flex items-center gap-1">
      {p.isOurs ? (
        <span className="inline-flex items-center gap-0.5 rounded-full bg-grass-50 px-1.5 py-[2px] text-[10px] font-bold leading-none text-grass-800 ring-1 ring-grass-200">
          <TennisBall className="h-2.5 w-2.5 text-ball-500" />
          {t("badge.playtennis")}
        </span>
      ) : null}
      {p.ltMatches > 0 ? (
        <span className="inline-flex items-center gap-0.5 rounded-full bg-[#1C2541] px-1.5 py-[2px] text-[10px] font-bold leading-none text-white">
          <span aria-hidden className="h-1 w-1 rounded-full bg-[#7FA7FF]" />
          {t("badge.liga_tennisa")}
        </span>
      ) : null}
    </span>
  );
}

/**
 * Player search with suggestions (WAI-ARIA combobox + listbox). Typing 2+
 * characters fetches up to 8 people from both sources; picking one filters
 * the feed by that person (`player=`), Enter without a pick keeps the
 * substring search (`q=`).
 */
export function PlayerSearchCombobox({
  initialQuery,
  selected,
  onQuerySubmit,
  onSelect,
  onClear,
  variant = "web",
  autoFocus = false,
  submitLabel,
  pending = false,
}: {
  initialQuery: string;
  selected: PlayerSuggestion | null;
  onQuerySubmit: (q: string) => void;
  onSelect: (p: PlayerSuggestion) => void;
  onClear: () => void;
  variant?: "web" | "mobile";
  autoFocus?: boolean;
  /** Renders a submit button next to the field (web). */
  submitLabel?: string;
  pending?: boolean;
}) {
  const t = useTranslations("matchFeed");
  const id = useId();
  const listId = `${id}-list`;
  const [value, setValue] = useState(initialQuery);
  const [items, setItems] = useState<PlayerSuggestion[]>([]);
  const [status, setStatus] = useState<Status>("idle");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abort = useRef<AbortController | null>(null);
  const cache = useRef(new Map<string, PlayerSuggestion[]>());
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      abort.current?.abort();
    },
    [],
  );

  const fetchSuggestions = (q: string) => {
    const key = q.toLowerCase();
    const cached = cache.current.get(key);
    if (cached) {
      setItems(cached);
      setStatus("done");
      return;
    }
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    fetch(`/api/matches/players?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((json: unknown) => {
        const parsed = PlayerSuggestionsResponse.safeParse(json);
        if (!parsed.success) throw new Error("bad_response");
        cache.current.set(key, parsed.data.players);
        setItems(parsed.data.players);
        setActive(-1);
        setStatus("done");
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setItems([]);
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
      setItems([]);
      setStatus("idle");
      setOpen(false);
      return;
    }
    setOpen(true);
    setStatus("loading");
    timer.current = setTimeout(() => fetchSuggestions(q), DEBOUNCE_MS);
  };

  const pick = (p: PlayerSuggestion) => {
    setOpen(false);
    setActive(-1);
    setValue("");
    onSelect(p);
  };

  const submit = () => {
    if (open && active >= 0 && items[active]) {
      pick(items[active]);
      return;
    }
    setOpen(false);
    onQuerySubmit(value.replace(/\s+/gu, " ").trim());
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open && items.length > 0) setOpen(true);
      setActive((i) => (items.length === 0 ? -1 : (i + 1) % items.length));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (items.length === 0 ? -1 : i <= 0 ? items.length - 1 : i - 1));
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
    }
  };

  const mobile = variant === "mobile";
  const fieldH = "h-11";
  const showList = open && value.trim().length >= PLAYER_QUERY_MIN;
  const q = value.trim();

  if (selected) {
    return (
      <div className="flex gap-2">
        <div
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 rounded-[13px] border border-grass-300 bg-[#F1F8EC] pl-2 pr-1.5",
            fieldH,
          )}
        >
          <span className="sr-only">{t("player_search.selected")}:</span>
          <Avatar p={selected} size={28} />
          <span className="min-w-0 flex-1 truncate font-display text-[14px] font-bold text-ink-900">
            {selected.name}
          </span>
          <span className="hidden shrink-0 min-[400px]:inline-flex">
            <SourceMarks p={selected} />
          </span>
          <span className="shrink-0 font-mono text-[11px] font-bold tabular-nums text-ink-500">
            {t("player_search.matches", { count: selected.matches })}
          </span>
          <button
            type="button"
            onClick={() => {
              onClear();
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
            aria-label={t("player_search.clear_player")}
            title={t("player_search.clear_player")}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-500 transition hover:bg-white hover:text-clay-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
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
            if (q.length >= PLAYER_QUERY_MIN && (items.length > 0 || status !== "idle"))
              setOpen(true);
          }}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          placeholder={t("filter.search_placeholder")}
          className={cn(
            "w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] pl-10 pr-10 text-[16px] text-ink-900 outline-none transition placeholder:text-ink-400 focus:border-grass-500 focus:ring-2 focus:ring-grass-100 sm:text-sm",
            fieldH,
          )}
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
              "overflow-y-auto overscroll-contain py-1",
              mobile ? "max-h-[55dvh]" : "max-h-[420px]",
            )}
          >
            {items.map((p, i) => (
              <li
                key={p.key}
                id={`${id}-opt-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(p)}
                className={cn(
                  "flex cursor-pointer items-center gap-2.5 px-3 py-2 transition-colors",
                  i === active ? "bg-grass-50" : "hover:bg-ink-50/70",
                )}
              >
                <Avatar p={p} size={34} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-semibold text-ink-900">
                    {highlightParts(p.name, q).map((part, k) =>
                      part.match ? (
                        <mark
                          key={k}
                          className="rounded-[3px] bg-ball-200/80 font-extrabold text-ink-900"
                        >
                          {part.text}
                        </mark>
                      ) : (
                        <span key={k}>{part.text}</span>
                      ),
                    )}
                  </span>
                  <span className="mt-0.5 flex items-center gap-1.5">
                    <SourceMarks p={p} />
                  </span>
                </span>
                <span className="shrink-0 font-mono text-[11.5px] font-bold tabular-nums text-ink-500">
                  {t("player_search.matches", { count: p.matches })}
                </span>
              </li>
            ))}
          </ul>
          {status === "loading" && items.length === 0 ? (
            <p
              className="flex items-center gap-2 px-3 py-3 text-[13px] font-medium text-ink-500"
              role="status"
            >
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              {t("player_search.loading")}
            </p>
          ) : null}
          {status === "done" && items.length === 0 ? (
            <p className="px-3 py-3 text-[13px] font-medium text-ink-500" role="status">
              {t("player_search.none")}
            </p>
          ) : null}
          {status === "error" ? (
            <p className="px-3 py-3 text-[13px] font-medium text-clay-600" role="status">
              {t("player_search.error")}
            </p>
          ) : null}
          {items.length > 0 ? (
            <p className="flex items-center gap-1.5 border-t border-ink-100/80 bg-ink-50/50 px-3 py-1.5 text-[11px] font-semibold text-ink-400">
              {status === "loading" ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              ) : null}
              {t("player_search.hint")}
            </p>
          ) : null}
        </div>
      </div>
      {submitLabel ? (
        <button
          type="submit"
          className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-[13px] bg-pt-primary px-4 font-display text-[13.5px] font-bold text-white shadow-glow transition hover:-translate-y-0.5"
        >
          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
          {submitLabel}
        </button>
      ) : null}
    </form>
  );
}
