"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Check, AlertCircle, MailX } from "lucide-react";
import { publicPageText as t } from "@/lib/translate";

const API =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

/**
 * The page the unsubscribe link of KiraRoom's tips to salon owners opens
 * (the day-2 onboarding reminder, audit 7 D17).
 *
 * Opening it does not unsubscribe: mail scanners follow links, so only the
 * button does (POST). The same POST is what a mail client's own
 * "unsubscribe" button sends (RFC 8058).
 */
export default function TipsUnsubscribePage() {
  const params = useParams<{ token: string }>();
  const token = params?.token as string;
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<"invalid" | "generic" | null>(null);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const url = `${API}/public/email/tips-unsubscribe/${encodeURIComponent(token)}`;

  useEffect(() => {
    fetch(url)
      .then(async (r) => {
        if (r.status === 404) throw new Error("invalid");
        if (!r.ok) throw new Error("generic");
        return r.json();
      })
      .then((data: { unsubscribed: boolean }) => {
        if (data.unsubscribed) setDone(true);
        setLoaded(true);
      })
      .catch((err) => setError(err.message === "invalid" ? "invalid" : "generic"));
  }, [url]);

  async function unsubscribe() {
    setSending(true);
    try {
      const res = await fetch(url, { method: "POST" });
      if (!res.ok) throw new Error(res.status === 404 ? "invalid" : "generic");
      setDone(true);
    } catch (err) {
      setError((err as Error).message === "invalid" ? "invalid" : "generic");
    } finally {
      setSending(false);
    }
  }

  const shell = (children: React.ReactNode) => (
    <div className="min-h-screen flex items-center justify-center p-6 bg-gray-50">
      <div className="bg-white rounded-xl p-8 shadow max-w-md w-full text-center space-y-4">{children}</div>
    </div>
  );

  if (error) {
    return shell(
      <>
        <AlertCircle className="w-10 h-10 text-red-500 mx-auto" />
        <h1 className="font-semibold">
          {error === "invalid" ? t("publicPages.common.invalidLink") : t("publicPages.common.somethingFailed")}
        </h1>
        <p className="text-sm text-gray-500">
          {error === "invalid" ? t("publicPages.tipsUnsubscribe.invalidHelp") : t("publicPages.common.tryAgainSoon")}
        </p>
      </>,
    );
  }

  if (!loaded && !done) {
    return shell(<p className="text-sm text-gray-500">{t("publicPages.common.loading")}</p>);
  }

  if (done) {
    return shell(
      <>
        <Check className="w-12 h-12 text-green-600 mx-auto" />
        <h1 className="text-xl font-semibold">{t("publicPages.tipsUnsubscribe.doneTitle")}</h1>
        <p className="text-sm text-gray-600">{t("publicPages.tipsUnsubscribe.doneBody")}</p>
      </>,
    );
  }

  return shell(
    <>
      <MailX className="w-10 h-10 text-gray-500 mx-auto" />
      <h1 className="text-xl font-semibold">{t("publicPages.tipsUnsubscribe.askTitle")}</h1>
      <p className="text-sm text-gray-600">{t("publicPages.tipsUnsubscribe.askBody")}</p>
      <button
        type="button"
        onClick={unsubscribe}
        disabled={sending}
        className="w-full rounded-lg bg-gray-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-60"
      >
        {sending ? t("publicPages.common.oneMoment") : t("publicPages.unsubscribe.button")}
      </button>
    </>,
  );
}
