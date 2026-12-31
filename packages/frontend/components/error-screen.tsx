"use client";

import { useEffect } from "react";
import { reportError } from "@/lib/report-error";
import { shouldReloadForNewVersion } from "@/lib/stale-version";
import { useTranslations } from "@/lib/use-translation";

/**
 * What is shown instead of a page that broke, in place of Next's
 * "Application error" in English; and we are told. Loading the page again
 * is what helps, also when it broke because a new version came out.
 */
export function ErrorScreen({ error, home }: { error: Error & { digest?: string }; home: string }) {
  const t = useTranslations();
  useEffect(() => {
    if (shouldReloadForNewVersion(error)) {
      window.location.reload();
      return;
    }
    console.error(error);
    reportError("render", error);
  }, [error]);

  return (
    <div role="alert" className="flex min-h-[60vh] items-center justify-center px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-8 text-center shadow-sm">
        <h1 className="text-xl font-bold text-gray-900">{t("errorScreen.title")}</h1>
        <p className="mt-2 text-gray-600">{t("errorScreen.body")}</p>
        <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="min-h-11 rounded-lg bg-purple-600 px-5 py-2.5 font-medium text-white hover:bg-purple-700"
          >
            {t("errorScreen.reload")}
          </button>
          {/* A full load, not a link: what broke may be the app itself. */}
          <a
            href={home}
            className="flex min-h-11 items-center justify-center rounded-lg border border-gray-300 px-5 py-2.5 font-medium text-gray-700 hover:bg-gray-50"
          >
            {t("errorScreen.home")}
          </a>
        </div>
      </div>
    </div>
  );
}
