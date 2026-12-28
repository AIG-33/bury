"use client";

import { useState, useTransition, useMemo } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import {
  Plus,
  Trash2,
  Loader2,
  Search,
  Check,
  X as XIcon,
  RotateCcw,
  Inbox,
  CheckCircle2,
  Ban,
  UserMinus,
  ExternalLink,
} from "lucide-react";
import { GuestMergeControl, GuestPanel } from "./guest-panel";
import {
  addParticipant,
  addParticipantToGroup,
  removeParticipant,
  setParticipantStatus,
  withdrawParticipant,
  type GroupRow,
  type ParticipantRow,
  type PlayerOption,
} from "../actions";
import { localizeActionError } from "@/lib/tournaments/action-errors";
import { PlayerNameLink } from "@/components/domain/player-name-link";

export type ParticipantsCopy = {
  title: string;
  add_placeholder: string;
  add_button: string;
  adding: string;
  // Doubles-only copy: two-step pair selection.
  select_button: string;
  add_pair_button: string;
  pair_first_hint: string;
  pair_second_hint: string;
  cancel_pair: string;
  empty: string;
  remove: string;
  remove_confirm: string;
  seed_label: string;
  no_seed: string;
  withdrawn: string;
  no_options: string;
  pending_section: string;
  approved_section: string;
  rejected_section: string;
  pending_empty: string;
  rejected_empty: string;
  approve: string;
  reject: string;
  reject_confirm: string;
  approving: string;
  rejecting: string;
  reapprove: string;
  add_directly_hint: string;
  mode_hint_auto: string;
  mode_hint_manual: string;
  // In-progress management: late add into a group + withdraw.
  add_to_group_label: string;
  add_to_group_hint: string;
  group_option: string;
  withdraw_button: string;
  withdrawing: string;
  withdraw_confirm_group: string;
  withdraw_confirm_bracket: string;
};

export function ParticipantsSection({
  tournamentId,
  participants,
  options,
  copy,
  locked,
  applicationMode,
  isDoubles = false,
  groups = [],
  canAddToGroup = false,
  canLateAdd = false,
  canWithdraw = false,
  withdrawMode = "bracket",
  pendingByPlayer = {},
}: {
  tournamentId: string;
  participants: ParticipantRow[];
  options: PlayerOption[];
  copy: ParticipantsCopy;
  locked: boolean;
  applicationMode: "auto" | "manual";
  isDoubles?: boolean;
  groups?: GroupRow[];
  /** Running hybrid, group stage still open — late add into a chosen group. */
  canAddToGroup?: boolean;
  /** Running Mexicano: late entries join from the next round. */
  canLateAdd?: boolean;
  /** Running tournament — organizer can withdraw a participant. */
  canWithdraw?: boolean;
  /** "group": unplayed matches get deleted; "bracket": matches stay (walkover). */
  withdrawMode?: "group" | "bracket";
  /** player_id → number of their still-pending matches (for the confirm text). */
  pendingByPlayer?: Record<string, number>;
}) {
  const t = useTranslations("tournamentsOrganized.participants");
  const tErrors = useTranslations("tournamentsOrganized.errors");
  const tUnits = useTranslations("units");
  const tGuests = useTranslations("tournamentsOrganized.guests");
  const locale = useLocale();
  // Explicit locale and zone: the server and the browser must print the same day.
  const dateFmt = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "Europe/Minsk",
  });
  const router = useRouter();
  const [pending, startT] = useTransition();
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  // Doubles: pairs are added in two clicks — captain first, then partner.
  const [pairFirst, setPairFirst] = useState<PlayerOption | null>(null);
  // Target group for the in-progress "add into group" flow.
  const [targetGroupId, setTargetGroupId] = useState<string>(groups[0]?.id ?? "");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const pool = pairFirst ? options.filter((o) => o.id !== pairFirst.id) : options;
    if (q.length === 0) return pool.slice(0, 20);
    return pool.filter((o) => (o.display_name ?? "").toLowerCase().includes(q)).slice(0, 20);
  }, [search, options, pairFirst]);

  const grouped = useMemo(() => {
    const pendingArr: ParticipantRow[] = [];
    const approvedArr: ParticipantRow[] = [];
    const rejectedArr: ParticipantRow[] = [];
    for (const p of participants) {
      if (p.status === "pending") pendingArr.push(p);
      else if (p.status === "approved") approvedArr.push(p);
      else rejectedArr.push(p);
    }
    return { pending: pendingArr, approved: approvedArr, rejected: rejectedArr };
  }, [participants]);

  function onAdd(playerId: string, partnerId?: string) {
    setBusyId(playerId);
    startT(async () => {
      const r = canAddToGroup
        ? await addParticipantToGroup({
            tournament_id: tournamentId,
            player_id: playerId,
            partner_id: partnerId ?? null,
            group_id: targetGroupId,
          })
        : await addParticipant({
            tournament_id: tournamentId,
            player_id: playerId,
            partner_id: partnerId ?? null,
          });
      setBusyId(null);
      if (r.ok) {
        setPairFirst(null);
        setSearch("");
        router.refresh();
      } else alert(localizeActionError(tErrors, r.error));
    });
  }

  function onPick(p: PlayerOption) {
    if (!isDoubles) {
      onAdd(p.id);
      return;
    }
    if (!pairFirst) {
      setPairFirst(p);
      setSearch("");
      return;
    }
    onAdd(pairFirst.id, p.id);
  }

  function onDecide(participantId: string, status: "approved" | "rejected") {
    if (status === "rejected" && !confirm(copy.reject_confirm)) return;
    setBusyId(participantId);
    startT(async () => {
      const r = await setParticipantStatus(tournamentId, participantId, status);
      setBusyId(null);
      if (r.ok) router.refresh();
      else alert(localizeActionError(tErrors, r.error));
    });
  }

  function onRemove(participantId: string) {
    if (!confirm(copy.remove_confirm)) return;
    setBusyId(participantId);
    startT(async () => {
      const r = await removeParticipant(tournamentId, participantId);
      setBusyId(null);
      if (r.ok) router.refresh();
      else alert(localizeActionError(tErrors, r.error));
    });
  }

  function onWithdraw(p: ParticipantRow) {
    const name = isDoubles
      ? `${p.display_name ?? "—"} / ${p.partner_name ?? "—"}`
      : (p.display_name ?? "—");
    const message =
      withdrawMode === "group"
        ? copy.withdraw_confirm_group
            .replace("{name}", name)
            .replace("{n}", String(pendingByPlayer[p.player_id] ?? 0))
        : copy.withdraw_confirm_bracket.replace("{name}", name);
    if (!confirm(message)) return;
    setBusyId(p.id);
    startT(async () => {
      const r = await withdrawParticipant({
        tournament_id: tournamentId,
        participant_id: p.id,
      });
      setBusyId(null);
      if (r.ok) router.refresh();
      else alert(localizeActionError(tErrors, r.error));
    });
  }

  return (
    <section
      id="participants"
      className="scroll-mt-24 rounded-xl2 border border-ink-100 bg-white p-5 shadow-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg font-semibold text-ink-900">
          {copy.title} · {t("count", { n: grouped.approved.filter((p) => !p.withdrawn).length })}
        </h2>
        {grouped.pending.length > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-clay-100 px-2.5 py-1 text-xs font-semibold uppercase tracking-wider text-clay-800">
            <Inbox className="h-3 w-3" />
            {t("pending_count", { n: grouped.pending.length })}
          </span>
        )}
      </div>

      {/* Pending applications inbox — top of section so it can't be missed. */}
      {!locked && (
        <div className="mt-4 rounded-xl border border-clay-200 bg-clay-50/40 p-3">
          <p className="inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-clay-800">
            <Inbox className="h-3.5 w-3.5" />
            {copy.pending_section}
          </p>
          <p className="mt-1 text-[11px] text-ink-500">
            {applicationMode === "auto" ? copy.mode_hint_auto : copy.mode_hint_manual}
          </p>
          {grouped.pending.length === 0 ? (
            <p className="mt-2 text-xs text-clay-700/80">{copy.pending_empty}</p>
          ) : (
            <ul className="mt-2 divide-y divide-clay-100/80">
              {grouped.pending.map((p) => {
                const busy = pending && busyId === p.id;
                return (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div className="flex min-w-[180px] flex-1 items-center gap-3">
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white text-xs text-clay-700 ring-1 ring-clay-200">
                        <Inbox className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-ink-900">
                          <PlayerNameLink id={p.player_id} name={p.display_name} />
                          {isDoubles && (
                            <>
                              {" / "}
                              <PlayerNameLink id={p.partner_id} name={p.partner_name} />
                            </>
                          )}
                        </p>
                        <p className="text-[11px] text-ink-500">
                          {tUnits("elo")} {p.current_elo} ·{" "}
                          {dateFmt.format(new Date(p.registered_at))}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onDecide(p.id, "approved")}
                        disabled={busy}
                        className="inline-flex h-8 items-center gap-1 rounded-[11px] bg-pt-primary px-2.5 text-xs font-semibold text-white transition hover:-translate-y-0.5 disabled:opacity-60"
                      >
                        {busy ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Check className="h-3 w-3" />
                        )}
                        {busy ? copy.approving : copy.approve}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDecide(p.id, "rejected")}
                        disabled={busy}
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-clay-300 bg-white px-2.5 text-xs font-semibold text-clay-700 transition hover:bg-clay-50 disabled:opacity-60"
                      >
                        {busy ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <XIcon className="h-3 w-3" />
                        )}
                        {busy ? copy.rejecting : copy.reject}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {/* Owner can also add players directly without the application step.
          While the group stage of a running hybrid is open, the same picker
          performs a late add into a chosen group instead. */}
      {(!locked || canAddToGroup || canLateAdd) && (
        <div className="mt-4">
          <p className="mb-2 text-[11px] text-ink-500">
            {canAddToGroup ? copy.add_to_group_hint : copy.add_directly_hint}
          </p>
          {canAddToGroup && (
            <label className="mb-2 flex flex-wrap items-center gap-2 text-[11px] text-ink-600">
              <span className="font-semibold uppercase tracking-wider">
                {copy.add_to_group_label}
              </span>
              <select
                value={targetGroupId}
                disabled={pending}
                onChange={(e) => setTargetGroupId(e.target.value)}
                className="h-7 rounded-md border border-ink-200 bg-white px-1 text-[11px] text-ink-700"
              >
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {copy.group_option.replace("{name}", g.name)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {isDoubles && (
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {pairFirst ? (
                <>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-grass-300 bg-grass-50 px-3 py-1 text-xs font-semibold text-grass-800">
                    {pairFirst.display_name ?? "—"}
                    <button
                      type="button"
                      onClick={() => setPairFirst(null)}
                      className="rounded-full p-0.5 text-grass-700 transition hover:bg-grass-100"
                      aria-label={copy.cancel_pair}
                    >
                      <XIcon className="h-3 w-3" />
                    </button>
                  </span>
                  <span className="text-[11px] text-ink-600">{copy.pair_second_hint}</span>
                </>
              ) : (
                <span className="text-[11px] text-ink-600">{copy.pair_first_hint}</span>
              )}
            </div>
          )}
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={copy.add_placeholder}
              className="h-10 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] pl-9 pr-3 text-sm outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200"
            />
          </div>

          {filtered.length === 0 ? (
            <p className="mt-2 text-xs text-ink-500">{copy.no_options}</p>
          ) : (
            <ul className="mt-2 max-h-48 overflow-y-auto rounded-lg border border-ink-100">
              {filtered.map((p) => {
                const busy = pending && busyId === p.id;
                return (
                  <li
                    key={p.id}
                    className="flex items-center justify-between gap-2 border-b border-ink-50 px-3 py-2 last:border-b-0"
                  >
                    <span className="text-sm text-ink-800">
                      {p.display_name ?? "—"}{" "}
                      <span className="font-mono text-xs text-ink-500">
                        {tUnits("elo")} {p.current_elo}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => onPick(p)}
                      disabled={busy}
                      className="inline-flex h-7 items-center gap-1 rounded-[11px] bg-pt-primary px-2 text-xs font-semibold text-white transition hover:-translate-y-0.5 disabled:opacity-60"
                    >
                      {busy ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Plus className="h-3 w-3" />
                      )}
                      {busy
                        ? copy.adding
                        : !isDoubles
                          ? copy.add_button
                          : pairFirst
                            ? copy.add_pair_button
                            : copy.select_button}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {(!locked || canLateAdd) && !isDoubles && <GuestPanel tournamentId={tournamentId} />}
        </div>
      )}

      {/* Approved roster */}
      <div className="mt-6">
        <p className="inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-grass-800">
          <CheckCircle2 className="h-3.5 w-3.5" />
          {copy.approved_section}
        </p>
        {grouped.approved.length === 0 ? (
          <p className="mt-2 text-sm text-ink-500">{copy.empty}</p>
        ) : (
          <ul className="mt-2 divide-y divide-ink-100">
            {grouped.approved.map((p, i) => {
              const busy = pending && busyId === p.id;
              return (
                <li
                  key={p.id}
                  className={
                    p.is_guest
                      ? "flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 py-2"
                      : "flex items-center justify-between gap-2 py-2"
                  }
                >
                  <div
                    className={
                      p.is_guest
                        ? "flex min-w-0 flex-1 basis-56 items-center gap-3"
                        : "flex min-w-0 items-center gap-3"
                    }
                  >
                    <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ball-100 text-xs font-semibold text-ball-800">
                      {p.seed ?? i + 1}
                    </span>
                    <span className="truncate text-sm text-ink-900">
                      {p.is_guest ? (
                        (p.display_name ?? "—")
                      ) : (
                        <PlayerNameLink id={p.player_id} name={p.display_name} />
                      )}
                      {isDoubles && (
                        <>
                          {" / "}
                          <PlayerNameLink id={p.partner_id} name={p.partner_name} />
                        </>
                      )}
                    </span>
                    {p.is_guest && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-ink-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-ink-700">
                        {tGuests("badge")}
                        {p.guest_lt && (
                          <a
                            href={p.guest_lt.url}
                            target="_blank"
                            rel="nofollow noopener noreferrer"
                            className="text-ink-500 transition hover:text-grass-700"
                            aria-label={tGuests("open_lt")}
                            title={tGuests("open_lt")}
                          >
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </span>
                    )}
                    {p.withdrawn && (
                      <span className="rounded-md bg-clay-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-clay-800">
                        {copy.withdrawn}
                      </span>
                    )}
                  </div>
                  <div
                    className={
                      p.is_guest
                        ? "ml-auto flex flex-wrap items-center justify-end gap-2"
                        : "flex items-center gap-2"
                    }
                  >
                    {p.is_guest ? (
                      <span className="font-mono text-xs tabular-nums text-ink-500">
                        {p.guest_lt
                          ? tGuests("lt_short", {
                              elo: p.guest_lt.elo_doubles ?? p.guest_lt.elo ?? "—",
                            })
                          : tGuests("no_rating")}
                      </span>
                    ) : (
                      <span className="font-mono text-xs text-ink-500">
                        {tUnits("elo")} {p.current_elo}
                      </span>
                    )}
                    {p.is_guest && (
                      <GuestMergeControl
                        tournamentId={tournamentId}
                        guestId={p.player_id}
                        guestName={p.display_name ?? "—"}
                        options={options}
                      />
                    )}
                    {!locked ? (
                      <button
                        type="button"
                        onClick={() => onRemove(p.id)}
                        disabled={busy}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-clay-200 px-2 text-xs font-medium text-clay-700 transition hover:bg-clay-50 disabled:opacity-60"
                      >
                        {busy ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Trash2 className="h-3 w-3" />
                        )}
                        {copy.remove}
                      </button>
                    ) : canWithdraw && !p.withdrawn ? (
                      <button
                        type="button"
                        onClick={() => onWithdraw(p)}
                        disabled={busy}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-clay-200 px-2 text-xs font-medium text-clay-700 transition hover:bg-clay-50 disabled:opacity-60"
                      >
                        {busy ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <UserMinus className="h-3 w-3" />
                        )}
                        {busy ? copy.withdrawing : copy.withdraw_button}
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Rejected applications — collapsed-style list with a re-approve button. */}
      <details className="mt-6">
        <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-ink-500 hover:text-ink-700">
          <span className="inline-flex items-center gap-1">
            <Ban className="h-3 w-3" />
            {copy.rejected_section}
            {grouped.rejected.length > 0 && (
              <span className="text-ink-400">({grouped.rejected.length})</span>
            )}
          </span>
        </summary>
        {grouped.rejected.length === 0 ? (
          <p className="mt-2 text-xs text-ink-400">{copy.rejected_empty}</p>
        ) : (
          <ul className="mt-2 divide-y divide-ink-100/80">
            {grouped.rejected.map((p) => {
              const busy = pending && busyId === p.id;
              return (
                <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm text-ink-700">
                      <PlayerNameLink id={p.player_id} name={p.display_name} />
                      {isDoubles && (
                        <>
                          {" / "}
                          <PlayerNameLink id={p.partner_id} name={p.partner_name} />
                        </>
                      )}
                    </p>
                    <p className="text-[11px] text-ink-400">
                      {tUnits("elo")} {p.current_elo}
                    </p>
                  </div>
                  {!locked && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onDecide(p.id, "approved")}
                        disabled={busy}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-grass-300 bg-white px-2 text-xs font-medium text-grass-800 transition hover:bg-grass-50 disabled:opacity-60"
                      >
                        {busy ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <RotateCcw className="h-3 w-3" />
                        )}
                        {copy.reapprove}
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemove(p.id)}
                        disabled={busy}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-ink-200 px-2 text-xs font-medium text-ink-600 transition hover:bg-ink-50 disabled:opacity-60"
                      >
                        <Trash2 className="h-3 w-3" />
                        {copy.remove}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </details>
    </section>
  );
}
