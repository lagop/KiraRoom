"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Download, Loader2, ShieldCheck, UserX } from "lucide-react";
import apiClient from "@/lib/api";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/use-toast";
import { useTranslations } from "@/lib/use-translation";
import { RichText, bold } from "@/components/rich-text";

/** The name the server gives an anonymised client (client-anonymize.ts). */
const ANONYMIZED = { firstName: "Clienta", lastName: "anonimizada" };

function fileSlug(text: string) {
  return (
    text
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "clienta"
  );
}

/**
 * The client's data-protection rights, in her file (owner / admin only):
 * a copy of everything the salon holds about her, and erasure.
 */
export function ClientGdprCard({
  clientId,
  firstName,
  lastName,
  email,
  phone,
}: {
  clientId: string;
  firstName: string;
  lastName: string;
  email?: string | null;
  phone?: string | null;
}) {
  const { toast } = useToast();
  const t = useTranslations();
  const qc = useQueryClient();
  const [downloading, setDownloading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [anonymizing, setAnonymizing] = useState(false);
  const anonymized =
    firstName === ANONYMIZED.firstName && lastName === ANONYMIZED.lastName && !email && !phone;

  async function download() {
    setDownloading(true);
    try {
      const doc = await apiClient.exportClientData(clientId);
      const blob = new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `datos-${fileSlug(`${firstName} ${lastName}`)}-${String(doc.generatedAt).slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast({ title: t("clients.gdpr.downloaded"), description: t("clients.gdpr.downloadedHint") });
    } catch (err: any) {
      toast({ title: t("clients.gdpr.downloadFailed"), description: err?.message, variant: "destructive" });
    } finally {
      setDownloading(false);
    }
  }

  async function anonymize() {
    setAnonymizing(true);
    try {
      await apiClient.anonymizeClient(clientId);
      setConfirming(false);
      toast({ title: t("clients.gdpr.anonymized"), description: t("clients.gdpr.anonymizedHint") });
      qc.invalidateQueries({ queryKey: ["clients"] });
      qc.invalidateQueries({ queryKey: ["rebooking"] });
    } catch (err: any) {
      setConfirming(false);
      toast({ title: t("clients.gdpr.anonymizeFailed"), description: err?.message, variant: "destructive" });
    } finally {
      setAnonymizing(false);
    }
  }

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
      <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900">
        <ShieldCheck className="h-4 w-4 text-purple-600" /> {t("clients.gdpr.title")}
      </h2>
      <p className="mt-2 text-sm text-gray-600">
        {anonymized
          ? t("clients.gdpr.alreadyAnonymized")
          : t("clients.gdpr.intro")}
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <button
          type="button"
          disabled={downloading}
          onClick={download}
          className="inline-flex items-center gap-2 rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          {downloading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
          {t("clients.gdpr.download")}
        </button>
        {!anonymized && (
          <button
            type="button"
            disabled={anonymizing}
            onClick={() => setConfirming(true)}
            className="inline-flex items-center gap-2 rounded-md border border-red-300 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
          >
            <UserX className="h-3 w-3" />
            {t("clients.gdpr.anonymize")}
          </button>
        )}
      </div>

      <ConfirmDialog
        open={confirming}
        title={t("clients.gdpr.confirmTitle", { firstName, lastName })}
        description={
          <div className="space-y-2">
            <p>
              <RichText text={t("clients.gdpr.erased")} marks={bold} />
            </p>
            <p>
              <RichText text={t("clients.gdpr.kept")} marks={bold} />
            </p>
            <p>{t("clients.gdpr.cannotUndo")}</p>
          </div>
        }
        confirmLabel={t("clients.gdpr.confirm")}
        destructive
        loading={anonymizing}
        onCancel={() => setConfirming(false)}
        onConfirm={anonymize}
      />
    </section>
  );
}
