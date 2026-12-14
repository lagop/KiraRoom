"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Download, ExternalLink, Loader2, MessageCircle, PartyPopper, UserPlus } from "lucide-react";
import apiClient from "@/lib/api";
import { BookingQr } from "@/components/share/BookingQr";
import { qrTargetUrl, shareFileName, whatsappShareUrl, type ShareInfo } from "@/lib/share-page";
import { downloadQrPng } from "@/lib/share-download";
import { useTranslations } from "@/lib/use-translation";
import { TestBookingExplainer, TestBookingForm } from "./TestBookingForm";

const btn =
  "inline-flex items-center justify-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50";
const primary =
  "inline-flex items-center justify-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-700";

/**
 * The wizard's last screen, shown once by OnboardingHost right after step 3
 * is saved in this browser session (completionCardStep): the salon's booking
 * link, three ways to share it, the test booking and the way into the panel.
 * Copying, WhatsApp and the QR record `booking_link_shared` like Compartir.
 */
export function OnboardingCompletionCard({ onClose }: { onClose: () => void }) {
  const t = useTranslations();
  const [info, setInfo] = useState<ShareInfo | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [copied, setCopied] = useState(false);
  const [testOpen, setTestOpen] = useState(false);

  useEffect(() => {
    apiClient
      .getShareInfo()
      .then(setInfo)
      .catch(() => setLoadError(true));
  }, []);

  const shared = (how: "qr_download" | "link_copy" | "link_share") => {
    void apiClient.recordBookingLinkShared(how);
  };

  const copy = async () => {
    if (!info) return;
    shared("link_copy");
    try {
      await navigator.clipboard.writeText(info.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // No clipboard (an old browser or an embedded view): show it to copy by hand.
      try {
        window.prompt(t("onboarding.completion.copyPrompt"), info.url);
      } catch {
        /* nothing else to do: the link is on screen */
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-violet-50/95 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-done-title"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-white p-8 shadow-xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center gap-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-2 flex-1 rounded-full bg-emerald-500" />
          ))}
        </div>
        <div className="mt-6 flex items-start gap-3">
          <span className="inline-flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <PartyPopper className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 id="onboarding-done-title" className="text-2xl font-bold text-gray-900">
              {t("onboarding.completion.title")}
            </h1>
            <p className="mt-1 text-sm text-gray-600">
              {t("onboarding.completion.intro")}
            </p>
          </div>
        </div>

        <section className="mt-6 rounded-xl border border-gray-200 p-4">
          {loadError ? (
            <p className="text-sm text-red-700">
              {t("onboarding.completion.linkError")}
            </p>
          ) : !info ? (
            <div className="flex items-center gap-2 text-sm text-gray-500">
              <Loader2 className="h-4 w-4 animate-spin text-violet-600" /> {t("onboarding.completion.loadingLink")}
            </div>
          ) : (
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              <BookingQr
                url={qrTargetUrl(info.url)}
                className="h-28 w-28 shrink-0 self-center [&>svg]:h-full [&>svg]:w-full"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <input
                    readOnly
                    value={info.url}
                    aria-label={t("onboarding.completion.linkLabel")}
                    className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-800"
                    onFocus={(e) => e.currentTarget.select()}
                  />
                  <a href={info.url} target="_blank" rel="noreferrer" className={btn} title={t("onboarding.completion.openPage")}>
                    <ExternalLink className="h-4 w-4" />
                    <span className="sr-only">{t("onboarding.completion.openPage")}</span>
                  </a>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <button type="button" onClick={copy} className={btn}>
                    {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                    {copied ? t("onboarding.completion.copied") : t("onboarding.completion.copyLink")}
                  </button>
                  <a
                    href={whatsappShareUrl(info.name, info.url, t)}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => shared("link_share")}
                    className={btn}
                  >
                    <MessageCircle className="h-4 w-4" /> {t("onboarding.completion.whatsapp")}
                  </a>
                  <button
                    type="button"
                    className={btn}
                    onClick={() => {
                      shared("qr_download");
                      void downloadQrPng(qrTargetUrl(info.url), shareFileName(info.slug, "qr", "png"));
                    }}
                  >
                    <Download className="h-4 w-4" /> {t("onboarding.completion.downloadQr")}
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>

        <section className="mt-4 rounded-xl border border-gray-200 p-4">
          {testOpen ? (
            <>
              <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900">
                <UserPlus className="h-4 w-4 text-violet-600" /> {t("onboarding.completion.testTitle")}
              </h2>
              <p className="mt-1 mb-3 text-xs text-gray-500">
                <TestBookingExplainer />
              </p>
              <TestBookingForm showExplainer={false} />
            </>
          ) : (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-gray-600">
                {t("onboarding.completion.testPrompt")}
              </p>
              <button type="button" className={`${btn} shrink-0`} onClick={() => setTestOpen(true)}>
                <UserPlus className="h-4 w-4" /> {t("onboarding.completion.testButton")}
              </button>
            </div>
          )}
        </section>

        <div className="mt-6 flex flex-col-reverse gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-gray-500">
            {t("onboarding.completion.shareHint")}
          </p>
          <button type="button" onClick={onClose} className={primary} autoFocus>
            {t("onboarding.completion.goToPanel")}
          </button>
        </div>
      </div>
    </div>
  );
}
