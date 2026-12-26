"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { ShieldCheck, ShieldOff, Copy, Download, Loader2 } from "lucide-react";
import apiClient, { type TwoFactorStatus } from "@/lib/api";
import { recoveryCodesFile } from "@/lib/two-factor";
import { useTranslations } from "@/lib/use-translation";
import { useSalonDateLocale } from "@/lib/salon-money";
import { RichText, bold } from "@/components/rich-text";

type Step =
  | { kind: "idle" }
  | { kind: "password" }
  | { kind: "scan"; secret: string; qr: string }
  | { kind: "codes"; codes: string[] }
  | { kind: "disable" }
  | { kind: "regenerate" };

const input =
  "w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500";
const primary = "px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 disabled:opacity-50";
const secondary = "px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50";

/**
 * Two-step verification for the signed-in panel user: turn it on with the
 * password and an authenticator app (QR code, then a first code to confirm), see and replace
 * the recovery codes, and turn it off with the password and a code.
 */
export function TwoFactorSettings() {
  const t = useTranslations();
  const dateLocale = useSalonDateLocale();
  const [status, setStatus] = useState<TwoFactorStatus | null>(null);
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const refresh = () =>
    apiClient
      .getTwoFactorStatus()
      .then(setStatus)
      .catch((e) => setError(e instanceof Error ? e.message : t("twoFactor.loadError")));

  useEffect(() => {
    refresh();
  }, []);

  const reset = () => {
    setStep({ kind: "idle" });
    setCode("");
    setPassword("");
    setError("");
    setCopied(false);
  };

  const run = async (fn: () => Promise<void>) => {
    setError("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("twoFactor.genericError"));
    } finally {
      setBusy(false);
    }
  };

  const start = () =>
    run(async () => {
      const { secret, otpauthUrl } = await apiClient.setupTwoFactor(password);
      setPassword("");
      const qr = await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 220 });
      setStep({ kind: "scan", secret, qr });
    });

  const confirm = () =>
    run(async () => {
      const { recoveryCodes } = await apiClient.enableTwoFactor(code);
      setCode("");
      setStep({ kind: "codes", codes: recoveryCodes });
      await refresh();
    });

  const disable = () =>
    run(async () => {
      setStatus(await apiClient.disableTwoFactor(password, code));
      reset();
    });

  const regenerate = () =>
    run(async () => {
      const { recoveryCodes } = await apiClient.regenerateRecoveryCodes(code);
      setCode("");
      setStep({ kind: "codes", codes: recoveryCodes });
      await refresh();
    });

  const download = (codes: string[]) => {
    const blob = new Blob([recoveryCodesFile(codes, new Date(), dateLocale)], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "kiraroom-codigos-de-recuperacion.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  if (!status) {
    return (
      <div className="flex items-center gap-2 text-gray-500">
        <Loader2 className="w-4 h-4 animate-spin" /> {t("twoFactor.loading")}
        {error && <span className="text-red-600">{error}</span>}
      </div>
    );
  }

  return (
    <section className="bg-white rounded-xl border border-gray-200 p-6 max-w-2xl space-y-4">
      <div className="flex items-start gap-3">
        {status.enabled ? (
          <ShieldCheck className="w-6 h-6 text-green-600 shrink-0" aria-hidden />
        ) : (
          <ShieldOff className="w-6 h-6 text-gray-400 shrink-0" aria-hidden />
        )}
        <div>
          <h2 className="text-lg font-semibold text-gray-900">{t("twoFactor.title")}</h2>
          <p className="text-sm text-gray-600">
            {status.enabled
              ? t("twoFactor.enabledStatus", { count: status.recoveryCodesLeft })
              : t("twoFactor.disabledStatus")}
          </p>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}

      {step.kind === "idle" && !status.enabled && (
        <button className={primary} onClick={() => setStep({ kind: "password" })}>
          {t("twoFactor.enable")}
        </button>
      )}

      {step.kind === "password" && (
        <form
          className="space-y-3 max-w-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (password && !busy) start();
          }}
        >
          <p className="text-sm text-gray-700">{t("twoFactor.passwordFirst")}</p>
          <input
            className={input}
            type="password"
            autoComplete="current-password"
            autoFocus
            placeholder={t("twoFactor.passwordPlaceholder")}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-label={t("twoFactor.passwordAria")}
          />
          <div className="flex gap-2">
            <button type="submit" className={primary} disabled={busy || !password}>
              {t("twoFactor.continue")}
            </button>
            <button type="button" className={secondary} onClick={reset}>
              {t("twoFactor.cancel")}
            </button>
          </div>
        </form>
      )}

      {step.kind === "idle" && status.enabled && (
        <div className="flex flex-wrap gap-2">
          <button className={secondary} onClick={() => setStep({ kind: "regenerate" })}>
            {t("twoFactor.newCodes")}
          </button>
          <button className={secondary} onClick={() => setStep({ kind: "disable" })}>
            {t("twoFactor.disable")}
          </button>
        </div>
      )}

      {step.kind === "scan" && (
        <div className="space-y-4">
          <ol className="list-decimal pl-5 text-sm text-gray-700 space-y-1">
            <li>{t("twoFactor.scanStep1")}</li>
            <li>{t("twoFactor.scanStep2")}</li>
            <li>{t("twoFactor.scanStep3")}</li>
          </ol>
          <p className="text-xs text-gray-500">
            {t("twoFactor.signOutOthers")}
          </p>
          <img src={step.qr} alt={t("twoFactor.qrAlt")} width={220} height={220} />
          <p className="text-xs text-gray-500">
            {t("twoFactor.cantScan")} <code className="break-all">{step.secret}</code>
          </p>
          <div className="flex gap-2 max-w-sm">
            <input
              className={input}
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="123456"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              aria-label={t("twoFactor.appCode")}
            />
            <button className={primary} onClick={confirm} disabled={busy || code.trim().length !== 6}>
              {t("twoFactor.confirm")}
            </button>
          </div>
          <button className="text-sm text-gray-600 hover:underline" onClick={reset}>
            {t("twoFactor.cancel")}
          </button>
        </div>
      )}

      {step.kind === "codes" && (
        <div className="space-y-3">
          <p className="text-sm text-gray-700">
            <RichText text={t("twoFactor.saveCodes")} marks={bold} />
          </p>
          <ul className="grid grid-cols-2 gap-2 font-mono text-sm bg-gray-50 p-4 rounded-lg max-w-sm">
            {step.codes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button
              className={secondary}
              onClick={async () => {
                await navigator.clipboard.writeText(step.codes.join("\n"));
                setCopied(true);
              }}
            >
              <Copy className="w-4 h-4 inline mr-1" aria-hidden />
              {copied ? t("twoFactor.copied") : t("twoFactor.copy")}
            </button>
            <button className={secondary} onClick={() => download(step.codes)}>
              <Download className="w-4 h-4 inline mr-1" aria-hidden />
              {t("twoFactor.download")}
            </button>
            <button className={primary} onClick={reset}>
              {t("twoFactor.saved")}
            </button>
          </div>
        </div>
      )}

      {(step.kind === "disable" || step.kind === "regenerate") && (
        <div className="space-y-3 max-w-sm">
          {step.kind === "disable" && (
            <input
              className={input}
              type="password"
              autoComplete="current-password"
              placeholder={t("twoFactor.passwordPlaceholder")}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-label={t("twoFactor.passwordAria")}
            />
          )}
          <input
            className={input}
            autoComplete="one-time-code"
            placeholder={t("twoFactor.codePlaceholder")}
            maxLength={20}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            aria-label={t("twoFactor.code")}
          />
          <div className="flex gap-2">
            <button
              className={primary}
              onClick={step.kind === "disable" ? disable : regenerate}
              disabled={busy || code.trim().length < 6 || (step.kind === "disable" && !password)}
            >
              {step.kind === "disable" ? t("twoFactor.disable") : t("twoFactor.generate")}
            </button>
            <button className={secondary} onClick={reset}>
              {t("twoFactor.cancel")}
            </button>
          </div>
          {step.kind === "regenerate" && (
            <p className="text-xs text-gray-500">{t("twoFactor.oldCodesStop")}</p>
          )}
        </div>
      )}
    </section>
  );
}
