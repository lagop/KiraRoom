"use client";

import { useEffect, useState } from "react";
import { KeyRound, Copy, UserX } from "lucide-react";
import apiClient from "@/lib/api";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  MIN_PASSWORD,
  type PanelAccess,
  accessInstructions,
  panelAccessText,
  passwordProblem,
} from "@/lib/panel-access";
import { MemberSessions } from "./member-sessions";
import { useTranslations } from "@/lib/use-translation";
import { RichText, bold } from "@/components/rich-text";

interface PanelAccessBlockProps {
  professionalId: string;
  name: string;
  email?: string;
  access?: PanelAccess;
  /** Told after a change; the block already shows it (no reload needed). */
  onChanged?: () => void;
}

const input =
  "w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500";

/**
 * A professional's own login to the panel, on their card in the team screen:
 * whether they have one, and giving it (with a first password the owner
 * hands over), changing the password or taking it away.
 */
export function PanelAccessBlock({ professionalId, name, email, access: initial, onChanged }: PanelAccessBlockProps) {
  const t = useTranslations();
  // Kept here and updated in place: reloading the team list remounted the
  // cards and lost the instructions shown after giving access.
  const [access, setAccess] = useState<PanelAccess | undefined>(initial);
  useEffect(() => setAccess(initial), [initial]);
  const [form, setForm] = useState<null | "grant">(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [instructions, setInstructions] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // Revoking is confirmed in the panel's dialog.
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  const status = access?.status ?? "none";
  if (status === "owner") {
    return <p className="text-xs text-gray-500 mt-3">{panelAccessText(access, t)}</p>;
  }

  const close = () => {
    setForm(null);
    setPassword("");
    setConfirm("");
    setError("");
  };

  const grant = async () => {
    const problem = passwordProblem(password, confirm, t);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const out = await apiClient.grantProfessionalAccess(professionalId, password);
      const loginUrl = typeof window !== "undefined" ? `${window.location.origin}/login` : "/login";
      setInstructions(accessInstructions(out.email, loginUrl, t));
      setAccess({ status: "active", email: out.email, lastLoginAt: access?.status === "active" ? access.lastLoginAt : null });
      close();
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("panelAccess.grantFailed"));
    } finally {
      setBusy(false);
    }
  };

  const performRevoke = async () => {
    setBusy(true);
    try {
      await apiClient.revokeProfessionalAccess(professionalId);
      setInstructions(null);
      setAccess({ status: "revoked", email: email ?? "" });
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("panelAccess.revokeFailed"));
    } finally {
      setBusy(false);
      setConfirmRevoke(false);
    }
  };

  return (
    <div className="mt-3 pt-3 border-t border-gray-100 text-sm">
      <p className="font-medium text-gray-700">{t("panelAccess.title")}</p>
      <p className="text-xs text-gray-500">{panelAccessText(access, t)}</p>
      {status === "active" && <MemberSessions professionalId={professionalId} name={name} />}

      {instructions && (
        <div className="mt-2 rounded-lg bg-green-50 p-3 text-xs text-green-900 space-y-2">
          <p className="font-medium">{t("panelAccess.ready")}</p>
          <pre className="whitespace-pre-wrap font-sans">{instructions}</pre>
          <button
            type="button"
            className="inline-flex items-center gap-1 text-green-800 hover:underline"
            onClick={async () => {
              await navigator.clipboard.writeText(instructions);
              setCopied(true);
            }}
          >
            <Copy className="w-3 h-3" aria-hidden /> {copied ? t("panelAccess.copied") : t("panelAccess.copy")}
          </button>
        </div>
      )}

      {form === "grant" ? (
        <div className="mt-2 space-y-2">
          <p className="text-xs text-gray-600">
            <RichText
              text={t("panelAccess.signsInWith")}
              params={{ email: email || t("panelAccess.cardEmail") }}
              marks={bold}
            />
          </p>
          <input
            className={input}
            type="password"
            autoComplete="new-password"
            placeholder={t("panelAccess.passwordPlaceholder", { min: MIN_PASSWORD })}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-label={t("panelAccess.password")}
          />
          <input
            className={input}
            type="password"
            autoComplete="new-password"
            placeholder={t("panelAccess.repeat")}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            aria-label={t("panelAccess.repeat")}
          />
          {error && (
            <p role="alert" className="text-xs text-red-600">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              className="px-3 py-1.5 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50"
              onClick={grant}
              disabled={busy}
            >
              {status === "none" ? t("panelAccess.grant") : t("panelAccess.savePassword")}
            </button>
            <button type="button" className="px-3 py-1.5 border rounded-lg hover:bg-gray-50" onClick={close}>
              {t("panelAccess.cancel")}
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            className="inline-flex items-center gap-1 px-3 py-1.5 border rounded-lg hover:bg-gray-50"
            onClick={() => setForm("grant")}
            disabled={busy || !email}
            title={email ? undefined : t("panelAccess.needsEmail")}
          >
            <KeyRound className="w-4 h-4" aria-hidden />
            {status === "active"
              ? t("panelAccess.newPassword")
              : status === "revoked"
                ? t("panelAccess.restore")
                : t("panelAccess.grantPanel")}
          </button>
          {status === "active" && (
            <button
              type="button"
              className="inline-flex items-center gap-1 px-3 py-1.5 border rounded-lg hover:bg-gray-50 text-red-700"
              onClick={() => setConfirmRevoke(true)}
              disabled={busy}
            >
              <UserX className="w-4 h-4" aria-hidden /> {t("panelAccess.revoke")}
            </button>
          )}
          {error && !form && (
            <p role="alert" className="w-full text-xs text-red-600">
              {error}
            </p>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmRevoke}
        title={t("panelAccess.revokeTitle", { name })}
        description={t("panelAccess.revokeBody")}
        confirmLabel={t("panelAccess.revoke")}
        destructive
        loading={busy}
        onCancel={() => setConfirmRevoke(false)}
        onConfirm={performRevoke}
      />
    </div>
  );
}
