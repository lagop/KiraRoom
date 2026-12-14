"use client";

import { useState } from "react";
import { KeyRound } from "lucide-react";
import apiClient from "@/lib/api";
import { MIN_PASSWORD, passwordProblem } from "@/lib/panel-access";
import { useTranslations } from "@/lib/use-translation";

const input =
  "w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500";
const primary = "px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 disabled:opacity-50";

/**
 * The signed-in panel user's own password: the current one and a new one.
 * There was no way to change it, so a professional kept the first password
 * the owner chose and handed over. Other devices are signed out; this one
 * stays signed in.
 */
export function ChangePasswordForm() {
  const t = useTranslations();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setDone(false);
    if (!current) {
      setError(t("changePassword.currentMissing"));
      return;
    }
    const problem = passwordProblem(next, confirm, t);
    if (problem) {
      setError(problem);
      return;
    }
    if (next === current) {
      setError(t("changePassword.sameAsCurrent"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await apiClient.changeOwnPassword(current, next);
      setCurrent("");
      setNext("");
      setConfirm("");
      setDone(true);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t("changePassword.failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="bg-white rounded-xl border border-gray-200 p-6 max-w-2xl space-y-4">
      <div className="flex items-start gap-3">
        <KeyRound className="w-6 h-6 text-gray-400 shrink-0" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-gray-900">{t("changePassword.title")}</h2>
          <p className="text-sm text-gray-600">
            {t("changePassword.intro")}
          </p>
        </div>
      </div>

      <form onSubmit={submit} className="space-y-3">
        <input
          className={input}
          type="password"
          autoComplete="current-password"
          placeholder={t("changePassword.current")}
          aria-label={t("changePassword.current")}
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <input
            className={input}
            type="password"
            autoComplete="new-password"
            placeholder={t("changePassword.newPlaceholder", { min: MIN_PASSWORD })}
            aria-label={t("changePassword.new")}
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
          <input
            className={input}
            type="password"
            autoComplete="new-password"
            placeholder={t("changePassword.repeat")}
            aria-label={t("changePassword.repeat")}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}
        {done && (
          <p role="status" className="text-sm text-green-700">
            {t("changePassword.done")}
          </p>
        )}
        <button type="submit" className={primary} disabled={busy}>
          {busy ? t("changePassword.saving") : t("changePassword.title")}
        </button>
      </form>
    </section>
  );
}
