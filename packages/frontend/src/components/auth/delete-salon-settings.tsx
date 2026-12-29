"use client";

import { useEffect, useState } from "react";
import { Download, Loader2, Trash2 } from "lucide-react";
import apiClient, { SalonDeletionStatus, SalonExportKind } from "@/lib/api";
import { getCurrentUser } from "@/lib/utils";
import { ConfirmDialog } from "@/src/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/use-toast";
import { useTranslations } from "@/lib/use-translation";
import { useSalonDateLocale } from "@/lib/salon-money";
import { DEFAULT_LOCALE } from "@/lib/date-format";

const input =
  "w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500";
const secondary =
  "inline-flex items-center gap-2 px-3 py-2 border border-gray-300 rounded-lg text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50";
const danger = "px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50";

const EXPORTS: Array<{ kind: SalonExportKind; label: string }> = [
  { kind: "clients", label: "deleteSalon.exports.clients" },
  { kind: "appointments", label: "deleteSalon.exports.appointments" },
  { kind: "payments", label: "deleteSalon.exports.payments" },
  { kind: "services", label: "deleteSalon.exports.services" },
  { kind: "professionals", label: "deleteSalon.exports.professionals" },
  { kind: "gift-cards", label: "deleteSalon.exports.giftCards" },
];

const longDate = (iso: string | null, locale: string = DEFAULT_LOCALE, timeZone?: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric", timeZone: timeZone || undefined })
    : "";

function saveFile(blob: Blob, filename: string) {
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

/**
 * "Borrar mi salón" (owner only, audit 7 D7). The exports first; then the
 * password (and the 2FA code): the salon goes read-only now, with 30 days
 * to export, and its personal data is anonymised 30 days after. Nothing more
 * is charged. While it is pending the owner can cancel it.
 */
export function DeleteSalonSettings() {
  const t = useTranslations();
  const dateLocale = useSalonDateLocale();
  const { toast } = useToast();
  const [isOwner, setIsOwner] = useState(false);
  const [status, setStatus] = useState<SalonDeletionStatus | null>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState<SalonExportKind | null>(null);
  const [confirming, setConfirming] = useState<"request" | "cancel" | null>(null);

  // Read after mount: the token is in localStorage (render-time-user.spec).
  useEffect(() => {
    const owner = getCurrentUser()?.role === "owner";
    setIsOwner(owner);
    if (!owner) return;
    apiClient
      .getSalonDeletion()
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);

  if (!isOwner || !status) return null;

  const download = async (kind: SalonExportKind) => {
    setDownloading(kind);
    try {
      const { blob, filename } = await apiClient.downloadSalonExport(kind);
      saveFile(blob, filename);
    } catch (err) {
      toast({
        title: t("deleteSalon.downloadFailed"),
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
    } finally {
      setDownloading(null);
    }
  };

  const askToConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      setError(t("deleteSalon.passwordMissing"));
      return;
    }
    if (status.twoFactorRequired && !code.trim()) {
      setError(t("deleteSalon.codeMissing"));
      return;
    }
    setError("");
    setConfirming("request");
  };

  const requestDeletion = async () => {
    setBusy(true);
    try {
      const next = await apiClient.requestSalonDeletion(password, code.trim() || undefined);
      setStatus(next);
      setPassword("");
      setCode("");
      setConfirming(null);
      toast({ title: t("deleteSalon.requested"), description: t("deleteSalon.requestedBody") });
    } catch (err) {
      setConfirming(null);
      setError(err instanceof Error && err.message ? err.message : t("deleteSalon.requestFailed"));
    } finally {
      setBusy(false);
    }
  };

  const cancelDeletion = async () => {
    setBusy(true);
    try {
      setStatus(await apiClient.cancelSalonDeletion());
      setConfirming(null);
      toast({ title: t("deleteSalon.cancelled"), description: t("deleteSalon.cancelledBody") });
    } catch (err) {
      setConfirming(null);
      toast({
        title: t("deleteSalon.cancelFailed"),
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="bg-white rounded-xl border border-red-200 p-6 max-w-2xl space-y-4">
      <div className="flex items-start gap-3">
        <Trash2 className="w-6 h-6 text-red-500 shrink-0" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-gray-900">{t("deleteSalon.title")}</h2>
          <p className="text-sm text-gray-600">
            {t("deleteSalon.intro")}
          </p>
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium text-gray-900">{t("deleteSalon.exportFirst")}</p>
        <div className="flex flex-wrap gap-2">
          {EXPORTS.map(({ kind, label }) => (
            <button key={kind} type="button" className={secondary} disabled={downloading !== null} onClick={() => download(kind)}>
              {downloading === kind ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <Download className="w-4 h-4" aria-hidden />}
              {t("deleteSalon.exportButton", { label: t(label) })}
            </button>
          ))}
        </div>
      </div>

      {status.pending ? (
        <div className="rounded-lg bg-red-50 border border-red-200 p-4 space-y-3">
          <p className="text-sm text-red-800">
            {t("deleteSalon.pending", { exportUntil: longDate(status.exportUntil, dateLocale, status.timezone), anonymizeOn: longDate(status.anonymizeOn, dateLocale, status.timezone) })}
          </p>
          <button type="button" className={secondary} disabled={busy} onClick={() => setConfirming("cancel")}>
            {t("deleteSalon.cancel")}
          </button>
        </div>
      ) : (
        <form onSubmit={askToConfirm} className="space-y-3">
          <input
            className={input}
            type="password"
            autoComplete="current-password"
            placeholder={t("deleteSalon.password")}
            aria-label={t("deleteSalon.password")}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {status.twoFactorRequired && (
            <input
              className={input}
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder={t("deleteSalon.code")}
              aria-label={t("deleteSalon.code")}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          )}
          {error && (
            <p className="text-sm text-red-600" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className={danger} disabled={busy}>
            {t("deleteSalon.title")}
          </button>
        </form>
      )}

      <ConfirmDialog
        open={confirming === "request"}
        title={t("deleteSalon.confirmTitle")}
        description={t("deleteSalon.confirmBody")}
        confirmLabel={t("deleteSalon.confirmLabel")}
        destructive
        loading={busy}
        onCancel={() => setConfirming(null)}
        onConfirm={requestDeletion}
      />
      <ConfirmDialog
        open={confirming === "cancel"}
        title={t("deleteSalon.cancelTitle")}
        description={t("deleteSalon.cancelBody")}
        confirmLabel={t("deleteSalon.cancel")}
        loading={busy}
        onCancel={() => setConfirming(null)}
        onConfirm={cancelDeletion}
      />
    </section>
  );
}
