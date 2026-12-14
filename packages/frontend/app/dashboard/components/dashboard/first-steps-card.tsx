"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarCheck,
  Check,
  CheckCircle2,
  Copy,
  Download,
  MessageCircle,
  PartyPopper,
  Share2,
  Upload,
  X,
} from "lucide-react";
import apiClient from "@/lib/api";
import { getCurrentUser } from "@/lib/utils";
import { isManager } from "@/lib/dashboard-nav";
import { useTranslations } from "@/lib/use-translation";
import { useTenantContext } from "@/hooks/useFeatureAccess";
import { isReadOnlyStatus } from "@/lib/plan-context";
import { qrTargetUrl, shareFileName, whatsappShareUrl, type ShareInfo } from "@/lib/share-page";
import { downloadQrPng } from "@/lib/share-download";
import {
  FIRST_STEP_KEYS,
  firstStepsAllDoneKey,
  firstStepsDismissKey,
  firstStepsProgress,
  firstStepsView,
  type FirstStepKey,
} from "@/lib/first-steps";
import { ONBOARDING_QUERY_KEY, useOnboardingState } from "../../_components/onboarding/useOnboardingState";

function readFlag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}
function writeFlag(key: string): void {
  try {
    window.localStorage.setItem(key, "1");
  } catch {
    // Private mode or blocked storage: only for this visit.
  }
}

const btn =
  "inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50";
const primary =
  "inline-flex items-center gap-1.5 rounded-lg bg-violet-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-violet-800";

/**
 * «Primeros pasos» on the home (lib/first-steps.ts has the rules): share the
 * booking link, make a test booking, import the clients. Owner and admins,
 * while the salon is new; hidden with its button (per salon, this browser);
 * «¡Todo listo!» once when the three are done.
 */
export function FirstStepsCard() {
  const t = useTranslations();
  const qc = useQueryClient();
  const ctx = useTenantContext();
  // Role, salon and the browser's flags: read after mount (no localStorage on the server).
  const [me, setMe] = useState<{ role: string | null; tenantId: string | null } | undefined>(undefined);
  const [dismissed, setDismissed] = useState(true);
  // Read once: the «¡Todo listo!» shown now stays until the page is left.
  const [allDoneSeen, setAllDoneSeen] = useState(true);
  useEffect(() => {
    const user = getCurrentUser();
    const tenantId = user?.tenantId ?? null;
    setMe({ role: user?.role ?? null, tenantId });
    setDismissed(readFlag(firstStepsDismissKey(tenantId)));
    setAllDoneSeen(readFlag(firstStepsAllDoneKey(tenantId)));
  }, []);
  const enabled = isManager(me?.role) && !dismissed;

  const state = useOnboardingState({ enabled });
  const home = useQuery({
    queryKey: ["onboarding", "home"],
    queryFn: () => apiClient.getOnboardingHome(),
    enabled,
    staleTime: 60_000,
  });

  const view = firstStepsView({
    role: me?.role,
    readOnly: ctx.confirmed && isReadOnlyStatus(ctx.subscriptionStatus),
    state: state.data,
    home: home.data,
    dismissed,
    allDoneSeen,
    now: new Date(),
  });

  // «¡Todo listo!» is shown once: remembered as soon as it is on screen.
  useEffect(() => {
    if (view === "all_done" && me) writeFlag(firstStepsAllDoneKey(me.tenantId));
  }, [view, me]);

  // The booking link, for the first step's buttons.
  const [info, setInfo] = useState<ShareInfo | null>(null);
  const [linkError, setLinkError] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (view !== "steps" || info) return;
    let live = true;
    apiClient
      .getShareInfo()
      .then((i) => live && setInfo(i))
      .catch(() => live && setLinkError(true));
    return () => {
      live = false;
    };
  }, [view, info]);

  if (view === "hidden" || !me) return null;

  const hide = () => {
    writeFlag(firstStepsDismissKey(me.tenantId));
    setDismissed(true);
  };

  if (view === "all_done") {
    return (
      <section className="flex items-start justify-between gap-4 rounded-xl border border-emerald-200 bg-emerald-50 p-5">
        <div className="flex items-start gap-3">
          <PartyPopper className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" aria-hidden="true" />
          <div>
            <h2 className="text-base font-semibold text-emerald-900">{t("firstSteps.all_done_title")}</h2>
            <p className="mt-0.5 text-sm text-emerald-800">{t("firstSteps.all_done_body")}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={hide}
          className="rounded p-1 text-emerald-700 opacity-70 hover:opacity-100"
          aria-label={t("firstSteps.close")}
          title={t("firstSteps.close")}
        >
          <X className="h-4 w-4" />
        </button>
      </section>
    );
  }

  const progress = firstStepsProgress(state.data!, home.data!);
  const doneCount = FIRST_STEP_KEYS.filter((k) => progress[k]).length;

  // Taken from here as from Compartir: the step is done (booking_link_shared).
  const shared = (how: "qr_download" | "link_copy" | "link_share") => {
    void apiClient
      .recordBookingLinkShared(how)
      .then(() => qc.invalidateQueries({ queryKey: ONBOARDING_QUERY_KEY }));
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
        window.prompt(t("firstSteps.copy"), info.url);
      } catch {
        /* nothing else to do: the link is on Compartir */
      }
    }
  };

  const steps: Array<{ key: FirstStepKey; icon: typeof Share2; title: string; desc: string; actions: ReactNode }> = [
    {
      key: "share_link",
      icon: Share2,
      title: t("firstSteps.share_title"),
      desc: t("firstSteps.share_desc"),
      actions: linkError ? (
        <Link href="/dashboard/compartir" className="text-xs text-violet-700 hover:underline">
          {t("firstSteps.link_error")}
        </Link>
      ) : (
        <>
          <button type="button" onClick={copy} disabled={!info} className={primary}>
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copied ? t("firstSteps.copied") : t("firstSteps.copy")}
          </button>
          {info ? (
            <a
              href={whatsappShareUrl(info.name, info.url, t)}
              target="_blank"
              rel="noreferrer"
              onClick={() => shared("link_share")}
              className={btn}
            >
              <MessageCircle className="h-4 w-4" /> {t("firstSteps.whatsapp")}
            </a>
          ) : (
            <span className={`${btn} opacity-50`}>
              <MessageCircle className="h-4 w-4" /> {t("firstSteps.whatsapp")}
            </span>
          )}
          <button
            type="button"
            disabled={!info}
            className={btn}
            onClick={() => {
              if (!info) return;
              shared("qr_download");
              void downloadQrPng(qrTargetUrl(info.url), shareFileName(info.slug, "qr", "png"));
            }}
          >
            <Download className="h-4 w-4" /> {t("firstSteps.qr")}
          </button>
        </>
      ),
    },
    {
      key: "test_booking",
      icon: CalendarCheck,
      title: t("firstSteps.test_title"),
      desc: t("firstSteps.test_desc"),
      actions: (
        <Link href="/dashboard/onboarding" className={btn}>
          {t("firstSteps.test_cta")}
        </Link>
      ),
    },
    {
      key: "import_clients",
      icon: Upload,
      title: t("firstSteps.import_title"),
      desc: t("firstSteps.import_desc"),
      actions: (
        <Link href="/dashboard/clients/import" className={btn}>
          {t("firstSteps.import_cta")}
        </Link>
      ),
    },
  ];

  return (
    <section className="rounded-xl border border-violet-200 bg-gradient-to-br from-violet-50 to-white p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">{t("firstSteps.title")}</h2>
          <p className="mt-0.5 text-sm text-gray-600">
            {t("firstSteps.subtitle")}{" "}
            <span className="font-medium text-violet-700">{t("firstSteps.progress", { done: doneCount })}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={hide}
          className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-gray-500 hover:bg-gray-100 hover:text-gray-700"
          title={t("firstSteps.dismiss")}
        >
          <X className="h-3.5 w-3.5" /> {t("firstSteps.dismiss")}
        </button>
      </div>
      <ol className="mt-4 grid gap-4 md:grid-cols-3">
        {steps.map((step, i) => {
          const done = progress[step.key];
          const Icon = step.icon;
          return (
            <li
              key={step.key}
              className={`flex flex-col gap-3 rounded-lg border bg-white p-4 ${
                done ? "border-emerald-200" : "border-gray-200"
              }`}
            >
              <div className="flex items-start gap-3">
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                    done ? "bg-emerald-100 text-emerald-700" : "bg-violet-100 text-violet-700"
                  }`}
                  aria-hidden="true"
                >
                  {done ? <CheckCircle2 className="h-5 w-5" /> : <Icon className="h-5 w-5" />}
                </span>
                <div>
                  <h3 className={`font-semibold ${done ? "text-gray-500" : "text-gray-900"}`}>
                    <span className="sr-only">{i + 1}. </span>
                    {step.title}
                  </h3>
                  {done ? (
                    <p className="mt-0.5 text-sm font-medium text-emerald-700">{t("firstSteps.done")}</p>
                  ) : (
                    <p className="mt-0.5 text-sm text-gray-600">{step.desc}</p>
                  )}
                </div>
              </div>
              <div className="mt-auto flex flex-wrap gap-2">{step.actions}</div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
