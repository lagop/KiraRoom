"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Gift, Users, Star, Plus, Trash2, Award, Search, Loader2, Pencil } from "lucide-react";
import apiClient, {
  ApiError,
  LoyaltyMemberRow,
  LoyaltyProgram,
  LoyaltyProgramSettings,
  LoyaltyReward,
  LoyaltyRewardInput,
  LoyaltyTier,
} from "@/lib/api";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { RichText, bold } from "@/components/rich-text";
import { useToast } from "@/components/ui/use-toast";
import { EMPTY_REWARD_FORM, RewardForm, adjustmentOf, rewardFormOf, rewardPayload } from "@/lib/loyalty-rewards";
import { balanceClass, expiryMonths, expiryOptions, expiryRuleText, isNegativeBalance, pointsText } from "@/lib/loyalty-points";
import { useTranslations } from "@/lib/use-translation";
import { currencySymbol, formatMoneyCents, formatMoneyShort, type MoneyFormat } from "@/lib/money-format";
import { useSalonDateLocale, useSalonMoney } from "@/lib/salon-money";

/**
 * The salon's loyalty programme. One per salon: how points are earned
 * (per euro or per visit), how clients join, the rewards they can spend
 * points on at the till, and the members.
 *
 * Points are no longer typed in by hand: a paid, completed appointment or a
 * till sale earns them, and a refund or cancellation takes them back. Manual
 * adjustments remain for corrections and are recorded with a reason.
 */

// The name is filled in from the catalogue (loyalty.screen.default_name)
// when the salon has no programme yet.
const DEFAULTS: LoyaltyProgramSettings = {
  name: "",
  description: "",
  isActive: true,
  earnMode: "per_euro",
  pointsPerEuro: 1,
  pointsPerVisit: 10,
  minPointsRedemption: 0,
  welcomePoints: 0,
  autoEnroll: true,
  allowSelfEnroll: true,
  pointsExpirationDays: 365,
  showPointsInReviewEmail: true,
};

// The catalogue key of each reward type's name.
const REWARD_TYPES: Record<LoyaltyRewardInput["type"], string> = {
  discount: "loyalty.screen.reward_type.discount",
  free_service: "loyalty.screen.reward_type.free_service",
  product: "loyalty.screen.reward_type.product",
  voucher: "loyalty.screen.reward_type.voucher",
};

type Translate = (key: string, params?: Record<string, any>) => string;

/** useTranslations() gives a new t on every render: callbacks that must not change read it from here. */
function useLatestT(): Translate {
  const t = useTranslations();
  const ref = useRef(t);
  ref.current = t;
  return useCallback((key: string, params?: Record<string, any>) => ref.current(key, params), []);
}

/** Cents in the salon's currency (Spain: euros, as always). */
const euros = (cents: number, format: MoneyFormat) => formatMoneyCents(cents, format);

function errorText(err: unknown, t: Translate): string {
  if (err instanceof ApiError && err.status === 403 && /plan|loyalty/i.test(err.message)) {
    return t("loyalty.screen.plan_error");
  }
  return err instanceof Error && err.message ? err.message : t("loyalty.screen.generic_error");
}

export default function LoyaltyPage() {
  const t = useLatestT();
  const dateLocale = useSalonDateLocale();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [program, setProgram] = useState<LoyaltyProgram | null>(null);
  const [form, setForm] = useState<LoyaltyProgramSettings>(DEFAULTS);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [tab, setTab] = useState<"programme" | "members">("programme");

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const { program } = await apiClient.getLoyaltyProgram();
      setProgram(program);
      if (program) {
        setForm({
          name: program.name,
          description: program.description ?? "",
          isActive: program.isActive,
          earnMode: program.earnMode,
          pointsPerEuro: program.pointsPerEuro,
          pointsPerVisit: program.pointsPerVisit,
          minPointsRedemption: program.minPointsRedemption,
          welcomePoints: program.welcomePoints,
          autoEnroll: program.autoEnroll,
          allowSelfEnroll: program.allowSelfEnroll,
          pointsExpirationDays: program.pointsExpirationDays ?? null,
          showPointsInReviewEmail: program.showPointsInReviewEmail ?? true,
        });
      } else {
        setForm((f) => (f.name ? f : { ...f, name: t("loyalty.screen.default_name") }));
      }
      setError(null);
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      const { program } = await apiClient.saveLoyaltyProgram(form);
      setProgram(program);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
      setError(null);
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 truncate">{t("loyalty.title")}</h1>
        <p className="text-gray-600">{t("loyalty.screen.intro")}</p>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
          {error === t("loyalty.screen.plan_error") && (
            <a href="/dashboard/billing" className="ml-2 underline">
              {t("loyalty.screen.go_to_billing")}
            </a>
          )}
        </div>
      )}

      <div className="border-b border-gray-200">
        <nav className="-mb-px flex flex-wrap gap-x-8">
          {(
            [
              ["programme", t("loyalty.screen.tab_programme"), Gift],
              ["members", `${t("loyalty.screen.tab_members")}${program ? ` (${program._count?.members ?? 0})` : ""}`, Users],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              disabled={key === "members" && !program}
              className={`py-4 px-1 border-b-2 font-medium text-sm disabled:opacity-40 ${
                tab === key
                  ? "border-blue-500 text-blue-600"
                  : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
              }`}
            >
              <Icon className="w-4 h-4 inline mr-2" />
              {label}
            </button>
          ))}
        </nav>
      </div>

      {tab === "programme" && (
        <div className="space-y-6">
          <form onSubmit={save} className="bg-white rounded-lg shadow p-6 space-y-5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-lg font-semibold text-gray-900">
                {program ? t("loyalty.screen.your_programme") : t("loyalty.screen.create_your_programme")}
              </h2>
              <label className="inline-flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                />
                {t("loyalty.screen.active")}
              </label>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="font-medium text-gray-700">{t("loyalty.screen.name")}</span>
                <input
                  required
                  maxLength={120}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md"
                />
              </label>
              <label className="block text-sm">
                <span className="font-medium text-gray-700">{t("loyalty.screen.description_label")}</span>
                <input
                  maxLength={1000}
                  value={form.description ?? ""}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md"
                />
              </label>
            </div>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-gray-700">{t("loyalty.screen.earn_how")}</legend>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <label className="inline-flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="earnMode"
                    checked={form.earnMode === "per_euro"}
                    onChange={() => setForm({ ...form, earnMode: "per_euro" })}
                  />
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    value={form.pointsPerEuro}
                    onChange={(e) => setForm({ ...form, pointsPerEuro: Number(e.target.value) || 0 })}
                    className="w-20 px-2 py-1 border border-gray-300 rounded-md"
                  />
                  {t("loyalty.screen.per_euro")}
                </label>
                <label className="inline-flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="earnMode"
                    checked={form.earnMode === "per_visit"}
                    onChange={() => setForm({ ...form, earnMode: "per_visit" })}
                  />
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    value={form.pointsPerVisit}
                    onChange={(e) => setForm({ ...form, pointsPerVisit: Number(e.target.value) || 0 })}
                    className="w-20 px-2 py-1 border border-gray-300 rounded-md"
                  />
                  {t("loyalty.screen.per_visit")}
                </label>
              </div>
            </fieldset>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="font-medium text-gray-700">{t("loyalty.screen.welcome_points")}</span>
                <input
                  type="number"
                  min={0}
                  value={form.welcomePoints}
                  onChange={(e) => setForm({ ...form, welcomePoints: Number(e.target.value) || 0 })}
                  className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md"
                />
              </label>
              <label className="block text-sm">
                <span className="font-medium text-gray-700">{t("loyalty.screen.min_balance")}</span>
                <input
                  type="number"
                  min={0}
                  value={form.minPointsRedemption}
                  onChange={(e) => setForm({ ...form, minPointsRedemption: Number(e.target.value) || 0 })}
                  className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md"
                />
              </label>
            </div>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-gray-700">{t("loyalty.screen.enrolment")}</legend>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={form.autoEnroll}
                  onChange={(e) => setForm({ ...form, autoEnroll: e.target.checked })}
                />
                <span>
                  {t("loyalty.screen.auto_enroll")}
                  <span className="block text-gray-500">{t("loyalty.screen.auto_enroll_help")}</span>
                </span>
              </label>
              {/* No "se apunten ellos": clients have no account on the salon's
                  site any more, so there is nowhere for them to do it. */}
            </fieldset>

            {/* Points expire after a period with no visit (owner decision
                2026-11-02); every paid visit renews all of them. */}
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-gray-700">{t("loyalty.expiry_label")}</legend>
              <select
                aria-label={t("loyalty.expiry_label")}
                value={form.pointsExpirationDays === null ? "" : String(form.pointsExpirationDays)}
                onChange={(e) =>
                  setForm({ ...form, pointsExpirationDays: e.target.value === "" ? null : Number(e.target.value) })
                }
                className="w-full max-w-xs px-3 py-2 border border-gray-300 rounded-md text-sm"
              >
                {expiryOptions(form.pointsExpirationDays).map((days) => (
                  <option key={days ?? "never"} value={days === null ? "" : String(days)}>
                    {days === null
                      ? t("loyalty.expiry_never")
                      : expiryMonths(days) !== null
                        ? t("loyalty.expiry_months", { months: expiryMonths(days) })
                        : t("loyalty.expiry_days", { days })}
                  </option>
                ))}
              </select>
              <p className="text-sm text-gray-500">{t("loyalty.expiry_help")}</p>
              {expiryRuleText(form.pointsExpirationDays, t) && (
                <p className="text-sm text-gray-700">
                  {t("loyalty.expiry_rule_shown", { rule: expiryRuleText(form.pointsExpirationDays, t) })}
                </p>
              )}
              {program?.pointsExpiryStartsAt && new Date(program.pointsExpiryStartsAt).getTime() > Date.now() && (
                <p className="text-xs text-gray-500">
                  {t("loyalty.expiry_grace_until", {
                    date: new Date(program.pointsExpiryStartsAt).toLocaleDateString(dateLocale),
                  })}
                </p>
              )}
            </fieldset>

            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={form.showPointsInReviewEmail}
                onChange={(e) => setForm({ ...form, showPointsInReviewEmail: e.target.checked })}
              />
              <span>
                {t("loyalty.review_email_points")}
                <span className="block text-gray-500">{t("loyalty.review_email_points_help")}</span>
              </span>
            </label>

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={saving}
                className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-md disabled:opacity-50"
              >
                {saving ? t("loyalty.saving") : program ? t("loyalty.screen.save_changes") : t("loyalty.screen.create_programme")}
              </button>
              {saved && <span className="text-sm text-green-700">{t("loyalty.screen.saved")}</span>}
            </div>
          </form>

          {program && <RewardsSection program={program} onChange={load} onError={setError} />}
          {program && <TiersSection program={program} onChange={load} onError={setError} />}
        </div>
      )}

      {tab === "members" && program && <MembersSection onError={setError} />}
    </div>
  );
}

function RewardsSection({
  program,
  onChange,
  onError,
}: {
  program: LoyaltyProgram;
  onChange: () => void;
  onError: (e: string | null) => void;
}) {
  const t = useTranslations();
  const money = useSalonMoney();
  const dateLocale = useSalonDateLocale();
  const { toast } = useToast();
  const [services, setServices] = useState<Array<{ id: string; name: string }>>([]);
  const [products, setProducts] = useState<Array<{ id: string; name: string }>>([]);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<RewardForm>(EMPTY_REWARD_FORM);
  const [creating, setCreating] = useState(false);
  // The reward being edited, in its own dialog.
  const [editing, setEditing] = useState<LoyaltyReward | null>(null);
  const [editForm, setEditForm] = useState<RewardForm>(EMPTY_REWARD_FORM);
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  // The reward about to be deleted, confirmed in the panel's dialog.
  const [pendingDelete, setPendingDelete] = useState<LoyaltyReward | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    apiClient
      .getServices()
      .then((s: any[]) => setServices(s.map((x) => ({ id: x.id, name: x.name }))))
      .catch(() => setServices([]));
    // The products a product reward can hand over (it takes one out of stock).
    apiClient
      .getPosSaleProducts()
      .then((p) => setProducts(p.map((x) => ({ id: x.id, name: x.name }))))
      .catch(() => setProducts([]));
  }, []);

  const serviceName = useMemo(() => new Map(services.map((s) => [s.id, s.name])), [services]);
  const productName = useMemo(() => new Map(products.map((p) => [p.id, p.name])), [products]);

  const performDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      const out = await apiClient.deleteLoyaltyReward(pendingDelete.id);
      toast({ title: out.deactivated ? t("loyalty.screen.reward_deactivated") : t("loyalty.screen.reward_deleted") });
      onChange();
    } catch (err) {
      onError(errorText(err, t));
    } finally {
      setDeleting(false);
      setPendingDelete(null);
    }
  };

  const describe = (r: LoyaltyReward) => {
    let what: string = t(REWARD_TYPES[r.type]);
    if (r.type === "discount") {
      if (r.discountPercent) what = t("loyalty.screen.discount_percent_off", { percent: r.discountPercent });
      else if (r.discountAmount) what = t("loyalty.screen.discount_amount_off", { amount: euros(r.discountAmount, money) });
      else what = t("loyalty.screen.discount");
    } else if (r.type === "free_service") {
      what = t("loyalty.screen.free_service", { service: serviceName.get(r.freeServiceId ?? "") ?? t("loyalty.screen.service_fallback") });
    } else if (r.type === "product" && r.productId) {
      what = t("loyalty.screen.gift", { gift: productName.get(r.productId) ?? t("loyalty.screen.product_fallback") });
    } else if (r.type === "voucher" && r.description) {
      what = t("loyalty.screen.gift", { gift: r.description });
    }
    const used = r.maxRedemptions
      ? t("loyalty.screen.redeemed_of", { used: r.currentRedemptions ?? 0, max: r.maxRedemptions })
      : t("loyalty.screen.redeemed", { used: r.currentRedemptions ?? 0 });
    const until = r.expiresAt
      ? t("loyalty.screen.valid_until_suffix", { date: new Date(r.expiresAt).toLocaleDateString(dateLocale) })
      : "";
    return t("loyalty.screen.reward_summary", { what, points: pointsText(r.pointsCost, t), used, until });
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = rewardPayload(draft, 0, t);
    if (!payload.ok) {
      onError(payload.error);
      return;
    }
    setCreating(true);
    try {
      await apiClient.createLoyaltyReward(payload.body);
      setAdding(false);
      setDraft(EMPTY_REWARD_FORM);
      onError(null);
      toast({ title: t("loyalty.screen.reward_created") });
      onChange();
    } catch (err) {
      onError(errorText(err, t));
    } finally {
      setCreating(false);
    }
  };

  const openEdit = (r: LoyaltyReward) => {
    setEditing(r);
    setEditForm(rewardFormOf(r));
    setEditError(null);
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const payload = rewardPayload(editForm, editing.currentRedemptions ?? 0, t);
    if (!payload.ok) {
      setEditError(payload.error);
      return;
    }
    setSavingEdit(true);
    try {
      await apiClient.updateLoyaltyReward(editing.id, payload.body);
      setEditing(null);
      toast({ title: t("loyalty.screen.reward_saved") });
      onChange();
    } catch (err) {
      setEditError(errorText(err, t));
    } finally {
      setSavingEdit(false);
    }
  };

  return (
    <section className="bg-white rounded-lg shadow p-6 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-gray-900">{t("loyalty.screen.rewards")}</h2>
        <button
          onClick={() => setAdding((v) => !v)}
          className="inline-flex items-center gap-2 text-sm text-blue-600 hover:text-blue-800"
        >
          <Plus className="w-4 h-4" /> {t("loyalty.screen.new_reward")}
        </button>
      </div>
      <p className="text-sm text-gray-500">{t("loyalty.screen.rewards_help")}</p>

      {adding && (
        <form onSubmit={create} className="rounded-md border border-gray-200 p-4">
          <RewardFields form={draft} onChange={setDraft} services={services} products={products} />
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" onClick={() => setAdding(false)} className="px-3 py-1.5 border rounded-md text-sm">
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              disabled={creating}
              className="px-3 py-1.5 bg-blue-600 text-white rounded-md text-sm disabled:opacity-50"
            >
              {creating ? t("loyalty.screen.adding") : t("loyalty.screen.add")}
            </button>
          </div>
        </form>
      )}

      {program.rewards.length === 0 ? (
        <p className="text-sm text-gray-500">{t("loyalty.screen.no_rewards")}</p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {program.rewards.map((r) => (
            <li key={r.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className={`font-medium ${r.isActive ? "text-gray-900" : "text-gray-400 line-through"}`}>
                  <Award className="w-4 h-4 inline mr-1 text-amber-500" />
                  {r.name}
                </p>
                <p className="text-sm text-gray-500">{describe(r)}</p>
              </div>
              <div className="flex items-center gap-3">
                <button
                  onClick={() => openEdit(r)}
                  aria-label={t("loyalty.screen.edit_named", { name: r.name })}
                  className="inline-flex items-center gap-1 text-sm text-blue-600 hover:text-blue-800"
                >
                  <Pencil className="w-4 h-4" /> {t("loyalty.screen.edit")}
                </button>
                <button
                  onClick={async () => {
                    try {
                      await apiClient.updateLoyaltyReward(r.id, { isActive: !r.isActive });
                      onChange();
                    } catch (err) {
                      onError(errorText(err, t));
                    }
                  }}
                  className="text-sm text-gray-600 hover:text-gray-900"
                >
                  {r.isActive ? t("loyalty.screen.deactivate") : t("loyalty.screen.activate")}
                </button>
                <button
                  aria-label={t("loyalty.screen.delete_reward")}
                  onClick={() => setPendingDelete(r)}
                  className="text-red-600 hover:text-red-800"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <Modal title={t("loyalty.screen.edit_reward_title", { name: editing.name })} onClose={() => !savingEdit && setEditing(null)}>
          <form onSubmit={saveEdit} className="space-y-3">
            <RewardFields form={editForm} onChange={setEditForm} services={services} products={products} showActive />
            {editError && (
              <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700">
                {editError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                disabled={savingEdit}
                className="px-3 py-1.5 border rounded-md text-sm"
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="px-3 py-1.5 bg-blue-600 text-white rounded-md text-sm disabled:opacity-50"
              >
                {savingEdit ? t("loyalty.saving") : t("loyalty.save")}
              </button>
            </div>
          </form>
        </Modal>
      )}

      <ConfirmDialog
        open={!!pendingDelete}
        title={t("loyalty.screen.delete_reward_title", { name: pendingDelete?.name ?? "" })}
        description={t("loyalty.screen.delete_reward_body")}
        confirmLabel={t("loyalty.screen.delete_reward")}
        destructive
        loading={deleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={performDelete}
      />
    </section>
  );
}

/** The reward's fields, for a new one and in the edit dialog (lib/loyalty-rewards.ts). */
function RewardFields({
  form,
  onChange,
  services,
  products,
  showActive,
}: {
  form: RewardForm;
  onChange: (f: RewardForm) => void;
  services: Array<{ id: string; name: string }>;
  products: Array<{ id: string; name: string }>;
  showActive?: boolean;
}) {
  const t = useTranslations();
  const money = useSalonMoney();
  const set = (patch: Partial<RewardForm>) => onChange({ ...form, ...patch });
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <label className="block text-sm sm:col-span-2">
        <span className="font-medium text-gray-700">{t("loyalty.screen.name")}</span>
        <input
          required
          maxLength={120}
          placeholder={t("loyalty.screen.reward_name_placeholder")}
          value={form.name}
          onChange={(e) => set({ name: e.target.value })}
          className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md"
        />
      </label>
      <label className="block text-sm">
        <span className="font-medium text-gray-700">{t("loyalty.type")}</span>
        <select
          value={form.type}
          onChange={(e) => set({ type: e.target.value as RewardForm["type"] })}
          className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md"
        >
          {Object.entries(REWARD_TYPES).map(([k, key]) => (
            <option key={k} value={k}>
              {t(key)}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm">
        <span className="font-medium text-gray-700">{t("loyalty.screen.cost")}</span>
        <input
          type="number"
          min={1}
          required
          value={form.pointsCost}
          onChange={(e) => set({ pointsCost: e.target.value })}
          className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md"
        />
      </label>

      {form.type === "discount" && (
        <fieldset className="space-y-2 text-sm sm:col-span-2">
          <legend className="font-medium text-gray-700">{t("loyalty.screen.discount_kind")}</legend>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <label className="inline-flex items-center gap-2">
              <input
                type="radio"
                name="discountKind"
                checked={form.discountKind === "percent"}
                onChange={() => set({ discountKind: "percent" })}
              />
              <input
                type="number"
                min={1}
                max={100}
                aria-label={t("loyalty.screen.discount_percent")}
                value={form.percent}
                disabled={form.discountKind !== "percent"}
                onChange={(e) => set({ percent: e.target.value })}
                className="w-20 px-2 py-1 border border-gray-300 rounded-md disabled:bg-gray-100"
              />
              %
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="radio"
                name="discountKind"
                checked={form.discountKind === "amount"}
                onChange={() => set({ discountKind: "amount" })}
              />
              <input
                inputMode="decimal"
                placeholder="5,00"
                aria-label={t("loyalty.screen.discount_amount")}
                value={form.euros}
                disabled={form.discountKind !== "amount"}
                onChange={(e) => set({ euros: e.target.value })}
                className="w-24 px-2 py-1 border border-gray-300 rounded-md disabled:bg-gray-100"
              />
              {currencySymbol(money)}
            </label>
          </div>
        </fieldset>
      )}
      {form.type === "free_service" && (
        <select
          required
          value={form.freeServiceId}
          onChange={(e) => set({ freeServiceId: e.target.value })}
          className="px-3 py-2 border border-gray-300 rounded-md text-sm sm:col-span-2"
        >
          <option value="">{t("loyalty.screen.choose_service")}</option>
          {services.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      )}
      {form.type === "product" && (
        <div className="space-y-1 sm:col-span-2">
          <select
            required
            aria-label={t("loyalty.choose_product")}
            value={form.productId}
            onChange={(e) => set({ productId: e.target.value })}
            className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm"
          >
            <option value="">{t("loyalty.choose_product")}</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <p className="text-xs text-gray-500">{t("loyalty.product_gift_help", { zero: formatMoneyShort(0, money) })}</p>
        </div>
      )}
      {form.type === "voucher" && (
        <label className="block text-sm sm:col-span-2">
          <span className="font-medium text-gray-700">{t("loyalty.gift_description")}</span>
          <input
            maxLength={1000}
            placeholder={t("loyalty.gift_description_placeholder")}
            value={form.description}
            onChange={(e) => set({ description: e.target.value })}
            className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md"
          />
          <span className="mt-1 block text-xs text-gray-500">{t("loyalty.other_gift_help", { zero: formatMoneyShort(0, money) })}</span>
        </label>
      )}

      <label className="block text-sm">
        <span className="font-medium text-gray-700">{t("loyalty.screen.max_redemptions")}</span>
        <input
          type="number"
          min={1}
          placeholder={t("loyalty.screen.no_limit")}
          value={form.maxRedemptions}
          onChange={(e) => set({ maxRedemptions: e.target.value })}
          className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md"
        />
        <span className="mt-1 block text-xs text-gray-500">{t("loyalty.screen.max_redemptions_help")}</span>
      </label>
      <label className="block text-sm">
        <span className="font-medium text-gray-700">{t("loyalty.screen.valid_until")}</span>
        <input
          type="date"
          value={form.expiresOn}
          onChange={(e) => set({ expiresOn: e.target.value })}
          className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md"
        />
        <span className="mt-1 block text-xs text-gray-500">{t("loyalty.screen.valid_until_help")}</span>
      </label>
      {showActive && (
        <label className="inline-flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={form.isActive} onChange={(e) => set({ isActive: e.target.checked })} />
          {t("loyalty.screen.active_redeemable")}
        </label>
      )}
    </div>
  );
}

/** A dialog in the panel's style (as in Tarjetas regalo): Escape or a click outside closes it. */
function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const t = useTranslations();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="bg-white rounded-lg shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-semibold text-gray-900">{title}</h2>
          <button type="button" onClick={onClose} aria-label={t("common.close")} className="text-gray-500 hover:text-gray-800">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function TiersSection({
  program,
  onChange,
  onError,
}: {
  program: LoyaltyProgram;
  onChange: () => void;
  onError: (e: string | null) => void;
}) {
  const t = useTranslations();
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [minPoints, setMinPoints] = useState(500);
  const [multiplier, setMultiplier] = useState(1.5);
  // The level being edited, in its own dialog.
  const [editing, setEditing] = useState<LoyaltyTier | null>(null);
  const [edit, setEdit] = useState({ name: "", minPoints: "0", multiplier: "1" });
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const openEdit = (tier: LoyaltyTier) => {
    setEditing(tier);
    setEdit({ name: tier.name, minPoints: String(tier.minPoints), multiplier: String(tier.pointsMultiplier) });
    setEditError(null);
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const min = Number(edit.minPoints);
    const mult = Number(edit.multiplier.replace(",", "."));
    if (!edit.name.trim()) return setEditError(t("loyalty.screen.tier_name_required"));
    if (!Number.isInteger(min) || min < 0) return setEditError(t("loyalty.screen.tier_points_integer"));
    if (!(mult >= 1 && mult <= 10)) return setEditError(t("loyalty.screen.tier_multiplier_range"));
    setSavingEdit(true);
    try {
      await apiClient.updateLoyaltyTier(editing.id, { name: edit.name.trim(), minPoints: min, pointsMultiplier: mult });
      setEditing(null);
      toast({ title: t("loyalty.tier_saved") });
      onChange();
    } catch (err) {
      setEditError(errorText(err, t));
    } finally {
      setSavingEdit(false);
    }
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiClient.createLoyaltyTier({ name, minPoints, pointsMultiplier: multiplier });
      setName("");
      onError(null);
      onChange();
    } catch (err) {
      onError(errorText(err, t));
    }
  };

  return (
    <section className="bg-white rounded-lg shadow p-6 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold text-gray-900">{t("loyalty.screen.tiers_title")}</h2>
        <span className="rounded-full bg-violet-50 px-2 py-0.5 text-xs font-medium text-violet-700">
          {t("loyalty.tiers_never_down")}
        </span>
      </div>
      <p className="text-sm text-gray-500">{t("loyalty.tiers_help")}</p>
      {program.tiers.length > 0 && (
        <ul className="divide-y divide-gray-100">
          {program.tiers.map((tier) => (
            <li key={tier.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span>
                <RichText
                  text={t("loyalty.screen.tier_row")}
                  params={{ name: tier.name, points: tier.minPoints, multiplier: tier.pointsMultiplier }}
                  marks={bold}
                />
              </span>
              <span className="flex items-center gap-3">
                <button
                  aria-label={`${t("loyalty.tier_edit")} ${tier.name}`}
                  onClick={() => openEdit(tier)}
                  className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-800"
                >
                  <Pencil className="w-4 h-4" /> {t("loyalty.screen.edit")}
                </button>
                <button
                  aria-label={t("loyalty.screen.delete_tier")}
                  onClick={async () => {
                    try {
                      await apiClient.deleteLoyaltyTier(tier.id);
                      onChange();
                    } catch (err) {
                      onError(errorText(err, t));
                    }
                  }}
                  className="text-red-600 hover:text-red-800"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <Modal title={t("loyalty.tier_edit_title", { name: editing.name })} onClose={() => !savingEdit && setEditing(null)}>
          <form onSubmit={saveEdit} className="space-y-3 text-sm">
            <label className="block">
              <span className="font-medium text-gray-700">{t("loyalty.tier_name")}</span>
              <input
                required
                maxLength={60}
                value={edit.name}
                onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md"
              />
            </label>
            <label className="block">
              <span className="font-medium text-gray-700">{t("loyalty.tier_min_points")}</span>
              <input
                type="number"
                min={0}
                required
                value={edit.minPoints}
                onChange={(e) => setEdit({ ...edit, minPoints: e.target.value })}
                className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md"
              />
            </label>
            <label className="block">
              <span className="font-medium text-gray-700">{t("loyalty.tier_multiplier")}</span>
              <input
                type="number"
                min={1}
                max={10}
                step={0.1}
                required
                value={edit.multiplier}
                onChange={(e) => setEdit({ ...edit, multiplier: e.target.value })}
                className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md"
              />
            </label>
            <p className="text-xs text-gray-500">{t("loyalty.tiers_never_down")}.</p>
            {editError && (
              <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-red-700">
                {editError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditing(null)} disabled={savingEdit} className="px-3 py-1.5 border rounded-md">
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="px-3 py-1.5 bg-blue-600 text-white rounded-md disabled:opacity-50"
              >
                {savingEdit ? t("loyalty.saving") : t("loyalty.save")}
              </button>
            </div>
          </form>
        </Modal>
      )}
      <form onSubmit={add} className="flex flex-wrap items-center gap-2 text-sm">
        <input
          required
          placeholder={t("loyalty.screen.tier_name_placeholder")}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="px-3 py-1.5 border border-gray-300 rounded-md"
        />
        {t("loyalty.screen.tier_from")}
        <input
          type="number"
          min={0}
          value={minPoints}
          onChange={(e) => setMinPoints(Number(e.target.value) || 0)}
          className="w-24 px-2 py-1.5 border border-gray-300 rounded-md"
        />
        {t("loyalty.screen.tier_points_times")}
        <input
          type="number"
          min={1}
          max={10}
          step={0.1}
          value={multiplier}
          onChange={(e) => setMultiplier(Number(e.target.value) || 1)}
          className="w-20 px-2 py-1.5 border border-gray-300 rounded-md"
        />
        <button type="submit" className="px-3 py-1.5 border border-gray-300 rounded-md hover:bg-gray-50">
          {t("loyalty.screen.add_tier")}
        </button>
      </form>
    </section>
  );
}

function MembersSection({ onError }: { onError: (e: string | null) => void }) {
  const t = useLatestT();
  const money = useSalonMoney();
  const dateLocale = useSalonDateLocale();
  const [members, setMembers] = useState<LoyaltyMemberRow[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [clients, setClients] = useState<Array<{ id: string; firstName: string; lastName: string; email?: string }>>([]);
  const [clientQuery, setClientQuery] = useState("");

  const load = useCallback(
    async (q?: string) => {
      try {
        setLoading(true);
        setMembers(await apiClient.getLoyaltyMembers(q));
      } catch (err) {
        onError(errorText(err, t));
      } finally {
        setLoading(false);
      }
    },
    [onError, t],
  );

  useEffect(() => {
    load();
    apiClient
      .getClients()
      .then((c: any[]) => setClients(c))
      .catch(() => setClients([]));
  }, [load]);

  const memberIds = new Set(members.map((m) => m.client.id));
  const candidates = clientQuery.trim()
    ? clients
        .filter((c) => !memberIds.has(c.id))
        .filter((c) =>
          `${c.firstName} ${c.lastName} ${c.email ?? ""}`.toLowerCase().includes(clientQuery.trim().toLowerCase()),
        )
        .slice(0, 8)
    : [];

  const enroll = async (clientId: string) => {
    try {
      await apiClient.enrollLoyaltyMember(clientId);
      setClientQuery("");
      onError(null);
      load(search);
    } catch (err) {
      onError(errorText(err, t));
    }
  };

  // The member whose points are being adjusted, in the dialog.
  const [adjusting, setAdjusting] = useState<LoyaltyMemberRow | null>(null);

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-lg shadow p-4 space-y-2">
        <label className="block text-sm font-medium text-gray-700">{t("loyalty.screen.enroll_title")}</label>
        <input
          value={clientQuery}
          onChange={(e) => setClientQuery(e.target.value)}
          placeholder={t("loyalty.screen.enroll_placeholder")}
          className="w-full max-w-md px-3 py-2 border border-gray-300 rounded-md"
        />
        {candidates.length > 0 && (
          <ul className="max-w-md divide-y divide-gray-100 rounded-md border border-gray-200">
            {candidates.map((c) => (
              <li key={c.id} className="flex items-center justify-between px-3 py-2 text-sm">
                <span>
                  {c.firstName} {c.lastName}
                  {c.email && <span className="text-gray-500"> · {c.email}</span>}
                </span>
                <button onClick={() => enroll(c.id)} className="text-blue-600 hover:text-blue-800">
                  {t("loyalty.screen.enroll")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="bg-white rounded-lg shadow overflow-hidden">
        <div className="flex items-center gap-2 border-b border-gray-100 p-4">
          <Search className="w-4 h-4 text-gray-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && load(search)}
            placeholder={t("loyalty.screen.search_members")}
            className="flex-1 outline-none text-sm"
          />
          {loading && <Loader2 className="w-4 h-4 animate-spin text-gray-400" />}
        </div>
        {members.length === 0 ? (
          <p className="p-8 text-center text-sm text-gray-500">{t("loyalty.screen.no_members")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-[720px] w-full divide-y divide-gray-200 text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500">
                <tr>
                  <th className="px-4 py-3 text-left">{t("loyalty.screen.col_client")}</th>
                  <th className="px-4 py-3 text-left">{t("loyalty.screen.col_points")}</th>
                  <th className="px-4 py-3 text-left">{t("loyalty.screen.col_lifetime")}</th>
                  <th className="px-4 py-3 text-left">{t("loyalty.screen.col_spent")}</th>
                  <th className="px-4 py-3 text-left">{t("loyalty.screen.col_joined")}</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {members.map((m) => (
                  <tr key={m.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3">
                      <a href={`/dashboard/clients/${m.client.id}`} className="font-medium text-gray-900 hover:underline">
                        {m.client.firstName} {m.client.lastName}
                      </a>
                      <div className="text-gray-500">{m.client.email ?? m.client.phone ?? ""}</div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <Star className="w-4 h-4 inline text-yellow-500 mr-1" />
                      <strong
                        className={balanceClass(m.currentPoints)}
                        title={isNegativeBalance(m.currentPoints) ? t("loyalty.negative_balance_help") : undefined}
                      >
                        {m.currentPoints}
                      </strong>
                      {isNegativeBalance(m.currentPoints) && (
                        <span className="ml-1 text-xs text-red-700">{t("loyalty.negative_balance")}</span>
                      )}
                      {m.tier && <span className="ml-2 text-xs text-gray-500">{m.tier.name}</span>}
                    </td>
                    <td className="px-4 py-3">{m.lifetimePoints}</td>
                    <td className="px-4 py-3">{euros(Math.round(Number(m.totalSpent) * 100), money)}</td>
                    <td className="px-4 py-3 text-gray-500">
                      {new Date(m.joinedAt).toLocaleDateString(dateLocale)}
                      {m.enrolledVia && (
                        <span className="block text-xs">
                          {["auto", "portal", "staff"].includes(m.enrolledVia)
                            ? t(`loyalty.screen.enrolled_via.${m.enrolledVia}`)
                            : m.enrolledVia}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button onClick={() => setAdjusting(m)} className="text-blue-600 hover:text-blue-800">
                        {t("loyalty.screen.adjust")}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {adjusting && (
        <AdjustPointsDialog
          member={adjusting}
          onClose={() => setAdjusting(null)}
          onDone={() => {
            setAdjusting(null);
            load(search);
          }}
        />
      )}
    </div>
  );
}

/** A manual correction of a member's points: how many, add or take, and why (it stays in their history). */
function AdjustPointsDialog({
  member,
  onClose,
  onDone,
}: {
  member: LoyaltyMemberRow;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations();
  const { toast } = useToast();
  const [amount, setAmount] = useState("");
  const [sign, setSign] = useState<"add" | "take">("add");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const name = `${member.client.firstName} ${member.client.lastName ?? ""}`.trim();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const out = adjustmentOf(amount, sign, reason, member.currentPoints, t);
    if (!out.ok) {
      setError(out.error);
      return;
    }
    setSaving(true);
    try {
      await apiClient.adjustLoyaltyPoints(member.id, out.points, out.reason);
      toast({
        title:
          out.points > 0
            ? t("loyalty.screen.points_added", { points: pointsText(out.points, t), name })
            : t("loyalty.screen.points_taken", { points: pointsText(-out.points, t), name }),
      });
      onDone();
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={t("loyalty.screen.adjust_title", { name })} onClose={() => !saving && onClose()}>
      <form onSubmit={submit} className="space-y-4 text-sm">
        <p className="text-gray-600">
          <RichText text={t("loyalty.screen.adjust_intro")} params={{ points: pointsText(member.currentPoints, t) }} marks={bold} />
        </p>
        <fieldset className="flex flex-wrap gap-x-6 gap-y-2">
          <legend className="sr-only">{t("loyalty.screen.add_or_take")}</legend>
          <label className="inline-flex items-center gap-2">
            <input type="radio" name="adjustSign" checked={sign === "add"} onChange={() => setSign("add")} />
            {t("loyalty.screen.add_option")}
          </label>
          <label className="inline-flex items-center gap-2">
            <input type="radio" name="adjustSign" checked={sign === "take"} onChange={() => setSign("take")} />
            {t("loyalty.screen.take_option")}
          </label>
        </fieldset>
        <label className="block">
          <span className="font-medium text-gray-700">{t("loyalty.points")}</span>
          <input
            type="number"
            min={1}
            required
            autoFocus
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md"
          />
        </label>
        <label className="block">
          <span className="font-medium text-gray-700">{t("loyalty.screen.reason")}</span>
          <input
            required
            maxLength={300}
            placeholder={t("loyalty.screen.reason_placeholder")}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md"
          />
          <span className="mt-1 block text-xs text-gray-500">{t("loyalty.screen.reason_help")}</span>
        </label>
        {error && (
          <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-red-700">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={saving} className="px-3 py-1.5 border rounded-md">
            {t("common.cancel")}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-3 py-1.5 bg-blue-600 text-white rounded-md disabled:opacity-50"
          >
            {saving ? t("loyalty.saving") : sign === "add" ? t("loyalty.screen.add_points") : t("loyalty.screen.take_points")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
