"use client";

import { useState, useEffect } from "react";
import {
  Gift,
  Plus,
  Search,
  Eye,
  Power,
  CheckCircle2,
  XCircle,
  Clock,
  Loader2,
  Copy,
} from "lucide-react";
import apiClient from "@/lib/api";
import { PlanGate } from "@/components/billing/PlanGate";
import { useToast } from "@/components/ui/use-toast";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { RichText, bold } from "@/components/rich-text";
import { useTranslations } from "@/lib/use-translation";
import { useSalonDateLocale, useSalonMoney } from "@/lib/salon-money";
import { currencySymbol, formatMoneyShort } from "@/lib/money-format";
import {
  giftCardMovementLabels,
  giftCardStatusLabels,
  canDeactivate,
  canReactivate,
  createdEmailNote,
  defaultGiftCardExpiry,
  formatCents,
  formatDay,
  giftCardStatusOf,
  giftCardsPlanNote,
  todayDay,
  type GiftCardStatus,
} from "@/lib/gift-cards";

interface GiftCardRow {
  id: string;
  code: string;
  initialAmount: number;
  currentBalance: number;
  isActive: boolean;
  expiresAt: string | null;
  /** Salon calendar day the card is valid until ("YYYY-MM-DD"). */
  expiresOn?: string | null;
  status?: GiftCardStatus;
  recipientName: string | null;
  recipientEmail: string | null;
  message: string | null;
  createdAt: string;
}

interface GiftCardMovement {
  id: string;
  createdAt: string;
  type: string;
  amount: number;
  balanceAfter: number | null;
  note: string | null;
  createdByName: string | null;
}

interface GiftCardDetail extends GiftCardRow {
  transactions: GiftCardMovement[];
}

const errorText = (err: any) => err?.response?.data?.message ?? err?.message;

export default function GiftCardsPage() {
  const { toast } = useToast();
  const t = useTranslations();
  const money = useSalonMoney();
  const dateLocale = useSalonDateLocale();
  // The card about to be deactivated, confirmed in the panel's dialog.
  const [pendingDeactivate, setPendingDeactivate] = useState<GiftCardRow | null>(null);
  const [deactivating, setDeactivating] = useState(false);
  const [items, setItems] = useState<GiftCardRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [showRedeem, setShowRedeem] = useState(false);
  const [selected, setSelected] = useState<GiftCardRow | null>(null);
  const [detail, setDetail] = useState<GiftCardDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [createEmail, setCreateEmail] = useState("");
  const limit = 20;

  useEffect(() => {
    loadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  const loadList = async () => {
    try {
      setLoading(true);
      const data = await apiClient.listGiftCards({ page, limit });
      setItems(data.items || []);
      setTotal(data.total || 0);
    } catch (err: any) {
      toast({
        title: t("giftCards.load_error"),
        description: errorText(err) ?? t("giftCards.try_again"),
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const openDetail = async (id: string) => {
    setDetailLoading(true);
    try {
      setDetail(await apiClient.getGiftCard(id));
    } catch (err: any) {
      toast({
        title: t("giftCards.open_error"),
        description: errorText(err),
        variant: "destructive",
      });
    } finally {
      setDetailLoading(false);
    }
  };

  const handleCreate = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const euros = parseFloat(form.get("initialAmount") as string);
    if (Number.isNaN(euros) || euros < 1) {
      toast({
        title: t("giftCards.invalid_amount"),
        description: t("giftCards.min_amount", { amount: formatMoneyShort(1, money) }),
        variant: "destructive",
      });
      return;
    }
    const recipientEmail = ((form.get("recipientEmail") as string) || "").trim() || undefined;
    try {
      const created = await apiClient.createGiftCard({
        initialAmount: Math.round(euros * 100),
        recipientName: (form.get("recipientName") as string) || undefined,
        recipientEmail,
        message: (form.get("message") as string) || undefined,
        // Empty: the server applies the default validity.
        expiresAt: (form.get("expiresAt") as string) || undefined,
        sendEmail: recipientEmail ? form.get("sendEmail") === "on" : undefined,
      });
      setShowCreate(false);
      setCreateEmail("");
      await loadList();
      toast({
        title: t("giftCards.created", { code: created?.code ?? "" }),
        description: createdEmailNote(created?.emailSent, recipientEmail, t),
        variant: created?.emailSent === false ? "destructive" : undefined,
      });
    } catch (err: any) {
      toast({
        title: t("giftCards.create_error"),
        description: errorText(err),
        variant: "destructive",
      });
    }
  };

  const handleLookup = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const code = (form.get("code") as string).trim();
    if (!code) return;
    try {
      const card = await apiClient.lookupGiftCard(code);
      setSelected(card);
      setShowRedeem(true);
    } catch (err: any) {
      toast({
        title: t("giftCards.not_found"),
        description: errorText(err),
        variant: "destructive",
      });
    }
  };

  const confirmRedeem = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selected) return;
    const form = new FormData(e.currentTarget);
    const euros = parseFloat(form.get("amount") as string);
    if (Number.isNaN(euros) || euros <= 0) return;
    try {
      const after = await apiClient.redeemGiftCard({
        giftCardId: selected.id,
        amount: Math.round(euros * 100),
        note: (form.get("note") as string) || undefined,
      });
      setShowRedeem(false);
      setSelected(null);
      await loadList();
      toast({
        title: t("giftCards.applied"),
        description: t("giftCards.remaining_balance", { amount: formatCents(after?.currentBalance ?? 0, money) }),
      });
    } catch (err: any) {
      toast({
        title: t("giftCards.apply_error"),
        description: errorText(err),
        variant: "destructive",
      });
    }
  };

  const changeExpiry = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!detail) return;
    const day = (new FormData(e.currentTarget).get("expiresAt") as string) || null;
    try {
      await apiClient.updateGiftCard(detail.id, { expiresAt: day });
      await Promise.all([openDetail(detail.id), loadList()]);
      toast({ title: day ? t("giftCards.valid_until_day", { date: formatDay(day, dateLocale) }) : t("giftCards.no_expiry_date") });
    } catch (err: any) {
      toast({
        title: t("giftCards.expiry_error"),
        description: errorText(err),
        variant: "destructive",
      });
    }
  };

  const performDeactivate = async () => {
    if (!pendingDeactivate) return;
    setDeactivating(true);
    try {
      await apiClient.deleteGiftCard(pendingDeactivate.id);
      await loadList();
      if (detail?.id === pendingDeactivate.id) await openDetail(detail.id);
    } catch (err: any) {
      toast({
        title: t("common.error"),
        description: errorText(err),
        variant: "destructive",
      });
    } finally {
      setDeactivating(false);
      setPendingDeactivate(null);
    }
  };

  const reactivate = async (id: string) => {
    try {
      await apiClient.updateGiftCard(id, { isActive: true });
      await loadList();
      if (detail?.id === id) await openDetail(id);
      toast({ title: t("giftCards.reactivated") });
    } catch (err: any) {
      toast({ title: t("common.error"), description: errorText(err), variant: "destructive" });
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <PlanGate feature="gift_cards">
      <div className="p-4 sm:p-6 space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <Gift className="w-6 h-6" /> {t("giftCards.title")}
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              {t("giftCards.intro", { planNote: giftCardsPlanNote(t) })}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowRedeem(true)}
              className="inline-flex items-center gap-2 px-3 py-2 text-sm rounded-md border border-violet-300 hover:bg-violet-50"
            >
              <Search className="w-4 h-4" /> {t("giftCards.redeem")}
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-2 px-3 py-2 text-sm rounded-md bg-violet-700 text-white hover:bg-violet-800"
            >
              <Plus className="w-4 h-4" /> {t("giftCards.new_card")}
            </button>
          </div>
        </header>

        <section className="rounded-lg border bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="border-b bg-gray-50 text-left">
                <tr>
                  <th className="px-3 py-2">{t("giftCards.col_code")}</th>
                  <th className="px-3 py-2">{t("giftCards.col_recipient")}</th>
                  <th className="px-3 py-2 text-right">{t("giftCards.col_balance")}</th>
                  <th className="px-3 py-2 text-right">{t("giftCards.col_initial")}</th>
                  <th className="px-3 py-2">{t("giftCards.valid_until")}</th>
                  <th className="px-3 py-2">{t("common.status")}</th>
                  <th className="px-3 py-2 text-right">{t("giftCards.col_actions")}</th>
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr>
                    <td colSpan={7} className="px-3 py-8 text-center">
                      <Loader2 className="w-5 h-5 animate-spin inline mr-2" />
                      {t("giftCards.loading")}
                    </td>
                  </tr>
                )}
                {!loading && items.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-3 py-8 text-center text-muted-foreground">
                      {t("giftCards.empty")}
                    </td>
                  </tr>
                )}
                {!loading &&
                  items.map((gc) => {
                    const status = giftCardStatusOf(gc);
                    return (
                      <tr key={gc.id} className="border-b last:border-b-0">
                        <td className="px-3 py-2 font-mono text-xs whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(gc.code);
                              toast({ title: t("giftCards.code_copied") });
                            }}
                            className="inline-flex items-center gap-1 hover:underline"
                            title={t("giftCards.copy")}
                          >
                            <Copy className="w-3 h-3" /> {gc.code}
                          </button>
                        </td>
                        <td className="px-3 py-2">
                          {gc.recipientName || "—"}
                          {gc.recipientEmail && (
                            <span className="block text-xs text-muted-foreground">
                              {gc.recipientEmail}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          {formatCents(gc.currentBalance, money)}
                        </td>
                        <td className="px-3 py-2 text-right text-muted-foreground whitespace-nowrap">
                          {formatCents(gc.initialAmount, money)}
                        </td>
                        <td className="px-3 py-2 text-xs whitespace-nowrap">
                          {gc.expiresOn !== undefined
                            ? formatDay(gc.expiresOn, dateLocale)
                            : gc.expiresAt
                              ? new Date(gc.expiresAt).toLocaleDateString(dateLocale)
                              : "—"}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <StatusBadge status={status} />
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => openDetail(gc.id)}
                              className="inline-flex items-center gap-1 text-xs text-violet-700 hover:underline"
                            >
                              <Eye className="w-3 h-3" /> {t("giftCards.view")}
                            </button>
                            {canDeactivate(status) && (
                              <button
                                type="button"
                                onClick={() => setPendingDeactivate(gc)}
                                className="inline-flex items-center gap-1 text-xs text-red-600 hover:underline"
                              >
                                <Power className="w-3 h-3" /> {t("giftCards.deactivate")}
                              </button>
                            )}
                            {canReactivate(status) && (
                              <button
                                type="button"
                                onClick={() => reactivate(gc.id)}
                                className="inline-flex items-center gap-1 text-xs text-violet-700 hover:underline"
                              >
                                <Power className="w-3 h-3" /> {t("giftCards.reactivate")}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs text-muted-foreground border-t">
            <span>
              {t(total === 1 ? "giftCards.count_one" : "giftCards.count_other", { count: total })}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-2 py-1 rounded border disabled:opacity-50"
                aria-label={t("giftCards.previous_page")}
              >
                ←
              </button>
              <span>
                {t("giftCards.page_of", { page, totalPages })}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="px-2 py-1 rounded border disabled:opacity-50"
                aria-label={t("giftCards.next_page")}
              >
                →
              </button>
            </div>
          </div>
        </section>

        {/* Create modal */}
        {showCreate && (
          <Modal title={t("giftCards.new_card")} onClose={() => setShowCreate(false)}>
            <form onSubmit={handleCreate} className="space-y-3">
              <Field label={t("giftCards.amount_label", { currency: currencySymbol(money) })} name="initialAmount" type="number" min="1" max="10000" step="0.01" required />
              <Field label={t("giftCards.recipient_name_label")} name="recipientName" maxLength={120} />
              <Field
                label={t("giftCards.recipient_email_label")}
                name="recipientEmail"
                type="email"
                value={createEmail}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCreateEmail(e.target.value)}
              />
              <label className={`flex items-center gap-2 text-sm ${createEmail.trim() ? "" : "opacity-50"}`}>
                <input type="checkbox" name="sendEmail" defaultChecked disabled={!createEmail.trim()} />
                {t("giftCards.send_by_email")}
              </label>
              <Field label={t("giftCards.message")} name="message" textarea maxLength={500} />
              <Field
                label={t("giftCards.valid_until")}
                name="expiresAt"
                type="date"
                min={todayDay()}
                defaultValue={defaultGiftCardExpiry()}
                required
              />
              <p className="text-xs text-muted-foreground -mt-2">
                {t("giftCards.expiry_hint")}
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-3 py-2 text-sm rounded border"
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="submit"
                  className="px-3 py-2 text-sm rounded bg-violet-700 text-white hover:bg-violet-800"
                >
                  {t("common.create")}
                </button>
              </div>
            </form>
          </Modal>
        )}

        {/* Redeem / lookup modal */}
        {showRedeem && !selected && (
          <Modal title={t("giftCards.redeem_title")} onClose={() => setShowRedeem(false)}>
            <form onSubmit={handleLookup} className="space-y-3">
              <Field label={t("giftCards.col_code")} name="code" required placeholder={t("giftCards.code_placeholder")} />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowRedeem(false)}
                  className="px-3 py-2 text-sm rounded border"
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="submit"
                  className="px-3 py-2 text-sm rounded bg-violet-700 text-white hover:bg-violet-800"
                >
                  {t("common.search")}
                </button>
              </div>
            </form>
          </Modal>
        )}

        {showRedeem && selected && (
          <Modal
            title={t("giftCards.apply_title", { code: selected.code })}
            onClose={() => {
              setShowRedeem(false);
              setSelected(null);
            }}
          >
            <form onSubmit={confirmRedeem} className="space-y-3">
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">
                  <RichText
                    text={t("giftCards.available_balance", { amount: formatCents(selected.currentBalance, money) })}
                    marks={bold}
                  />
                </span>
                <StatusBadge status={giftCardStatusOf(selected)} />
              </div>
              {selected.expiresOn && (
                <p className="text-xs text-muted-foreground">
                  {t("giftCards.valid_until_day", { date: formatDay(selected.expiresOn, dateLocale) })}
                </p>
              )}
              <Field
                label={t("giftCards.apply_amount_label", { currency: currencySymbol(money) })}
                name="amount"
                type="number"
                min="0.01"
                max={(selected.currentBalance / 100).toFixed(2)}
                step="0.01"
                required
              />
              <Field label={t("giftCards.note_optional")} name="note" maxLength={500} />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowRedeem(false);
                    setSelected(null);
                  }}
                  className="px-3 py-2 text-sm rounded border"
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="submit"
                  disabled={giftCardStatusOf(selected) !== "active"}
                  className="px-3 py-2 text-sm rounded bg-violet-700 text-white hover:bg-violet-800 disabled:opacity-50"
                >
                  {t("giftCards.apply")}
                </button>
              </div>
            </form>
          </Modal>
        )}

        {/* Detail: the card and its movements */}
        {(detail || detailLoading) && (
          <Modal
            title={detail ? t("giftCards.detail_title", { code: detail.code }) : t("giftCards.detail_title_loading")}
            onClose={() => setDetail(null)}
            wide
          >
            {!detail ? (
              <div className="py-8 text-center">
                <Loader2 className="w-5 h-5 animate-spin inline mr-2" />
                {t("giftCards.loading")}
              </div>
            ) : (
              <div className="space-y-4">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                  <dt className="text-muted-foreground">{t("common.status")}</dt>
                  <dd>
                    <StatusBadge status={giftCardStatusOf(detail)} />
                  </dd>
                  <dt className="text-muted-foreground">{t("giftCards.col_balance")}</dt>
                  <dd>
                    <RichText
                      text={t("giftCards.balance_of", {
                        amount: formatCents(detail.currentBalance, money),
                        initial: formatCents(detail.initialAmount, money),
                      })}
                      marks={bold}
                    />
                  </dd>
                  <dt className="text-muted-foreground">{t("giftCards.valid_until")}</dt>
                  <dd>{detail.expiresOn ? formatDay(detail.expiresOn, dateLocale) : t("giftCards.no_expiry")}</dd>
                  <dt className="text-muted-foreground">{t("giftCards.for")}</dt>
                  <dd className="break-words">
                    {detail.recipientName || "—"}
                    {detail.recipientEmail && (
                      <span className="block text-xs text-muted-foreground">{detail.recipientEmail}</span>
                    )}
                  </dd>
                  {detail.message && (
                    <>
                      <dt className="text-muted-foreground">{t("giftCards.message")}</dt>
                      <dd className="whitespace-pre-line break-words">{detail.message}</dd>
                    </>
                  )}
                </dl>

                <form
                  key={detail.expiresOn ?? "none"}
                  onSubmit={changeExpiry}
                  className="flex flex-wrap items-end gap-2"
                >
                  <Field
                    label={t("giftCards.change_expiry")}
                    name="expiresAt"
                    type="date"
                    min={todayDay()}
                    defaultValue={detail.expiresOn ?? ""}
                  />
                  <button type="submit" className="px-3 py-1.5 text-sm rounded border hover:bg-gray-50">
                    {t("giftCards.save_date")}
                  </button>
                </form>

                <div>
                  <h3 className="font-medium text-sm mb-2">{t("giftCards.movements")}</h3>
                  <div className="overflow-x-auto rounded border">
                    <table className="w-full min-w-[560px] text-sm">
                      <thead className="bg-gray-50 text-left border-b">
                        <tr>
                          <th className="px-3 py-2">{t("common.date")}</th>
                          <th className="px-3 py-2">{t("giftCards.col_type")}</th>
                          <th className="px-3 py-2 text-right">{t("common.amount")}</th>
                          <th className="px-3 py-2 text-right">{t("giftCards.col_balance")}</th>
                          <th className="px-3 py-2">{t("giftCards.col_who")}</th>
                          <th className="px-3 py-2">{t("giftCards.col_note")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.transactions.length === 0 && (
                          <tr>
                            <td colSpan={6} className="px-3 py-4 text-center text-muted-foreground">
                              {t("giftCards.no_movements")}
                            </td>
                          </tr>
                        )}
                        {detail.transactions.map((tx) => (
                          <tr key={tx.id} className="border-b last:border-b-0">
                            <td className="px-3 py-2 whitespace-nowrap text-xs">
                              {new Date(tx.createdAt).toLocaleString(dateLocale, {
                                dateStyle: "short",
                                timeStyle: "short",
                              })}
                            </td>
                            <td className="px-3 py-2">{giftCardMovementLabels(t)[tx.type] ?? tx.type}</td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              {tx.type === "applied" ? "−" : "+"}
                              {formatCents(tx.amount, money)}
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              {tx.balanceAfter === null ? "—" : formatCents(tx.balanceAfter, money)}
                            </td>
                            <td className="px-3 py-2">{tx.createdByName ?? "—"}</td>
                            <td className="px-3 py-2 text-xs text-muted-foreground break-words">{tx.note ?? ""}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {canReactivate(giftCardStatusOf(detail)) && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => reactivate(detail.id)}
                      className="inline-flex items-center gap-1 text-sm text-violet-700 hover:underline"
                    >
                      <Power className="w-4 h-4" /> {t("giftCards.reactivate")}
                    </button>
                  </div>
                )}
                {canDeactivate(giftCardStatusOf(detail)) && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => setPendingDeactivate(detail)}
                      className="inline-flex items-center gap-1 text-sm text-red-600 hover:underline"
                    >
                      <Power className="w-4 h-4" /> {t("giftCards.deactivate")}
                    </button>
                  </div>
                )}
              </div>
            )}
          </Modal>
        )}

        <ConfirmDialog
          open={!!pendingDeactivate}
          title={t("giftCards.deactivate_title", { code: pendingDeactivate?.code ?? "" })}
          description={
            pendingDeactivate &&
            t("giftCards.deactivate_description", { amount: formatCents(pendingDeactivate.currentBalance, money) })
          }
          confirmLabel={t("giftCards.deactivate_cta")}
          destructive
          loading={deactivating}
          onCancel={() => setPendingDeactivate(null)}
          onConfirm={performDeactivate}
        />
      </div>
    </PlanGate>
  );
}

function StatusBadge({ status }: { status: GiftCardStatus }) {
  const label = giftCardStatusLabels(useTranslations())[status];
  if (status === "active") {
    return (
      <span className="inline-flex items-center gap-1 text-green-700">
        <CheckCircle2 className="w-3 h-3" /> {label}
      </span>
    );
  }
  if (status === "expired") {
    return (
      <span className="inline-flex items-center gap-1 text-amber-700">
        <Clock className="w-3 h-3" /> {label}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-gray-500">
      <XCircle className="w-3 h-3" /> {label}
    </span>
  );
}

function Modal({
  title,
  onClose,
  children,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  const t = useTranslations();
  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`bg-white rounded-lg shadow-xl w-full ${wide ? "max-w-2xl" : "max-w-md"} max-h-[90vh] overflow-y-auto p-5`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-semibold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="text-muted-foreground hover:text-foreground"
          >
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Field({
  label,
  name,
  type = "text",
  textarea,
  ...rest
}: {
  label: string;
  name: string;
  type?: string;
  textarea?: boolean;
  [k: string]: any;
}) {
  return (
    <label className="block">
      <span className="block text-sm font-medium mb-1">{label}</span>
      {textarea ? (
        <textarea
          name={name}
          rows={3}
          className="w-full rounded border px-2 py-1 text-sm"
          {...rest}
        />
      ) : (
        <input
          name={name}
          type={type}
          className="w-full rounded border px-2 py-1 text-sm"
          {...rest}
        />
      )}
    </label>
  );
}
