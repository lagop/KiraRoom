"use client";

import { useCallback, useEffect, useState } from "react";
import type { VoiceKeyPublic } from "@kira/shared";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/use-toast";
import apiClient, { voiceSiriUrl } from "@/lib/api";
import { useSalonDateLocale } from "@/lib/salon-money";
import { useTranslations } from "@/lib/use-translation";

const secondary =
  "min-h-[44px] px-4 text-sm font-medium rounded-lg border border-gray-300 text-gray-800 hover:bg-gray-50 disabled:opacity-50";

/** The Siri shortcut: a personal key, shown once, and the steps to set it up on the iPhone. */
export function VoiceSiriKeys() {
  const t = useTranslations();
  const { toast } = useToast();
  const dateLocale = useSalonDateLocale();
  const [keys, setKeys] = useState<VoiceKeyPublic[]>([]);
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState<VoiceKeyPublic | null>(null);

  const load = useCallback(() => {
    apiClient
      .listVoiceKeys()
      .then((r) => setKeys(r.keys))
      .catch(() => undefined);
  }, []);
  useEffect(load, [load]);

  const failed = (err: unknown) =>
    toast({ title: t("voice.siri.failed"), description: err instanceof Error ? err.message : undefined, variant: "destructive" });

  const create = async () => {
    setBusy(true);
    try {
      const made = await apiClient.createVoiceKey(name);
      setFresh(made.key);
      setName("");
      load();
    } catch (err) {
      failed(err);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (key: VoiceKeyPublic) => {
    setBusy(true);
    try {
      await apiClient.revokeVoiceKey(key.id);
      setFresh(null);
      load();
    } catch (err) {
      failed(err);
    } finally {
      setBusy(false);
      setLeaving(null);
    }
  };

  const copy = (text: string) =>
    navigator.clipboard
      .writeText(text)
      .then(() => toast({ title: t("voice.siri.copied") }))
      .catch(() => toast({ title: t("voice.siri.copyFailed"), variant: "destructive" }));

  const value = (text: string) => (
    <span className="mt-1 flex flex-wrap items-center gap-2">
      <code className="rounded bg-gray-100 px-2 py-1 text-xs break-all">{text}</code>
      <button type="button" className="min-h-[44px] px-2 text-sm text-purple-700 underline" onClick={() => void copy(text)}>
        {t("voice.siri.copy")}
      </button>
    </span>
  );

  return (
    <section className="bg-white rounded-xl border border-gray-200 p-6 space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-gray-900">{t("voice.siri.title")}</h2>
        <p className="text-sm text-gray-600">{t("voice.siri.body")}</p>
      </div>

      {keys.length > 0 && (
        <ul className="divide-y divide-gray-200 border-y border-gray-200">
          {keys.map((key) => (
            <li key={key.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0 text-sm">
                <span className="block font-medium text-gray-900 break-words">{key.name}</span>
                <span className="block text-gray-500">
                  {t("voice.siri.endsIn", { hint: key.hint })} ·{" "}
                  {key.lastUsedAt
                    ? t("voice.siri.lastUsed", { date: new Date(key.lastUsedAt).toLocaleDateString(dateLocale) })
                    : t("voice.siri.neverUsed")}
                </span>
              </span>
              <button type="button" className={secondary} onClick={() => setLeaving(key)}>
                {t("voice.siri.revoke")}
              </button>
            </li>
          ))}
        </ul>
      )}

      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <label className="flex-1 min-w-[12rem] text-sm">
          <span className="block font-medium text-gray-900 mb-1">{t("voice.siri.name")}</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            placeholder={t("voice.siri.namePlaceholder")}
            className="w-full min-h-[44px] border border-gray-300 rounded-lg px-3"
          />
        </label>
        <button type="submit" disabled={busy} className={secondary}>
          {t("voice.siri.create")}
        </button>
      </form>

      {fresh && (
        <div className="rounded-lg border border-purple-200 bg-purple-50 p-4 text-sm text-gray-800 space-y-3">
          <p className="font-medium">{t("voice.siri.once")}</p>
          {value(fresh)}
          <ol className="list-decimal pl-5 space-y-2">
            <li>{t("voice.siri.step1")}</li>
            <li>{t("voice.siri.step2")}</li>
            <li>
              {t("voice.siri.step3")}
              {value(voiceSiriUrl())}
            </li>
            <li>
              {t("voice.siri.step4")}
              {value(`Bearer ${fresh}`)}
            </li>
            <li>{t("voice.siri.step5")}</li>
            <li>{t("voice.siri.step6")}</li>
            <li>{t("voice.siri.step7")}</li>
          </ol>
        </div>
      )}
      <p className="text-sm text-gray-600">{t("voice.siri.limits")}</p>
      <ConfirmDialog
        open={leaving !== null}
        title={t("voice.siri.revokeTitle", { name: leaving?.name ?? "" })}
        description={t("voice.siri.revokeBody")}
        confirmLabel={t("voice.siri.revoke")}
        destructive
        loading={busy}
        onCancel={() => setLeaving(null)}
        onConfirm={() => leaving && void revoke(leaving)}
      />
    </section>
  );
}
