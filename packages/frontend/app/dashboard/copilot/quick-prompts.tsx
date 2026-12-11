"use client";

import { CalendarClock, ListTodo, UserRound } from "lucide-react";
import { useTranslations } from "@/lib/use-translation";

/**
 * The questions a professional asks between two clients, one tap each, on
 * the Copilot page (on the phone above all). «Clienta actual» is answered by
 * the get_current_client tool: the appointment going on now, from the clock
 * and the agenda.
 */
export const QUICK_PROMPTS = [
  { key: "next_appointment", icon: CalendarClock },
  { key: "rest_of_today", icon: ListTodo },
  { key: "current_client", icon: UserRound },
] as const;

export function QuickPrompts({ onPick, disabled }: { onPick: (text: string) => void; disabled?: boolean }) {
  const t = useTranslations();
  return (
    <div
      role="group"
      aria-label={t("copilotMobile.quick_label")}
      className="-mx-1 mb-2 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]"
    >
      {QUICK_PROMPTS.map(({ key, icon: Icon }) => (
        <button
          key={key}
          type="button"
          disabled={disabled}
          onClick={() => onPick(t(`copilotMobile.quick.${key}.prompt`))}
          className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border border-violet-200 bg-violet-50 px-4 text-sm font-medium text-violet-800 hover:bg-violet-100 disabled:opacity-50"
        >
          <Icon className="h-4 w-4" aria-hidden />
          {t(`copilotMobile.quick.${key}.label`)}
        </button>
      ))}
    </div>
  );
}
