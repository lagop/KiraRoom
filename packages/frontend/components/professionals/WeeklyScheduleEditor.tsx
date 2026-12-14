"use client";

import React from "react";
import { Copy, Plus, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTranslations } from "@/lib/use-translation";
import {
  MAX_SHIFTS_PER_DAY,
  weekDays,
  addShift,
  copyMondayToWeekdays,
  removeShift,
  scheduleProblems,
  toggleDay,
  updateShift,
  type WeeklySchedule,
} from "@/lib/weekly-schedule";

interface WeeklyScheduleEditorProps {
  value: WeeklySchedule;
  onChange: (next: WeeklySchedule) => void;
  disabled?: boolean;
  className?: string;
  /** Whose week it is: only the wording changes. A professional's by default. */
  variant?: "professional" | "salon";
  /** Replaces the whole-week problem (no day on) with the caller's own words. */
  weekProblem?: string | null;
  /** Tighter rows, "Añadir tramo" beside the last shift: for the onboarding overlay. */
  compact?: boolean;
}

// Catalogue keys (messages/*.json): only the wording changes with the variant.
const COPY = {
  professional: {
    hint: "professionals.weeklyEditor.professional.hint",
    on: "professionals.weeklyEditor.professional.on",
    off: "professionals.weeklyEditor.professional.off",
    offLabel: "professionals.weeklyEditor.professional.offLabel",
  },
  salon: {
    hint: "professionals.weeklyEditor.salon.hint",
    on: "professionals.weeklyEditor.salon.on",
    off: "professionals.weeklyEditor.salon.off",
    offLabel: "professionals.weeklyEditor.salon.offLabel",
  },
} as const;

/**
 * A week of shifts: per day, whether it is on and in which shifts. A split
 * day (jornada partida, 10:00–14:00 and 17:00–20:00) is two shifts. Used for
 * a professional's schedule and for the salon's own opening hours (settings).
 *
 * Problems are shown next to the day they are on as they happen; the parent
 * runs `hasProblems` from lib/weekly-schedule before saving, and the server
 * refuses the same things again.
 */
export function WeeklyScheduleEditor({
  value,
  onChange,
  disabled,
  className,
  variant = "professional",
  weekProblem,
  compact = false,
}: WeeklyScheduleEditorProps) {
  const t = useTranslations();
  const problems = scheduleProblems(value, t);
  const copy = COPY[variant];
  const wholeWeekProblem = problems.week && weekProblem !== undefined ? weekProblem : problems.week;

  return (
    <div className={cn("space-y-3", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-gray-500">
          {t(copy.hint)}
        </p>
        <button
          type="button"
          onClick={() => onChange(copyMondayToWeekdays(value))}
          disabled={disabled}
          className="inline-flex items-center gap-1.5 rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          <Copy className="h-4 w-4" aria-hidden="true" />
          {t("professionals.weeklyEditor.copyMonday")}
        </button>
      </div>

      <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
        {weekDays(t).map(({ key, label }) => {
          const day = value[key];
          const problem = problems.days[key];
          const switchId = variant === "salon" ? `salon-open-${key}` : `works-${key}`;
          const canAdd = day.shifts.length < MAX_SHIFTS_PER_DAY;
          const addButton = (
            <button
              type="button"
              onClick={() => onChange(addShift(value, key))}
              disabled={disabled}
              className="inline-flex items-center gap-1 text-sm font-medium text-indigo-600 hover:text-indigo-800 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t("professionals.weeklyEditor.addShift")}
            </button>
          );
          return (
            <li
              key={key}
              className={cn("flex flex-col sm:flex-row sm:items-start", compact ? "gap-1.5 px-3 py-2" : "gap-2 p-3")}
            >
              <div className={cn("flex shrink-0 items-center gap-3 pt-1", compact ? "w-32" : "w-40")}>
                <button
                  id={switchId}
                  type="button"
                  role="switch"
                  aria-checked={day.works}
                  aria-label={t(day.works ? copy.on : copy.off, { day: label })}
                  onClick={() => onChange(toggleDay(value, key))}
                  disabled={disabled}
                  className={cn(
                    "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50",
                    day.works ? "bg-indigo-600" : "bg-gray-300",
                  )}
                >
                  <span
                    className={cn(
                      "inline-block h-4 w-4 rounded-full bg-white shadow transition-transform",
                      day.works ? "translate-x-4" : "translate-x-0.5",
                    )}
                  />
                </button>
                <label htmlFor={switchId} className="text-sm font-medium text-gray-900">
                  {label}
                </label>
              </div>

              <div className={cn("flex-1", compact ? "space-y-1.5" : "space-y-2")}>
                {!day.works ? (
                  <p className="pt-1 text-sm text-gray-400">{t(copy.offLabel)}</p>
                ) : (
                  <>
                    {day.shifts.map((shift, index) => (
                      <div key={index} className="flex flex-wrap items-center gap-2">
                        <input
                          type="time"
                          aria-label={t("professionals.weeklyEditor.shiftStart", { day: label, n: index + 1 })}
                          value={shift.start}
                          onChange={(e) => onChange(updateShift(value, key, index, { start: e.target.value }))}
                          disabled={disabled}
                          className={cn(
                            "rounded-md border px-2 py-1 text-sm",
                            problem ? "border-red-400" : "border-gray-300",
                          )}
                        />
                        <span className="text-gray-400">–</span>
                        <input
                          type="time"
                          aria-label={t("professionals.weeklyEditor.shiftEnd", { day: label, n: index + 1 })}
                          value={shift.end}
                          onChange={(e) => onChange(updateShift(value, key, index, { end: e.target.value }))}
                          disabled={disabled}
                          className={cn(
                            "rounded-md border px-2 py-1 text-sm",
                            problem ? "border-red-400" : "border-gray-300",
                          )}
                        />
                        <button
                          type="button"
                          onClick={() => onChange(removeShift(value, key, index))}
                          disabled={disabled}
                          aria-label={t("professionals.weeklyEditor.removeShift", { n: index + 1, day: label.toLowerCase() })}
                          className="rounded-md p-1.5 text-gray-400 hover:bg-gray-100 hover:text-red-600 disabled:opacity-50"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                        {compact && index === day.shifts.length - 1 && canAdd && addButton}
                      </div>
                    ))}
                    {(!compact || day.shifts.length === 0) && canAdd && addButton}
                    {problem && (
                      <p role="alert" className="text-sm text-red-600">
                        {problem}
                      </p>
                    )}
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {wholeWeekProblem && (
        <p role="alert" className="text-sm text-red-600">
          {wholeWeekProblem}
        </p>
      )}
    </div>
  );
}
