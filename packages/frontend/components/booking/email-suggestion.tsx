"use client";

import { useEffect, useState } from "react";
import { suggestEmail } from "@/lib/email-typo";
import { useTranslations } from "@/lib/use-translation";

/**
 * "¿Querías decir ana@gmail.com?" under the email of a booking. She may take
 * it or leave it: it never stops the booking. It waits until she pauses, not
 * to correct "gmail.co" on its way to "gmail.com".
 */
export function EmailSuggestion({ value, onAccept }: { value: string; onAccept: (email: string) => void }) {
  const t = useTranslations();
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), 700);
    return () => clearTimeout(timer);
  }, [value]);

  const suggestion = settled === value ? suggestEmail(value) : null;
  return (
    <div aria-live="polite">
      {suggestion && (
        <p className="mt-1 text-sm text-amber-800">
          {t("bookingPublic.email_did_you_mean")}{" "}
          <button
            type="button"
            data-test="email-suggestion"
            onClick={() => onAccept(suggestion)}
            className="break-all font-medium underline"
          >
            {suggestion}
          </button>
          ?
        </p>
      )}
    </div>
  );
}
