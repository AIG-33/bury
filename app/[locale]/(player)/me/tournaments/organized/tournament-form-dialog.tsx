"use client";

import { useEffect, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useForm, Controller, type FieldErrors } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  ChevronDown,
  Loader2,
  X,
  MapPin,
  FileText,
  Paperclip,
  Trash2,
  CopyPlus,
} from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { HelpTooltip } from "@/components/help/help-tooltip";
import {
  TournamentSaveSchema,
  type TournamentForm,
  TOURNAMENT_FORMATS,
  TOURNAMENT_DISCIPLINES,
  SUPPORTED_FORMATS_MVP,
  SEEDING_METHODS,
  PRIVACY_OPTIONS,
  APPLICATION_MODES,
  SURFACES,
  MATCH_RULE_KINDS,
  DEFAULT_MATCH_RULES,
  type TournamentFormat,
  type TournamentDiscipline,
  type SeedingMethod,
  type Privacy,
  type ApplicationMode,
  type Surface,
  type MatchRuleKind,
} from "@/lib/tournaments/schema";
import {
  advancedSummary,
  hiddenErrorFields,
  type SummaryPart,
} from "@/lib/tournaments/form-summary";
import { DEFAULT_COURT_LADDER_SETTINGS } from "@/lib/validators/court-ladder";
import { createTournament, updateTournament, type VenueOption, type ClubOption } from "./actions";
import { LadderSettingsFields } from "./ladder-settings-fields";
import { localizeActionError } from "@/lib/tournaments/action-errors";
import type { TournamentBranding } from "@/lib/validators/tournament-branding";

export type TournamentDialogCopy = {
  create_title: string;
  edit_title: string;
  duplicate_title: string;
  template_title: string;
  third_place_match_label: string;
  third_place_match_hint: string;
  hide_organizer_label: string;
  hide_organizer_hint: string;
  regulations: {
    section: string;
    text_hint: string;
    file_label: string;
    file_hint: string;
    upload: string;
    uploading: string;
    remove: string;
    view: string;
    file_error: string;
  };
  fields: {
    name: string;
    description: string;
    format: string;
    discipline: string;
    surface: string;
    starts_on: string;
    start_time: string;
    ends_on: string;
    registration_deadline: string;
    max_participants: string;
    entry_fee: string;
    entry_fee_currency: string;
    venues: string;
    club: string;
    privacy: string;
    application_mode: string;
    draw_method: string;
    prizes: string;
    match_rules: string;
    set_target: string;
    target_games: string;
    minutes: string;
    no_ad: string;
    super_tiebreak: string;
    set_tiebreak_at: string;
  };
  hints: {
    format: string;
    discipline: string;
    privacy: string;
    application_mode: string;
    draw_method: string;
    match_rules: string;
    coming_soon: string;
    start_time: string;
    entry_fee: string;
    venues: string;
    venues_empty_catalogue: string;
    club: string;
    locked_fields: string;
  };
  format_labels: Record<TournamentFormat, string>;
  discipline_labels: Record<TournamentDiscipline, string>;
  surface_labels: Record<Surface, string>;
  draw_method_labels: Record<SeedingMethod, string>;
  privacy_labels: Record<Privacy, string>;
  application_mode_labels: Record<ApplicationMode, string>;
  match_rule_labels: Record<MatchRuleKind, string>;
  save: string;
  saving: string;
  cancel: string;
  error: string;
  none: string;
};

export type TournamentDialogMode = "create" | "edit" | "duplicate" | "template" | "clone";

// Regulations document constraints — mirrored by the `tournament-files`
// storage bucket (mime types + 10 MB limit enforced server-side).
const REGULATIONS_MAX_BYTES = 10 * 1024 * 1024;
const REGULATIONS_MIME_BY_EXT: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

type Props = {
  open: boolean;
  onClose: () => void;
  initial?: {
    id: string;
    form: TournamentForm;
  } | null;
  /**
   * Pre-filled values for the "Duplicate" flow. When set, the dialog opens
   * with these values but submits as a fresh create (no `id`). The caller
   * is responsible for clearing dates / suffixing the name beforehand.
   */
  prefill?: TournamentForm | null;
  /**
   * Branding (logo, banner, colors, sponsors) to apply to the NEW tournament.
   * Set by the duplicate / create-from-template flows; ignored in edit mode
   * (branding of an existing tournament is managed by its own editor).
   */
  branding?: TournamentBranding | null;
  mode?: TournamentDialogMode;
  /** «Создать турнир на основе этого»: the tournament the prefill came from. */
  cloneSource?: { id: string; name: string; href: string } | null;
  /**
   * The tournament is in progress / finished: format, discipline, seeding
   * and match rules are locked server-side, so the matching controls are
   * disabled (the 3rd-place toggle stays editable — it has its own flow).
   */
  locked?: boolean;
  venueOptions: VenueOption[];
  clubOptions: ClubOption[];
  copy: TournamentDialogCopy;
  onSaved: (id: string) => void;
};

function FieldError({ show, text }: { show: boolean; text: string }) {
  if (!show) return null;
  return (
    <p data-field-error role="alert" className="mt-1 text-xs text-clay-700">
      {text}
    </p>
  );
}

export function TournamentFormDialog({
  open,
  onClose,
  initial,
  prefill,
  branding,
  mode = initial ? "edit" : "create",
  cloneSource = null,
  locked = false,
  venueOptions,
  clubOptions,
  copy,
  onSaved,
}: Props) {
  const tErrors = useTranslations("tournamentsOrganized.errors");
  const tLadder = useTranslations("tournamentsOrganized.ladder");
  const tClone = useTranslations("tournamentsOrganized.clone");
  const tForm = useTranslations("tournamentsOrganized.form");
  const locale = useLocale();
  const [pending, startT] = useTransition();
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fileUploading, setFileUploading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  const form = useForm<TournamentForm>({
    resolver: zodResolver(TournamentSaveSchema),
    defaultValues: initial?.form ??
      prefill ?? {
        name: "",
        description: null,
        format: "single_elimination",
        discipline: "singles",
        surface: null,
        starts_on: new Date().toISOString().slice(0, 10),
        start_time: null,
        ends_on: null,
        registration_deadline: null,
        max_participants: null,
        entry_fee_byn: null,
        privacy: "club",
        application_mode: "manual",
        club_id: null,
        draw_method: "rating",
        prizes_description: null,
        match_rules: DEFAULT_MATCH_RULES,
        venue_ids: [],
        third_place_match: false,
        hide_organizer: false,
        regulations_text: null,
        regulations_file_url: null,
        format_settings: null,
        is_rated: true,
      },
  });

  useEffect(() => {
    setAdvancedOpen(false);
    if (!open) {
      form.reset();
      setError(null);
    } else if (initial?.form) {
      form.reset(initial.form);
    } else if (prefill) {
      form.reset(prefill);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial?.id, mode]);

  if (!open) return null;

  const matchRulesKind = form.watch("match_rules.kind") as MatchRuleKind;
  const isLadder = form.watch("format") === "court_ladder";
  const values = form.watch();

  const fieldLabel = (name: keyof TournamentForm): string => {
    if (name === "format_settings") return tLadder("section");
    if (name === "entry_fee_byn") return copy.fields.entry_fee;
    if (name === "prizes_description") return copy.fields.prizes;
    if (name === "venue_ids") return copy.fields.venues;
    if (name === "club_id") return copy.fields.club;
    if (name === "regulations_text") return copy.regulations.section;
    if (name === "regulations_file_url") return copy.regulations.file_label;
    return name in copy.fields ? copy.fields[name as keyof typeof copy.fields] : name;
  };

  const day = (iso: string) =>
    new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", timeZone: "UTC" }).format(
      new Date(`${iso}T00:00:00Z`),
    );

  const describePart = (part: SummaryPart): string => {
    switch (part.kind) {
      case "discipline":
        return copy.discipline_labels[part.value];
      case "ladder":
        return tForm("summary.ladder", {
          courts: part.courts,
          rounds: part.rounds,
          minutes: part.minutes,
        });
      case "rules":
        return [
          copy.match_rule_labels[part.value],
          part.superTiebreak ? tForm("summary.super_tiebreak") : null,
          part.noAd ? "no-ad" : null,
        ]
          .filter(Boolean)
          .join(", ");
      case "draw":
        return tForm(`summary.draw.${part.value}`);
      case "applications":
        return tForm(`summary.applications.${part.value}`);
      case "seats":
        return part.value ? tForm("summary.seats", { n: part.value }) : tForm("summary.no_limit");
      case "fee":
        return part.value
          ? `${part.value} ${copy.fields.entry_fee_currency}`
          : tForm("summary.free");
      case "rated":
        return tForm(part.value ? "summary.rated" : "summary.unrated");
      case "surface":
        return copy.surface_labels[part.value];
      case "start_time":
        return tForm("summary.start_time", { time: part.value });
      case "ends_on":
        return tForm("summary.ends_on", { date: day(part.value) });
      case "deadline":
        return tForm("summary.deadline", { date: day(part.value) });
      case "club":
        return clubOptions.find((c) => c.id === part.id)?.name ?? copy.fields.club;
      case "venues": {
        const names = venueOptions.filter((v) => part.ids.includes(v.id)).map((v) => v.name);
        return names.length > 0 ? names.join(", ") : copy.fields.venues;
      }
      default:
        return tForm(`summary.${part.kind}`);
    }
  };

  function onInvalid(errors: FieldErrors<TournamentForm>) {
    const hidden = hiddenErrorFields(errors).filter((name) => name !== "club_id");
    const names = Object.keys(errors) as Array<keyof TournamentForm>;
    setError(tForm("check_fields", { fields: names.map(fieldLabel).join(", ") }));
    if (hidden.length === 0) return;
    setAdvancedOpen(true);
    // Focus works only after the section is on screen; visible errors above
    // it keep the focus react-hook-form has already given them.
    if (hidden.length === names.length) {
      requestAnimationFrame(() => {
        document
          .querySelector("#tournament-form-advanced [data-field-error]")
          ?.scrollIntoView({ block: "center" });
      });
    }
  }

  async function uploadRegulationsFile(file: File): Promise<string | null> {
    setFileError(null);
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    const contentType = REGULATIONS_MIME_BY_EXT[ext];
    if (!contentType || file.size > REGULATIONS_MAX_BYTES) {
      setFileError(copy.regulations.file_error);
      return null;
    }
    setFileUploading(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        setFileError(copy.error);
        return null;
      }
      // Per-USER folder (not per-tournament): in create mode the tournament
      // row doesn't exist yet, so storage RLS checks ownership by uid folder.
      const path = `${user.id}/regulations-${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from("tournament-files")
        .upload(path, file, { upsert: true, contentType });
      if (upErr) {
        setFileError(upErr.message);
        return null;
      }
      const { data: pub } = supabase.storage.from("tournament-files").getPublicUrl(path);
      return pub.publicUrl;
    } finally {
      setFileUploading(false);
    }
  }

  function onSubmit(values: TournamentForm) {
    setError(null);
    startT(async () => {
      const r =
        mode === "edit" && initial
          ? await updateTournament(initial.id, values)
          : await createTournament(
              values,
              branding ?? undefined,
              mode === "clone" && cloneSource
                ? { based_on_tournament_id: cloneSource.id }
                : undefined,
            );
      if (r.ok) onSaved(r.id);
      else setError(localizeActionError(tErrors, r.error));
    });
  }

  // «Только члены клуба» needs a club, so the field moves up next to it.
  const clubField =
    clubOptions.length > 0 || values.club_id ? (
      <div>
        <label className="mb-1 block text-xs font-semibold text-ink-700">{copy.fields.club}</label>
        <Controller
          control={form.control}
          name="club_id"
          render={({ field }) => (
            <select
              value={field.value ?? ""}
              onChange={(e) => field.onChange(e.target.value === "" ? null : e.target.value)}
              className="h-10 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-sm outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200"
            >
              <option value="">{copy.none}</option>
              {field.value && !clubOptions.some((c) => c.id === field.value) && (
                <option value={field.value}>{tForm("current_club")}</option>
              )}
              {clubOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
        />
        <p className="mt-1 text-[11px] text-ink-500">{copy.hints.club}</p>
        <FieldError show={Boolean(form.formState.errors.club_id)} text={tForm("club_required")} />
      </div>
    ) : null;

  const title =
    mode === "edit"
      ? copy.edit_title
      : mode === "duplicate"
        ? copy.duplicate_title
        : mode === "template"
          ? copy.template_title
          : mode === "clone"
            ? tClone("dialog_title")
            : copy.create_title;

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-ink-900/40 px-4 py-[max(1rem,env(safe-area-inset-top),env(safe-area-inset-bottom))]">
      {/* Column layout: header and footer stay put, only the form body
          scrolls — the Save button is always reachable on small screens. */}
      <div className="shadow-pop flex max-h-[85dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white">
        <div className="flex shrink-0 items-center justify-between border-b border-ink-100 px-6 py-4">
          <h2 className="font-display text-xl font-semibold text-ink-900">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-ink-500 transition hover:bg-ink-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form
          noValidate
          onSubmit={form.handleSubmit(onSubmit, onInvalid)}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
            {locked && (
              <p className="rounded-lg bg-ball-50 px-3 py-2 text-xs text-ball-900">
                {copy.hints.locked_fields}
              </p>
            )}
            {mode === "clone" && cloneSource && (
              <div className="flex gap-2 rounded-lg border border-grass-200 bg-grass-50 px-3 py-2 text-xs text-grass-900">
                <CopyPlus className="mt-0.5 h-4 w-4 shrink-0" />
                <p>
                  {tClone.rich("banner", {
                    name: cloneSource.name,
                    link: (chunks) => (
                      <a
                        href={cloneSource.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold underline underline-offset-2 hover:text-grass-700"
                      >
                        {chunks}
                      </a>
                    ),
                  })}{" "}
                  {tClone("banner_not_copied")}
                </p>
              </div>
            )}
            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-700">
                {copy.fields.name}
              </label>
              <input
                {...form.register("name")}
                className="h-10 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-sm outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200"
              />
              {form.formState.errors.name && (
                <p className="mt-1 text-xs text-clay-700">{tForm("name_required")}</p>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-700">
                  {copy.fields.starts_on}
                </label>
                <input
                  type="date"
                  required
                  {...form.register("starts_on")}
                  className="h-10 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-sm outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200"
                />
                {form.formState.errors.starts_on && (
                  <p className="mt-1 text-xs text-clay-700">{tClone("starts_on_required")}</p>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-700">
                  {copy.fields.format}
                </label>
                <Controller
                  control={form.control}
                  name="format"
                  render={({ field }) => (
                    <select
                      {...field}
                      value={field.value ?? "single_elimination"}
                      onChange={(e) => {
                        const next = e.target.value as TournamentForm["format"];
                        const wasLadder = field.value === "court_ladder";
                        field.onChange(next);
                        if (next === "court_ladder" && !wasLadder) {
                          form.setValue("discipline", "singles");
                          form.setValue(
                            "format_settings",
                            form.getValues("format_settings") ?? DEFAULT_COURT_LADDER_SETTINGS,
                          );
                          form.setValue("is_rated", false);
                        } else if (next !== "court_ladder" && wasLadder) {
                          form.setValue("format_settings", null);
                          form.setValue("is_rated", true);
                        }
                      }}
                      disabled={locked}
                      className="h-10 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-sm outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {TOURNAMENT_FORMATS.map((f) => (
                        <option key={f} value={f} disabled={!SUPPORTED_FORMATS_MVP.includes(f)}>
                          {copy.format_labels[f]}
                          {!SUPPORTED_FORMATS_MVP.includes(f) ? ` — ${copy.hints.coming_soon}` : ""}
                        </option>
                      ))}
                    </select>
                  )}
                />
                <p className="mt-1 text-[11px] text-ink-500">{copy.hints.format}</p>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-700">
                  {copy.fields.privacy}
                </label>
                <Controller
                  control={form.control}
                  name="privacy"
                  render={({ field }) => (
                    <select
                      {...field}
                      value={field.value ?? "club"}
                      className="h-10 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-sm outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200"
                    >
                      {PRIVACY_OPTIONS.map((p) => (
                        <option key={p} value={p}>
                          {copy.privacy_labels[p]}
                        </option>
                      ))}
                    </select>
                  )}
                />
                <p className="mt-1 text-[11px] text-ink-500">{copy.hints.privacy}</p>
              </div>

              {values.privacy === "club_members" && clubField}
              {values.privacy === "club_members" && clubOptions.length === 0 && !values.club_id && (
                <p className="self-end rounded-lg bg-ball-50 px-3 py-2 text-xs text-ball-900">
                  {tForm("no_clubs")}
                </p>
              )}
            </div>

            <div className="rounded-xl border border-ink-200">
              <button
                type="button"
                onClick={() => setAdvancedOpen((v) => !v)}
                aria-expanded={advancedOpen}
                aria-controls="tournament-form-advanced"
                className="flex w-full items-start gap-3 rounded-xl px-4 py-3 text-left transition hover:bg-ink-50"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-ink-900">
                    {tForm("advanced")}
                  </span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-ink-600">
                    {advancedOpen
                      ? tForm("advanced_hint")
                      : advancedSummary(values).map(describePart).join(" · ")}
                  </span>
                </span>
                <ChevronDown
                  className={
                    "mt-0.5 h-5 w-5 shrink-0 text-ink-500 transition-transform " +
                    (advancedOpen ? "rotate-180" : "")
                  }
                />
              </button>
              {/* Hidden, not unmounted: the fields keep their values and
                  validation while the section is closed. */}
              <div
                id="tournament-form-advanced"
                hidden={!advancedOpen}
                className="space-y-4 border-t border-ink-100 p-4"
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  {isLadder ? (
                    <p className="self-end rounded-lg bg-grass-50 px-3 py-2 text-[11px] text-grass-900">
                      {tLadder("discipline_note")}
                    </p>
                  ) : (
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-ink-700">
                        {copy.fields.discipline}
                      </label>
                      <Controller
                        control={form.control}
                        name="discipline"
                        render={({ field }) => (
                          <select
                            {...field}
                            value={field.value ?? "singles"}
                            disabled={locked}
                            className="h-10 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-sm outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {TOURNAMENT_DISCIPLINES.map((d) => (
                              <option key={d} value={d}>
                                {copy.discipline_labels[d]}
                              </option>
                            ))}
                          </select>
                        )}
                      />
                      <p className="mt-1 text-[11px] text-ink-500">{copy.hints.discipline}</p>
                    </div>
                  )}

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink-700">
                      {copy.fields.draw_method}
                    </label>
                    <Controller
                      control={form.control}
                      name="draw_method"
                      render={({ field }) => (
                        <select
                          {...field}
                          value={field.value ?? "rating"}
                          disabled={locked}
                          className="h-10 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-sm outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {SEEDING_METHODS.map((m) => (
                            <option key={m} value={m}>
                              {copy.draw_method_labels[m]}
                            </option>
                          ))}
                        </select>
                      )}
                    />
                    <p className="mt-1 text-[11px] text-ink-500">{copy.hints.draw_method}</p>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink-700">
                      {copy.fields.surface}
                    </label>
                    <Controller
                      control={form.control}
                      name="surface"
                      render={({ field }) => (
                        <select
                          value={field.value ?? ""}
                          onChange={(e) =>
                            field.onChange(
                              e.target.value === "" ? null : (e.target.value as Surface),
                            )
                          }
                          className="h-10 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-sm outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200"
                        >
                          <option value="">{copy.none}</option>
                          {SURFACES.map((s) => (
                            <option key={s} value={s}>
                              {copy.surface_labels[s]}
                            </option>
                          ))}
                        </select>
                      )}
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink-700">
                      {copy.fields.application_mode}
                    </label>
                    <Controller
                      control={form.control}
                      name="application_mode"
                      render={({ field }) => (
                        <select
                          {...field}
                          value={field.value ?? "manual"}
                          className="h-10 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-sm outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200"
                        >
                          {APPLICATION_MODES.map((m) => (
                            <option key={m} value={m}>
                              {copy.application_mode_labels[m]}
                            </option>
                          ))}
                        </select>
                      )}
                    />
                    <p className="mt-1 text-[11px] text-ink-500">{copy.hints.application_mode}</p>
                  </div>

                  {values.privacy !== "club_members" && clubField}

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink-700">
                      {copy.fields.start_time}
                    </label>
                    <Controller
                      control={form.control}
                      name="start_time"
                      render={({ field }) => (
                        <input
                          type="time"
                          step={300}
                          value={field.value ?? ""}
                          onChange={(e) =>
                            field.onChange(e.target.value === "" ? null : e.target.value)
                          }
                          className="h-10 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-sm tabular-nums outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200"
                        />
                      )}
                    />
                    <p className="mt-1 text-[11px] text-ink-500">{copy.hints.start_time}</p>
                    <FieldError
                      show={Boolean(form.formState.errors.start_time)}
                      text={tForm("check_value")}
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink-700">
                      {copy.fields.ends_on}
                    </label>
                    <input
                      type="date"
                      {...form.register("ends_on")}
                      className="h-10 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-sm outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200"
                    />
                    <FieldError
                      show={Boolean(form.formState.errors.ends_on)}
                      text={tForm("check_value")}
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink-700">
                      {copy.fields.registration_deadline}
                    </label>
                    <input
                      type="date"
                      {...form.register("registration_deadline")}
                      className="h-10 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-sm outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200"
                    />
                    <FieldError
                      show={Boolean(form.formState.errors.registration_deadline)}
                      text={tForm("check_value")}
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink-700">
                      {copy.fields.max_participants}
                    </label>
                    <input
                      type="number"
                      min={2}
                      max={128}
                      {...form.register("max_participants")}
                      className="h-10 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-sm outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200"
                    />
                    <FieldError
                      show={Boolean(form.formState.errors.max_participants)}
                      text={tForm("check_value")}
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink-700">
                      {copy.fields.entry_fee}
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        max={100000}
                        step={10}
                        {...form.register("entry_fee_byn")}
                        className="h-10 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-sm tabular-nums outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200"
                      />
                      <span className="text-xs text-ink-500">{copy.fields.entry_fee_currency}</span>
                    </div>
                    <p className="mt-1 text-[11px] text-ink-500">{copy.hints.entry_fee}</p>
                    <FieldError
                      show={Boolean(form.formState.errors.entry_fee_byn)}
                      text={tForm("check_value")}
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink-700">
                    {copy.fields.description}
                  </label>
                  <textarea
                    {...form.register("description")}
                    rows={2}
                    className="w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 py-2 text-sm outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200"
                  />
                  <FieldError
                    show={Boolean(form.formState.errors.description)}
                    text={tForm("text_too_long")}
                  />
                </div>

                {/* Venues — multi-select chips, sourced from the public venues catalogue. */}
                <div className="rounded-xl border border-ink-100 bg-white p-4">
                  <div className="mb-2 flex items-center gap-2">
                    <MapPin className="h-4 w-4 text-grass-600" />
                    <p className="text-xs font-semibold uppercase tracking-wider text-grass-800">
                      {copy.fields.venues}
                    </p>
                  </div>
                  <p className="mb-3 text-[11px] text-ink-600">{copy.hints.venues}</p>
                  <Controller
                    control={form.control}
                    name="venue_ids"
                    render={({ field }) => {
                      const selected = new Set<string>(field.value ?? []);
                      if (venueOptions.length === 0) {
                        return (
                          <p className="text-xs text-ink-500">
                            {copy.hints.venues_empty_catalogue}
                          </p>
                        );
                      }
                      return (
                        <div className="flex flex-wrap gap-2">
                          {venueOptions.map((v) => {
                            const isOn = selected.has(v.id);
                            return (
                              <button
                                key={v.id}
                                type="button"
                                onClick={() => {
                                  const next = new Set(selected);
                                  if (isOn) next.delete(v.id);
                                  else next.add(v.id);
                                  field.onChange(Array.from(next));
                                }}
                                aria-pressed={isOn}
                                className={
                                  "inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition " +
                                  (isOn
                                    ? "border-grass-500 bg-grass-50 text-grass-800"
                                    : "border-ink-200 bg-white text-ink-700 hover:bg-ink-50")
                                }
                              >
                                <span>{v.name}</span>
                                {v.city && (
                                  <span className="text-[10px] text-ink-500">· {v.city}</span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      );
                    }}
                  />
                </div>

                {isLadder && (
                  <div>
                    <LadderSettingsFields form={form} locked={locked} />
                    <FieldError
                      show={Boolean(form.formState.errors.format_settings)}
                      text={tForm("check_ladder")}
                    />
                  </div>
                )}

                {/* Match rules */}
                {!isLadder && (
                  <div className="rounded-xl border border-ink-100 bg-grass-50/40 p-4">
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-grass-800">
                      {copy.fields.match_rules}
                    </p>
                    <p className="mb-3 text-[11px] text-ink-600">{copy.hints.match_rules}</p>
                    <FieldError
                      show={Boolean(form.formState.errors.match_rules)}
                      text={tForm("check_rules")}
                    />

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <Controller
                          control={form.control}
                          name="match_rules.kind"
                          render={({ field }) => (
                            <select
                              value={field.value}
                              disabled={locked}
                              onChange={(e) => {
                                const k = e.target.value as MatchRuleKind;
                                if (k === "best_of_3") {
                                  form.setValue("match_rules", {
                                    kind: "best_of_3",
                                    set_target: 6,
                                    no_ad: false,
                                    super_tiebreak_decider: false,
                                    set_tiebreak_at: 6,
                                  });
                                } else if (k === "best_of_5") {
                                  form.setValue("match_rules", {
                                    kind: "best_of_5",
                                    set_target: 6,
                                    no_ad: false,
                                    set_tiebreak_at: 6,
                                  });
                                } else if (k === "single_set") {
                                  form.setValue("match_rules", {
                                    kind: "single_set",
                                    set_target: 6,
                                    no_ad: false,
                                    set_tiebreak_at: 6,
                                  });
                                } else if (k === "pro_set") {
                                  form.setValue("match_rules", {
                                    kind: "pro_set",
                                    target_games: 8,
                                    no_ad: false,
                                  });
                                } else if (k === "first_to_games") {
                                  form.setValue("match_rules", {
                                    kind: "first_to_games",
                                    target_games: 4,
                                    no_ad: false,
                                  });
                                } else if (k === "timed") {
                                  form.setValue("match_rules", {
                                    kind: "timed",
                                    minutes: 45,
                                    no_ad: false,
                                  });
                                }
                              }}
                              className="h-10 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-sm outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200 disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              {MATCH_RULE_KINDS.map((k) => (
                                <option key={k} value={k}>
                                  {copy.match_rule_labels[k]}
                                </option>
                              ))}
                            </select>
                          )}
                        />
                      </div>

                      {(matchRulesKind === "best_of_3" ||
                        matchRulesKind === "best_of_5" ||
                        matchRulesKind === "single_set") && (
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold text-ink-700">
                            {copy.fields.set_target}
                          </label>
                          <input
                            type="number"
                            min={4}
                            max={10}
                            disabled={locked}
                            // eslint-disable-next-line @typescript-eslint/no-explicit-any
                            {...form.register("match_rules.set_target" as any, {
                              valueAsNumber: true,
                              // Keep the tiebreak threshold in sync for long sets:
                              // a set to 10 plays its tiebreak at 10-all, not 6-all.
                              onChange: (e) => {
                                const v = Number(e.target.value);
                                if (Number.isFinite(v)) {
                                  form.setValue(
                                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                    "match_rules.set_tiebreak_at" as any,
                                    Math.max(6, Math.min(Math.round(v), 10)),
                                  );
                                }
                              },
                            })}
                            className="h-9 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-sm outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200"
                          />
                        </div>
                      )}

                      {(matchRulesKind === "pro_set" || matchRulesKind === "first_to_games") && (
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold text-ink-700">
                            {copy.fields.target_games}
                          </label>
                          <input
                            type="number"
                            min={2}
                            max={15}
                            disabled={locked}
                            // eslint-disable-next-line @typescript-eslint/no-explicit-any
                            {...form.register("match_rules.target_games" as any, {
                              valueAsNumber: true,
                            })}
                            className="h-9 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-sm outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200"
                          />
                        </div>
                      )}

                      {matchRulesKind === "timed" && (
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold text-ink-700">
                            {copy.fields.minutes}
                          </label>
                          <input
                            type="number"
                            min={15}
                            max={180}
                            disabled={locked}
                            // eslint-disable-next-line @typescript-eslint/no-explicit-any
                            {...form.register("match_rules.minutes" as any, {
                              valueAsNumber: true,
                            })}
                            className="h-9 w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-sm outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200"
                          />
                        </div>
                      )}

                      <label className="inline-flex items-center gap-2 text-xs text-ink-700">
                        <input
                          type="checkbox"
                          disabled={locked}
                          // eslint-disable-next-line @typescript-eslint/no-explicit-any
                          {...form.register("match_rules.no_ad" as any)}
                        />
                        <span className="inline-flex items-center gap-1">
                          {copy.fields.no_ad}
                          <HelpTooltip term="no_ad" />
                        </span>
                      </label>

                      {matchRulesKind === "best_of_3" && (
                        <label className="inline-flex items-center gap-2 text-xs text-ink-700">
                          <input
                            type="checkbox"
                            disabled={locked}
                            // eslint-disable-next-line @typescript-eslint/no-explicit-any
                            {...form.register("match_rules.super_tiebreak_decider" as any)}
                          />
                          <span className="inline-flex items-center gap-1">
                            {copy.fields.super_tiebreak}
                            <HelpTooltip term="super_tiebreak" />
                          </span>
                        </label>
                      )}
                    </div>
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink-700">
                    {copy.fields.prizes}
                  </label>
                  <textarea
                    {...form.register("prizes_description")}
                    rows={2}
                    className="w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 py-2 text-sm outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200"
                  />
                  <FieldError
                    show={Boolean(form.formState.errors.prizes_description)}
                    text={tForm("text_too_long")}
                  />
                </div>

                {/* Regulations — free-form text + attached PDF/DOC/DOCX document */}
                <div className="rounded-xl border border-ink-100 bg-white p-4">
                  <div className="mb-2 flex items-center gap-2">
                    <FileText className="h-4 w-4 text-grass-600" />
                    <p className="text-xs font-semibold uppercase tracking-wider text-grass-800">
                      {copy.regulations.section}
                    </p>
                  </div>
                  <textarea
                    {...form.register("regulations_text")}
                    rows={4}
                    className="w-full rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 py-2 text-sm outline-none focus:border-grass-400 focus:ring-2 focus:ring-grass-200"
                  />
                  <FieldError
                    show={Boolean(form.formState.errors.regulations_text)}
                    text={tForm("text_too_long")}
                  />
                  <p className="mt-1 text-[11px] text-ink-500">{copy.regulations.text_hint}</p>

                  <p className="mb-1 mt-3 block text-xs font-semibold text-ink-700">
                    {copy.regulations.file_label}
                  </p>
                  <Controller
                    control={form.control}
                    name="regulations_file_url"
                    render={({ field }) => (
                      <div className="flex flex-wrap items-center gap-2">
                        {field.value && (
                          <>
                            <a
                              href={field.value}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-grass-200 bg-grass-50 px-3 text-sm font-medium text-grass-800 transition hover:bg-grass-100"
                            >
                              <FileText className="h-4 w-4" />
                              {copy.regulations.view}
                            </a>
                            <button
                              type="button"
                              onClick={() => {
                                field.onChange(null);
                                setFileError(null);
                              }}
                              className="inline-flex h-9 items-center gap-1 rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-sm font-medium text-ink-700 transition hover:bg-clay-50 hover:text-clay-700"
                            >
                              <Trash2 className="h-4 w-4" />
                              {copy.regulations.remove}
                            </button>
                          </>
                        )}
                        <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[13px] border border-[rgba(20,60,30,0.12)] bg-[#FBFDF9] px-3 text-sm font-medium text-ink-700 transition hover:bg-ink-50">
                          {fileUploading ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Paperclip className="h-4 w-4" />
                          )}
                          {fileUploading ? copy.regulations.uploading : copy.regulations.upload}
                          <input
                            type="file"
                            accept=".pdf,.doc,.docx"
                            className="hidden"
                            disabled={fileUploading}
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              e.target.value = "";
                              if (!file) return;
                              const url = await uploadRegulationsFile(file);
                              if (url) field.onChange(url);
                            }}
                          />
                        </label>
                      </div>
                    )}
                  />
                  <p className="mt-1 text-[11px] text-ink-500">{copy.regulations.file_hint}</p>
                  {fileError && <p className="mt-1 text-xs text-clay-700">{fileError}</p>}
                  {form.formState.errors.regulations_file_url && (
                    <p className="mt-1 text-xs text-clay-700">
                      {form.formState.errors.regulations_file_url.message}
                    </p>
                  )}
                </div>

                {form.watch("format") === "group_playoff" && (
                  <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-ink-100 bg-grass-50/30 p-3">
                    <input
                      type="checkbox"
                      {...form.register("third_place_match")}
                      className="mt-0.5 h-4 w-4 rounded border-ink-300 text-grass-600 focus:ring-grass-200"
                    />
                    <span className="text-xs">
                      <span className="font-semibold text-ink-800">
                        {copy.third_place_match_label}
                      </span>
                      <span className="mt-0.5 block text-ink-600">
                        {copy.third_place_match_hint}
                      </span>
                    </span>
                  </label>
                )}

                <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-ink-100 p-3">
                  <input
                    type="checkbox"
                    {...form.register("hide_organizer")}
                    className="mt-0.5 h-4 w-4 rounded border-ink-300 text-grass-600 focus:ring-grass-200"
                  />
                  <span className="text-xs">
                    <span className="font-semibold text-ink-800">{copy.hide_organizer_label}</span>
                    <span className="mt-0.5 block text-ink-600">{copy.hide_organizer_hint}</span>
                  </span>
                </label>
              </div>
            </div>
          </div>

          {/* Sticky footer — outside the scroll area, always visible. */}
          <div className="shrink-0 border-t border-ink-100 px-6 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {error && (
              <div className="mb-3 rounded-lg border border-clay-200 bg-clay-50 px-3 py-2 text-sm text-clay-800">
                {error}
              </div>
            )}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-10 items-center rounded-lg border border-ink-200 px-4 text-sm font-medium text-ink-700 transition hover:bg-ink-50"
              >
                {copy.cancel}
              </button>
              <button
                type="submit"
                disabled={pending || fileUploading}
                className="inline-flex h-10 items-center gap-2 rounded-[13px] bg-pt-primary px-4 text-sm font-semibold text-white shadow-card transition hover:-translate-y-0.5 disabled:opacity-60"
              >
                {pending && <Loader2 className="h-4 w-4 animate-spin" />}
                {pending ? copy.saving : copy.save}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
