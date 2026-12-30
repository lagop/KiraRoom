"use client";

import { useTranslations } from "@/lib/use-translation";

/** What an address that does not exist shows, in the visitor's language. */
export function NotFoundScreen() {
  const t = useTranslations();
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-8 text-center shadow-sm">
        <h1 className="text-xl font-bold text-gray-900">{t("notFoundPage.title")}</h1>
        <p className="mt-2 text-gray-600">{t("notFoundPage.body")}</p>
        {/* A full load: "/" is the salon's own site on its domain. */}
        <a
          href="/"
          className="mt-6 inline-flex min-h-11 items-center justify-center rounded-lg bg-purple-600 px-5 py-2.5 font-medium text-white hover:bg-purple-700"
        >
          {t("notFoundPage.home")}
        </a>
      </div>
    </div>
  );
}
