"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Clock, Copy, ExternalLink, Globe, Loader2, AlertTriangle } from "lucide-react";
import apiClient, { type WebDomainStatus } from "@/lib/api";
import { useToast } from "@/components/ui/use-toast";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { RichText } from "@/components/rich-text";
import { useSalonDateLocale } from "@/lib/salon-money";
import { useTranslations } from "@/lib/use-translation";
import { WebAddressSection } from "./web-address-section";

const code = { code: (content: string) => <span className="font-mono">{content}</span> };

/**
 * The salon's public page and its own domain.
 *
 * This replaces the "Web con dominio propio + SEO" add-on card in billing,
 * which "checked availability" by suffix and "bought" a domain by flipping a
 * flag: nothing was registered, paid or served. Here the salon connects a
 * domain it already owns, with two DNS records we check for real. Serving
 * the page on that domain also needs HTTPS certificates for customer
 * domains, which the platform does not issue yet; the page says so instead
 * of pretending.
 */
export default function DomainSettingsPage() {
  const t = useTranslations();
  const dateLocale = useSalonDateLocale();
  const { toast } = useToast();
  const [status, setStatus] = useState<WebDomainStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<null | "save" | "verify" | "remove">(null);
  // Disconnecting the domain is confirmed in the panel's dialog.
  const [confirmRemove, setConfirmRemove] = useState(false);
  // So is replacing it: saving a new one drops the old domain's verification
  // straight away, and a mistyped change used to take the live domain offline.
  const [confirmChange, setConfirmChange] = useState(false);

  useEffect(() => {
    apiClient
      .getWebDomain()
      .then(setStatus)
      .catch((err) => setError(err instanceof Error ? err.message : t("common.error")));
  }, []);

  const run = async (kind: "save" | "verify" | "remove", call: () => Promise<WebDomainStatus>) => {
    setBusy(kind);
    setError(null);
    try {
      const next = await call();
      setStatus(next);
      if (kind === "save") setEditing(false);
      if (kind === "verify") {
        toast({
          title: next.domain?.verified ? t("settings.domain.verifiedToast") : t("settings.domain.notYetToast"),
          description: next.domain?.verified
            ? undefined
            : next.domain?.lastCheckError ?? t("settings.domain.checkRecords"),
          variant: next.domain?.verified ? undefined : "destructive",
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(null);
    }
  };

  const copy = (text: string) =>
    navigator.clipboard.writeText(text).then(() => toast({ title: t("settings.domain.copied") }));

  const domain = status?.domain ?? null;
  const showForm = !domain || editing;

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
          <Globe className="w-6 h-6 text-purple-600" /> {t("settings.domain.title")}
        </h1>
        <p className="text-gray-500 mt-1">{t("settings.domain.intro")}</p>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-sm text-red-700">{error}</div>
      )}

      {!status && !error && (
        <div className="flex items-center gap-2 text-sm text-gray-500">
          <Loader2 className="w-4 h-4 animate-spin" /> {t("settings.domain.loading")}
        </div>
      )}

      {status && (
        <>
          <section className="bg-white rounded-xl border border-gray-200 p-6">
            <h2 className="font-semibold mb-1">{t("settings.domain.publicTitle")}</h2>
            <p className="text-sm text-gray-500 mb-3">{t("settings.domain.publicIntro")}</p>
            <div className="flex items-center gap-2">
              <input
                readOnly
                value={status.publicUrl}
                className="flex-1 bg-gray-50 border border-gray-200 rounded px-2 py-1 text-sm font-mono"
              />
              <button
                onClick={() => copy(status.publicUrl)}
                className="bg-gray-100 hover:bg-gray-200 p-2 rounded"
                aria-label={t("settings.domain.copyLink")}
              >
                <Copy className="w-4 h-4" />
              </button>
              <a
                href={status.publicUrl}
                target="_blank"
                rel="noreferrer"
                className="bg-gray-100 hover:bg-gray-200 p-2 rounded"
                aria-label={t("settings.domain.openPage")}
              >
                <ExternalLink className="w-4 h-4" />
              </a>
            </div>
            {status.subdomain && !status.subdomain.active && (
              <p className="text-xs text-gray-500 mt-2">
                {t("settings.domain.shortAddressSoon")}{" "}
                <span className="font-mono">{status.subdomain.host}</span>
              </p>
            )}
          </section>

          {/* D4: the address, changed once (owner). */}
          <WebAddressSection onChanged={() => void apiClient.getWebDomain().then(setStatus).catch(() => undefined)} />

          <section className="bg-white rounded-xl border border-gray-200 p-6 space-y-4">
            <div>
              <h2 className="font-semibold mb-1">{t("settings.domain.ownTitle")}</h2>
              <p className="text-sm text-gray-500">{t("settings.domain.ownIntro")}</p>
            </div>

            {!status.servingEnabled && (
              <div className="flex gap-2 bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-800">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{t("settings.domain.servingOff")}</span>
              </div>
            )}

            {domain && !editing && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-mono text-base">{domain.name}</span>
                  <DomainBadge status={status} />
                </div>

                {domain.lastCheckError && (
                  <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700">
                    {domain.verified ? `${t("settings.domain.lastCheckFailed")} ` : ""}
                    {domain.lastCheckError}
                  </div>
                )}

                <div>
                  <p className="text-sm text-gray-700 mb-2">{t("settings.domain.recordsIntro")}</p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="text-left text-xs uppercase text-gray-500">
                        <tr>
                          <th className="py-1 pr-3">{t("settings.domain.colType")}</th>
                          <th className="py-1 pr-3">{t("settings.domain.colName")}</th>
                          <th className="py-1 pr-3">{t("settings.domain.colValue")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {domain.records.map((r) => (
                          <tr key={r.type} className="border-t border-gray-100 align-top">
                            <td className="py-2 pr-3 font-medium">{r.type}</td>
                            <td className="py-2 pr-3">
                              <CopyValue value={r.name} onCopy={copy} />
                            </td>
                            <td className="py-2 pr-3">
                              <CopyValue value={r.value} onCopy={copy} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-xs text-gray-500 mt-2">
                    <RichText text={t("settings.domain.txtHelp")} params={{ example: "_kiraroom" }} marks={code} />
                    {domain.targetIps.length > 0 && (
                      <>
                        {" "}
                        <RichText
                          text={t("settings.domain.aRecordHelp")}
                          params={{ ips: domain.targetIps.join(", ") }}
                          marks={code}
                        />
                      </>
                    )}
                  </p>
                </div>

                {domain.lastCheckedAt && (
                  <p className="text-xs text-gray-400">
                    {t("settings.domain.lastCheck")} {new Date(domain.lastCheckedAt).toLocaleString(dateLocale)}
                  </p>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => run("verify", () => apiClient.verifyWebDomain())}
                    disabled={busy !== null}
                    className="inline-flex items-center gap-1.5 rounded-md bg-violet-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-50"
                  >
                    {busy === "verify" && <Loader2 className="w-4 h-4 animate-spin" />}
                    {t("settings.domain.checkNow")}
                  </button>
                  <button
                    onClick={() => {
                      setInput(domain.name);
                      setEditing(true);
                    }}
                    disabled={busy !== null}
                    className="rounded-md border border-gray-200 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  >
                    {t("settings.domain.changeDomain")}
                  </button>
                  <button
                    onClick={() => setConfirmRemove(true)}
                    disabled={busy !== null}
                    className="rounded-md border border-red-200 px-3 py-1.5 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50"
                  >
                    {t("settings.domain.disconnect")}
                  </button>
                </div>
              </div>
            )}

            {showForm && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (domain && input.trim().toLowerCase() !== domain.name.toLowerCase()) {
                    setConfirmChange(true);
                    return;
                  }
                  void run("save", () => apiClient.setWebDomain(input));
                }}
                className="space-y-2"
              >
                <label htmlFor="domain" className="block text-sm font-medium text-gray-700">
                  {t("settings.domain.domainLabel")}
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
                    id="domain"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={t("settings.domain.placeholder")}
                    autoComplete="off"
                    className="flex-1 min-w-[220px] rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-violet-500 focus:outline-none focus:ring-1 focus:ring-violet-500"
                  />
                  <button
                    type="submit"
                    disabled={!input.trim() || busy !== null}
                    className="inline-flex items-center gap-1.5 rounded-md bg-violet-600 px-3 py-2 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-50"
                  >
                    {busy === "save" && <Loader2 className="w-4 h-4 animate-spin" />}
                    {t("common.save")}
                  </button>
                  {editing && (
                    <button
                      type="button"
                      onClick={() => setEditing(false)}
                      className="rounded-md border border-gray-200 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50"
                    >
                      {t("common.cancel")}
                    </button>
                  )}
                </div>
                <p className="text-xs text-gray-500">
                  <RichText text={t("settings.domain.recommended")} marks={code} />
                </p>
              </form>
            )}
          </section>
        </>
      )}

      <ConfirmDialog
        open={confirmChange && !!domain}
        title={t("settings.domain.changeConfirmTitle", { old: domain?.name ?? "", next: input.trim() })}
        description={
          domain?.verified
            ? t("settings.domain.changeConfirmVerified", {
                old: domain.name,
                url: status?.publicUrl ?? t("settings.domain.kiraroomAddress"),
              })
            : t("settings.domain.changeConfirmBody", { url: status?.publicUrl ?? t("settings.domain.kiraroomAddress") })
        }
        confirmLabel={t("settings.domain.changeDomain")}
        destructive={!!domain?.verified}
        loading={busy === "save"}
        onCancel={() => setConfirmChange(false)}
        onConfirm={async () => {
          await run("save", () => apiClient.setWebDomain(input));
          setConfirmChange(false);
        }}
      />

      <ConfirmDialog
        open={confirmRemove && !!domain}
        title={t("settings.domain.disconnectConfirmTitle", { domain: domain?.name ?? "" })}
        description={status ? t("settings.domain.disconnectConfirmBody", { url: status.publicUrl }) : undefined}
        confirmLabel={t("settings.domain.disconnectDomain")}
        destructive
        loading={busy === "remove"}
        onCancel={() => setConfirmRemove(false)}
        onConfirm={async () => {
          await run("remove", () => apiClient.removeWebDomain());
          setConfirmRemove(false);
        }}
      />
    </div>
  );
}

function DomainBadge({ status }: { status: WebDomainStatus }) {
  const t = useTranslations();
  const d = status.domain!;
  if (d.active) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
        <CheckCircle2 className="w-3.5 h-3.5" /> {t("settings.domain.badgeActive")}
      </span>
    );
  }
  if (d.verified) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-semibold text-sky-700">
        <CheckCircle2 className="w-3.5 h-3.5" /> {t("settings.domain.badgeVerified")}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-semibold text-gray-700">
      <Clock className="w-3.5 h-3.5" /> {t("settings.domain.badgePending")}
    </span>
  );
}

function CopyValue({ value, onCopy }: { value: string; onCopy: (v: string) => void }) {
  const t = useTranslations();
  return (
    <span className="inline-flex items-center gap-1">
      <span className="font-mono break-all">{value}</span>
      <button
        type="button"
        onClick={() => onCopy(value)}
        className="p-1 rounded hover:bg-gray-100 shrink-0"
        aria-label={t("settings.domain.copyValue", { value })}
      >
        <Copy className="w-3.5 h-3.5" />
      </button>
    </span>
  );
}
