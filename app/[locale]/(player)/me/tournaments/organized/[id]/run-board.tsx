"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { RUN_STEPS, type RunStep } from "@/lib/tournaments/run-steps";

const quiet =
  "inline-flex h-10 items-center gap-1.5 rounded-[13px] border border-ink-200 bg-white px-4 text-sm font-semibold text-ink-700 transition hover:bg-ink-50";

const GoContext = createContext<(step: RunStep) => void>(() => undefined);

/** Opens another step from inside a panel («Добавить участников», «Итоги»). */
export function StepButton({
  step,
  className,
  children,
}: {
  step: RunStep;
  className?: string;
  children: ReactNode;
}) {
  const go = useContext(GoContext);
  return (
    <button
      type="button"
      onClick={() => go(step)}
      className={cn(
        "inline-flex h-10 items-center gap-1.5 rounded-[13px] bg-pt-primary px-4 text-sm font-semibold text-white transition hover:-translate-y-0.5",
        className,
      )}
    >
      {children}
    </button>
  );
}

/**
 * The steps of running a tournament. The current one comes from the server;
 * the organizer can open any other. When the tournament moves on (`phase`),
 * the board follows; otherwise it stays on the opened step, so approving the
 * last application does not throw the organizer onto another screen.
 */
export function RunBoard({
  current,
  phase,
  initialStep,
  labels,
  hints,
  badges,
  panels,
}: {
  current: RunStep;
  phase: string;
  initialStep: RunStep | null;
  labels: Record<RunStep, string>;
  hints: Record<RunStep, string>;
  /** Numbers next to a step: applications to sort out, matches to score. */
  badges: Partial<Record<RunStep, number>>;
  panels: Record<RunStep, ReactNode>;
}) {
  const t = useTranslations("tournamentManage.run");
  const [open, setOpen] = useState({ step: initialStep ?? current, phase });
  const step = open.phase === phase ? open.step : current;
  if (open.phase !== phase) setOpen({ step: current, phase });

  const go = (next: RunStep) => {
    setOpen({ step: next, phase });
    document.getElementById("run-board")?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const currentIndex = RUN_STEPS.indexOf(current);
  const following = RUN_STEPS[RUN_STEPS.indexOf(step) + 1];

  return (
    <GoContext.Provider value={go}>
      <section id="run-board" className="scroll-mt-24 space-y-4" aria-label={t("title")}>
        <div
          role="tablist"
          aria-label={t("title")}
          className="grid grid-cols-5 gap-1 rounded-2xl border border-ink-100 bg-white p-1.5 shadow-card"
        >
          {RUN_STEPS.map((s, i) => {
            const selected = s === step;
            const done = i < currentIndex;
            const badge = badges[s] ?? 0;
            return (
              <button
                key={s}
                type="button"
                role="tab"
                id={`run-tab-${s}`}
                aria-selected={selected}
                aria-controls={`run-panel-${s}`}
                aria-current={s === current ? "step" : undefined}
                onClick={() => go(s)}
                className={cn(
                  "relative flex min-w-0 flex-col items-center gap-1 rounded-xl px-0.5 py-2 text-[11px] font-semibold leading-tight transition sm:text-xs",
                  selected ? "bg-grass-50 text-grass-900" : "text-ink-600 hover:bg-ink-50",
                )}
              >
                <span
                  className={cn(
                    "grid h-6 w-6 place-items-center rounded-full text-[11px] font-bold tabular-nums",
                    s === current
                      ? "bg-grass-700 text-white"
                      : done
                        ? "bg-grass-100 text-grass-800"
                        : "bg-ink-100 text-ink-500",
                  )}
                >
                  {done ? <Check className="h-3.5 w-3.5" aria-hidden /> : i + 1}
                </span>
                {labels[s]}
                {badge > 0 && (
                  <span className="absolute right-1 top-1 min-w-[18px] rounded-full bg-clay-600 px-1 text-center text-[10px] font-bold tabular-nums leading-[18px] text-white">
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {RUN_STEPS.map((s) => (
          <div
            key={s}
            role="tabpanel"
            id={`run-panel-${s}`}
            aria-labelledby={`run-tab-${s}`}
            hidden={s !== step}
            className="space-y-4"
          >
            <p className="px-1 text-sm text-ink-700">{hints[s]}</p>
            {panels[s]}
          </div>
        ))}

        {RUN_STEPS.indexOf(step) < currentIndex ? (
          <StepButton step={current}>
            {t("to_current", { step: labels[current] })}
            <ArrowRight className="h-4 w-4" />
          </StepButton>
        ) : step !== current ? (
          // Looking ahead: the step's own button stays the main one.
          <button type="button" onClick={() => go(current)} className={quiet}>
            <ArrowLeft className="h-4 w-4" />
            {t("to_current", { step: labels[current] })}
          </button>
        ) : (
          following && (
            <button type="button" onClick={() => go(following)} className={quiet}>
              {t("next_step", { step: labels[following] })}
              <ArrowRight className="h-4 w-4" />
            </button>
          )
        )}
      </section>
    </GoContext.Provider>
  );
}
