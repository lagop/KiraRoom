"use client";

import { useEffect, useState } from "react";
import { AlertCircle, Save, Wallet } from "lucide-react";
import apiClient, { AiSpendSummary } from "@/lib/api";
import { useToast } from "@/components/ui/use-toast";

/** 1.234 -> "1,23" */
const usd = (n: number) => n.toFixed(2).replace(".", ",");

/**
 * The month's AI spend against the limit set in Anthropic's console. When
 * Anthropic's limit is reached every AI call stops (receptionist, copilot,
 * Ayuda), so KiraRoom emails admin@kiraroom.net at 50 %, 80 % and 100 % of
 * the number typed here, and at once if Anthropic starts refusing calls.
 */
export function AiSpendCard() {
  const { toast } = useToast();
  const [data, setData] = useState<AiSpendSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [limit, setLimit] = useState("");
  const [saving, setSaving] = useState(false);

  const show = (s: AiSpendSummary) => {
    setData(s);
    setLimit(String(s.limitUsd));
  };

  useEffect(() => {
    apiClient
      .getAiSpend()
      .then(show)
      .catch((err: any) => setError(err?.message ?? "No se pudo cargar el gasto de IA."));
  }, []);

  async function save() {
    const n = Number(limit);
    if (!Number.isInteger(n) || n < 1) {
      setError("Escribe el límite en dólares, sin decimales (por ejemplo 50).");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      show(await apiClient.updateAiSpendLimit(n));
      toast({ title: "Límite guardado", description: `Te avisaremos al 50 %, 80 % y 100 % de ${n} $.` });
    } catch (err: any) {
      setError(err?.message ?? "No se pudo guardar el límite.");
    } finally {
      setSaving(false);
    }
  }

  const pct = data ? Math.min(100, data.percent) : 0;
  const bar = pct >= 80 ? "bg-red-500" : pct >= 50 ? "bg-amber-500" : "bg-emerald-500";

  return (
    <section className="bg-white border border-gray-200 rounded-xl p-6 space-y-4" aria-labelledby="ai-spend-title">
      <div className="flex items-start gap-3">
        <Wallet className="w-5 h-5 text-purple-700 mt-0.5 shrink-0" aria-hidden="true" />
        <div>
          <h2 id="ai-spend-title" className="text-lg font-semibold text-gray-900">
            Gasto de IA
          </h2>
          <p className="text-sm text-gray-500 mt-0.5 max-w-2xl">
            Lo que llevan gastado este mes la recepcionista, el copiloto y el asistente de Ayuda de todos los salones. Si
            llega al límite que pusiste en Anthropic, Anthropic para toda la IA hasta el día 1. Te escribimos a
            admin@kiraroom.net al 50 %, al 80 % y al 100 % del límite, y en el momento si Anthropic empieza a rechazar
            llamadas.
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 flex items-start gap-2" role="alert">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {data && (
        <>
          <div>
            <div className="flex items-baseline justify-between gap-4 text-sm">
              <span className="text-gray-900">
                <strong className="text-2xl font-bold">{usd(data.spentUsd)} $</strong> de {data.limitUsd} $ en {data.period}
              </span>
              <span className="text-gray-500">{Math.floor(data.percent)} %</span>
            </div>
            <div
              className="mt-2 h-2 w-full rounded-full bg-gray-100 overflow-hidden"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.floor(pct)}
              aria-label="Gasto de IA del mes sobre el límite"
            >
              <div className={`h-full ${bar}`} style={{ width: `${pct}%` }} />
            </div>
            <p className="text-xs text-gray-500 mt-2">
              {data.calls} llamadas a la IA este mes. Es una estimación con los precios de lista y los tokens que apunta
              KiraRoom: la factura de Anthropic es la que cuenta.
            </p>
          </div>

          {data.topSalons.length > 0 && (
            <div>
              <h3 className="text-sm font-medium text-gray-700 mb-1">Salones que más gastan</h3>
              <ul className="text-sm text-gray-700 divide-y divide-gray-100">
                {data.topSalons.map((s) => (
                  <li key={s.tenantId} className="flex justify-between py-1">
                    <span>{s.name}</span>
                    <span className="tabular-nums">{usd(s.usd)} $</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {data.unpricedModels.length > 0 && (
            <p className="text-xs text-amber-700">
              Sin precio, no sumados: {data.unpricedModels.join(", ")}.
            </p>
          )}

          <div className="border-t border-gray-100 pt-4">
            <label htmlFor="ai-spend-limit" className="block text-sm font-medium text-gray-700 mb-1">
              Límite mensual que tienes en Anthropic ($)
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="ai-spend-limit"
                type="number"
                min={1}
                step={1}
                inputMode="numeric"
                value={limit}
                onChange={(e) => setLimit(e.target.value)}
                className="w-32 border border-gray-300 rounded-lg px-3 py-2 text-sm"
              />
              <button
                type="button"
                onClick={save}
                disabled={saving}
                className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg bg-purple-600 text-white text-sm font-medium hover:bg-purple-700 disabled:opacity-50"
              >
                <Save className="w-4 h-4" aria-hidden="true" />
                {saving ? "Guardando…" : "Guardar"}
              </button>
            </div>
            <p className="text-xs text-gray-500 mt-1 max-w-2xl">
              {data.limitSet
                ? `Guardado${data.updatedBy ? ` por ${data.updatedBy}` : ""}.`
                : "Todavía no lo has guardado: se usan 50 $."}{" "}
              Pon el mismo número que en platform.claude.com → Spend limits → Workspace limits → Monthly spend limit. Este
              número solo decide cuándo te avisamos; el corte lo hace Anthropic.
            </p>
          </div>
        </>
      )}
    </section>
  );
}
