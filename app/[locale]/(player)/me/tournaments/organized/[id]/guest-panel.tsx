"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ExternalLink, Link2, Loader2, Search, UserPlus, X as XIcon } from "lucide-react";
import { HelpTooltip } from "@/components/help/help-tooltip";
import { localizeActionError } from "@/lib/tournaments/action-errors";
import { splitGuestName } from "@/lib/tournaments/guests";
import {
  addGuestParticipant,
  mergeGuestIntoAccount,
  searchLtPlayers,
  type LtPlayerHit,
} from "../guest-actions";
import type { PlayerOption } from "../actions";

/** «Добавить гостя»: a player without an account, optionally tied to a Liga Tennisa player. */
export function GuestPanel({ tournamentId }: { tournamentId: string }) {
  const t = useTranslations("tournamentsOrganized.guests");
  const tErrors = useTranslations("tournamentsOrganized.errors");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<LtPlayerHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [manual, setManual] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pending, startT] = useTransition();

  useEffect(() => {
    const q = query.trim();
    if (!open || q.length < 2) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearching(true);
      const r = await searchLtPlayers({ tournament_id: tournamentId, query: q });
      if (cancelled) return;
      setSearching(false);
      setSearched(true);
      setHits(r.ok ? r.data : []);
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, open, tournamentId]);

  function add(names: { first_name: string; last_name: string }, ltId: string | null) {
    setBusyId(ltId ?? "manual");
    startT(async () => {
      const r = await addGuestParticipant({
        tournament_id: tournamentId,
        ...names,
        external_player_id: ltId,
      });
      setBusyId(null);
      if (!r.ok) {
        alert(localizeActionError(tErrors, r.error));
        return;
      }
      setQuery("");
      setHits([]);
      setSearched(false);
      setFirstName("");
      setLastName("");
      setManual(false);
      router.refresh();
    });
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-[11px] border border-grass-300 bg-white px-3 text-xs font-semibold text-grass-800 transition hover:bg-grass-50"
      >
        <UserPlus className="h-3.5 w-3.5" />
        {t("open")}
      </button>
    );
  }

  const q = query.trim();
  return (
    <div className="mt-3 rounded-xl border border-grass-200 bg-grass-50/40 p-3">
      <div className="flex items-start justify-between gap-2">
        <p className="inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-grass-800">
          <UserPlus className="h-3.5 w-3.5" />
          {t("title")}
          <HelpTooltip term="guest_participant" />
        </p>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="rounded-full p-1 text-ink-500 transition hover:bg-white"
          aria-label={t("close")}
        >
          <XIcon className="h-3.5 w-3.5" />
        </button>
      </div>
      <p className="mt-1 text-[11px] text-ink-600">{t("hint")}</p>

      <div className="relative mt-2">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            if (e.target.value.trim().length < 2) {
              setHits([]);
              setSearched(false);
            }
          }}
          placeholder={t("search_placeholder")}
          className="h-10 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-white pl-9 pr-9 text-sm outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200"
        />
        {searching && (
          <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-ink-400" />
        )}
      </div>

      {q.length >= 2 && searched && hits.length === 0 && !searching && (
        <p className="mt-2 text-xs text-ink-500">{t("no_hits")}</p>
      )}
      {hits.length > 0 && (
        <ul className="mt-2 max-h-64 overflow-y-auto rounded-lg border border-ink-100 bg-white">
          {hits.map((h) => {
            const busy = pending && busyId === h.id;
            return (
              <li
                key={h.id}
                className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b border-ink-50 px-3 py-2 last:border-b-0"
              >
                <div className="min-w-0 flex-1 basis-48">
                  <p className="flex items-center gap-1.5 text-sm text-ink-800">
                    <span className="[overflow-wrap:anywhere]">{h.display_name}</span>
                    <a
                      href={h.profile_url}
                      target="_blank"
                      rel="nofollow noopener noreferrer"
                      className="shrink-0 text-ink-400 transition hover:text-grass-700"
                      aria-label={t("open_lt")}
                      title={t("open_lt")}
                    >
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </p>
                  <p className="font-mono text-[11px] tabular-nums text-ink-500">
                    {t("lt_ratings", {
                      singles: h.lt_elo ?? "—",
                      doubles: h.lt_doubles_elo ?? "—",
                    })}
                  </p>
                  {h.account_id && <p className="text-[11px] text-clay-700">{t("has_account")}</p>}
                </div>
                <button
                  type="button"
                  disabled={busy || h.account_id != null}
                  onClick={() => add(splitGuestName(h.display_name), h.id)}
                  className="ml-auto inline-flex h-7 shrink-0 items-center gap-1 rounded-[11px] bg-pt-primary px-2 text-xs font-semibold text-white transition hover:-translate-y-0.5 disabled:opacity-50 disabled:hover:translate-y-0"
                >
                  {busy ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <UserPlus className="h-3 w-3" />
                  )}
                  {h.guest_id ? t("add_existing") : t("add")}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {manual ? (
        <form
          className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            add({ first_name: firstName, last_name: lastName }, null);
          }}
        >
          <input
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
            maxLength={60}
            placeholder={t("first_name")}
            aria-label={t("first_name")}
            className="h-9 rounded-[11px] border border-ink-200 bg-white px-3 text-sm outline-none focus:border-grass-400"
          />
          <input
            value={lastName}
            onChange={(e) => setLastName(e.target.value)}
            maxLength={60}
            placeholder={t("last_name")}
            aria-label={t("last_name")}
            className="h-9 rounded-[11px] border border-ink-200 bg-white px-3 text-sm outline-none focus:border-grass-400"
          />
          <button
            type="submit"
            disabled={
              (pending && busyId === "manual") ||
              (firstName.trim().length === 0 && lastName.trim().length === 0)
            }
            className="inline-flex h-9 items-center justify-center gap-1 rounded-[11px] bg-pt-primary px-3 text-xs font-semibold text-white disabled:opacity-50"
          >
            {pending && busyId === "manual" ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <UserPlus className="h-3 w-3" />
            )}
            {t("add")}
          </button>
          <p className="text-[11px] text-ink-500 sm:col-span-3">{t("manual_hint")}</p>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setManual(true)}
          className="mt-2 text-xs font-semibold text-grass-800 underline-offset-2 hover:underline"
        >
          {t("manual_open")}
        </button>
      )}
    </div>
  );
}

/** «Привязать к аккаунту»: replaces the guest with a real player everywhere (irreversible). */
export function GuestMergeControl({
  tournamentId,
  guestId,
  guestName,
  options,
}: {
  tournamentId: string;
  guestId: string;
  guestName: string;
  options: PlayerOption[];
}) {
  const t = useTranslations("tournamentsOrganized.guests");
  const tErrors = useTranslations("tournamentsOrganized.errors");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [targetId, setTargetId] = useState("");
  const [pending, startT] = useTransition();

  function merge() {
    const target = options.find((o) => o.id === targetId);
    if (!target) return;
    const message = t("merge_confirm", {
      guest: guestName,
      account: target.display_name ?? "—",
    });
    if (!confirm(message)) return;
    startT(async () => {
      const r = await mergeGuestIntoAccount({
        tournament_id: tournamentId,
        guest_id: guestId,
        target_id: targetId,
      });
      if (!r.ok) {
        alert(localizeActionError(tErrors, r.error));
        return;
      }
      setOpen(false);
      router.refresh();
    });
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-7 items-center gap-1 rounded-md border border-grass-200 px-2 text-xs font-medium text-grass-800 transition hover:bg-grass-50"
      >
        <Link2 className="h-3 w-3" />
        {t("merge")}
      </button>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <select
        value={targetId}
        onChange={(e) => setTargetId(e.target.value)}
        aria-label={t("merge_pick")}
        className="h-7 max-w-[11rem] rounded-md border border-ink-200 bg-white px-1 text-xs text-ink-700"
      >
        <option value="">{t("merge_pick")}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.display_name ?? "—"}
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={!targetId || pending}
        onClick={merge}
        className="inline-flex h-7 items-center gap-1 rounded-md bg-pt-primary px-2 text-xs font-semibold text-white disabled:opacity-50"
      >
        {pending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Link2 className="h-3 w-3" />}
        {t("merge_apply")}
      </button>
      <button
        type="button"
        onClick={() => setOpen(false)}
        className="rounded-full p-1 text-ink-500 transition hover:bg-ink-50"
        aria-label={t("close")}
      >
        <XIcon className="h-3 w-3" />
      </button>
    </span>
  );
}
