"use client";

import { TimeOffManager } from "@/components/time-off/TimeOffManager";
import { useTranslations } from "@/lib/use-translation";

/**
 * A professional's own time off: what the salon recorded for them and what
 * they asked for, with the answer. What they ask for here is a request: it
 * blocks nothing until the owner or a manager approves it.
 */
export default function MyTimeOffPage() {
  const t = useTranslations();
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">{t("nav.my_time_off")}</h1>
        <p className="text-gray-500 mt-1">
          {t("timeOff.mine.intro")}
        </p>
      </div>
      <div className="rounded-xl border border-gray-200 bg-white p-6">
        <TimeOffManager professionalId={null} self />
      </div>
    </div>
  );
}
