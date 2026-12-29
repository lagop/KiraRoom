"use client";

import { formatMoneyCents } from "@kira/shared";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Loader2, Plus, Trash2 } from "lucide-react";
import apiClient, { Client, SimilarInvoice } from "@/lib/api";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useSalonDateLocale } from "@/lib/salon-money";
import { useTranslations } from "@/lib/use-translation";
import { useTaxRegime } from "@/lib/use-tax-regime";
import { dayInZone } from "@/lib/invoice-list";
import { IssuerDataBanner } from "@/components/invoices/issuer-data-banner";
import {
  computeInvoiceTotals,
  pricesTaxHintKey,
  withDefaultTaxRate,
  type InvoiceLineAmountsInput,
} from "@/lib/invoice-totals";

interface InvoiceLineForm {
  id: string;
  description: string;
  quantity: string;
  unitPrice: string;
  discountPct: string;
  taxRate: string;
  /** The user typed this line's rate: the salon's default no longer replaces it. */
  taxRateEdited?: boolean;
}

// The rate is the salon's default (Ajustes fiscales), else its regime's: 21 is
// the IVA general rate and is wrong in the Canary Islands (IGIC) and in Ceuta
// and Melilla (IPSI).
const emptyLine = (id: string, defaultTaxRate: number): InvoiceLineForm => ({
  id,
  description: "",
  quantity: "1",
  unitPrice: "0.00",
  discountPct: "0",
  taxRate: String(defaultTaxRate),
});

const EMPTY_ADDRESS = { street: "", postalCode: "", city: "", state: "" };

/**
 * A company's NIF (one letter of these and seven digits): its invoice must
 * carry the address (RD 1619/2012, art. 6.1.e). A person's DNI or NIE does
 * not tell a self-employed worker from a private client, whose address the
 * law does not ask for: for them the form only explains it.
 */
const isCompanyTaxId = (taxId: string) =>
  /^[ABCDEFGHJNPQRSUVW]\d{7}[0-9A-J]$/.test(taxId.toUpperCase().replace(/^ES/, "").replace(/[\s.-]/g, ""));

const inputClassName =
  "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-100";

function parseNumber(value: string) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

// What a line is worth, as typed: the same numbers feed the preview and the
// request, so the totals shown are the ones the server computes. Whether the
// unit price includes the tax is the salon's setting (Ajustes fiscales).
function lineAmounts(
  line: InvoiceLineForm,
  taxIncluded: boolean,
): InvoiceLineAmountsInput {
  return {
    quantity: parseNumber(line.quantity),
    unitPriceCents: Math.round(parseNumber(line.unitPrice) * 100),
    discountPct: parseNumber(line.discountPct),
    taxRate: parseNumber(line.taxRate),
    taxIncluded,
  };
}

function formatMoney(cents: number) {
  return formatMoneyCents(cents);
}

export function InvoiceForm() {
  const t = useTranslations();
  const {
    label: taxLabel,
    defaultRate,
    pricesIncludeTax,
    isError: fiscalSettingsFailed,
  } = useTaxRegime();
  // Unknown until the fiscal settings load: no invoice is sent meanwhile.
  const taxIncluded = pricesIncludeTax === true;
  const taxSettingKnown = pricesIncludeTax !== undefined;
  const router = useRouter();
  const queryClient = useQueryClient();
  const [series, setSeries] = useState("");
  // Today on the salon's calendar: toISOString() is UTC, the day before
  // between midnight and 01:00/02:00 in Madrid.
  const tenant = useQuery({
    queryKey: ["auth", "tenant"],
    queryFn: () => apiClient.getTenant(),
    staleTime: 5 * 60 * 1000,
  });
  const salonTimezone = tenant.data?.timezone || "Europe/Madrid";
  const [issueDate, setIssueDate] = useState(() => dayInZone(Date.now(), "Europe/Madrid"));
  const [issueDateTouched, setIssueDateTouched] = useState(false);
  // The day of the service, when it was another one.
  const [operationDate, setOperationDate] = useState("");
  useEffect(() => {
    if (!issueDateTouched) setIssueDate(dayInZone(Date.now(), salonTimezone));
  }, [salonTimezone, issueDateTouched]);
  const [recipientId, setRecipientId] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [recipientTaxId, setRecipientTaxId] = useState("");
  const [address, setAddress] = useState(EMPTY_ADDRESS);
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<InvoiceLineForm[]>(() => [emptyLine("line-1", defaultRate)]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Recent invoices like this one: asked about before issuing it.
  const [similar, setSimilar] = useState<SimilarInvoice[]>([]);
  const dateLocale = useSalonDateLocale();

  const clients = useQuery<Client[]>({
    queryKey: ["clients"],
    queryFn: () => apiClient.getClients(),
  });

  // Lines start at the regime fallback while the settings load; once they
  // arrive, the lines whose rate nobody typed take the salon's default.
  useEffect(() => {
    if (!taxSettingKnown) return;
    setLines((current) => withDefaultTaxRate(current, defaultRate));
  }, [taxSettingKnown, defaultRate]);

  const totals = useMemo(
    () => computeInvoiceTotals(lines.map((line) => lineAmounts(line, taxIncluded))),
    [lines, taxIncluded],
  );

  const selectClient = (id: string) => {
    setRecipientId(id);
    // Another recipient: the address typed for the one before is not theirs.
    setAddress(EMPTY_ADDRESS);
    const client = clients.data?.find((item) => item.id === id);
    if (client) {
      setRecipientName(`${client.firstName} ${client.lastName}`.trim());
      setRecipientTaxId(client.taxId ?? "");
    }
  };

  const updateLine = (
    id: string,
    field: keyof Omit<InvoiceLineForm, "id" | "taxRateEdited">,
    value: string,
  ) => {
    setLines((current) =>
      current.map((line) =>
        line.id === id
          ? {
              ...line,
              [field]: value,
              ...(field === "taxRate" ? { taxRateEdited: true } : {}),
            }
          : line,
      ),
    );
  };

  const addLine = () => {
    setLines((current) => [
      ...current,
      emptyLine(`line-${Date.now()}-${current.length}`, defaultRate),
    ]);
  };

  const removeLine = (id: string) => {
    setLines((current) => current.filter((line) => line.id !== id));
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    if (!taxSettingKnown) return;

    if (!recipientName.trim()) {
      setError(t("invoices.errors.recipientRequired"));
      return;
    }

    if (isCompanyTaxId(recipientTaxId) && (!address.street.trim() || !address.city.trim())) {
      setError(t("invoices.errors.companyAddressRequired"));
      return;
    }

    const validLines =
      lines.length > 0 &&
      lines.every((line) => {
        const quantity = parseNumber(line.quantity);
        const unitPrice = parseNumber(line.unitPrice);
        const discountPct = parseNumber(line.discountPct);
        const taxRate = parseNumber(line.taxRate);
        return (
          line.description.trim().length > 0 &&
          quantity > 0 &&
          unitPrice >= 0 &&
          discountPct >= 0 &&
          discountPct <= 100 &&
          taxRate >= 0
        );
      });

    if (!validLines) {
      setError(t("invoices.errors.invalidLines"));
      return;
    }

    setIsSubmitting(true);
    // Another invoice with this recipient and total may be this same visit's.
    // It is only a warning: if it cannot be checked, the invoice goes on.
    const alike = await apiClient
      .findSimilarInvoices({
        recipientId: recipientId || undefined,
        recipientName: recipientName.trim(),
        recipientTaxId: recipientTaxId.trim() || undefined,
        totalCents: totals.totalCents,
      })
      .catch(() => [] as SimilarInvoice[]);
    if (alike.length) {
      setSimilar(alike);
      setIsSubmitting(false);
      return;
    }
    await create();
  };

  const create = async () => {
    setSimilar([]);
    setIsSubmitting(true);
    try {
      await apiClient.createInvoice({
        series: series.trim() || undefined,
        issueDate: issueDate || undefined,
        operationDate: operationDate || undefined,
        recipientType: "client",
        recipientId: recipientId || undefined,
        recipientName: recipientName.trim(),
        recipientTaxId: recipientTaxId.trim().toUpperCase() || undefined,
        ...(Object.values(address).some((v) => v.trim())
          ? {
              recipientAddress: Object.fromEntries(
                Object.entries(address)
                  .map(([key, value]) => [key, value.trim()])
                  .filter(([, value]) => value),
              ),
            }
          : {}),
        // taxIncluded always sent, true or false: the server never
        // guesses what the form meant.
        lines: lines.map((line) => {
          const amounts = lineAmounts(line, taxIncluded);
          return {
            description: line.description.trim(),
            quantity: amounts.quantity,
            unitPriceCents: amounts.unitPriceCents,
            discountPct: amounts.discountPct,
            taxRate: amounts.taxRate,
            taxIncluded,
          };
        }),
        notes: notes.trim() || undefined,
      });
      await queryClient.invalidateQueries({ queryKey: ["invoices"] });
      router.push("/dashboard/billing/invoices");
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : t("invoices.errors.createFailed"),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <IssuerDataBanner />
      <ConfirmDialog
        open={similar.length > 0}
        title={t("invoices.similar.title")}
        description={
          <>
            <p>{t("invoices.similar.body", { name: recipientName.trim() })}</p>
            <ul className="mt-2 list-disc pl-5 font-medium text-gray-900">
              {similar.map((inv) => (
                <li key={inv.id}>
                  {t("invoices.similar.item", {
                    number: `${inv.series}${inv.number}`,
                    date: new Date(inv.issueDate).toLocaleDateString(dateLocale, { timeZone: salonTimezone }),
                    amount: formatMoney(inv.totalCents),
                  })}
                </li>
              ))}
            </ul>
            <p className="mt-2">{t("invoices.similar.question")}</p>
          </>
        }
        confirmLabel={t("invoices.similar.confirm")}
        cancelLabel={t("invoices.similar.cancel")}
        onCancel={() => setSimilar([])}
        onConfirm={() => void create()}
      />
      {error && (
        <div className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <h2 className="mb-4 text-lg font-semibold text-gray-900">
          {t("invoices.form.invoiceDetails")}
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="series" className="mb-1 block text-sm font-medium text-gray-700">
              {t("invoices.fields.series")}
            </label>
            <input
              id="series"
              value={series}
              onChange={(event) => setSeries(event.target.value)}
              className={inputClassName}
              placeholder={t("invoices.form.defaultSeries")}
            />
          </div>
          <div>
            <label htmlFor="issueDate" className="mb-1 block text-sm font-medium text-gray-700">
              {t("invoices.fields.issueDate")}
            </label>
            <input
              id="issueDate"
              type="date"
              value={issueDate}
              onChange={(event) => {
                setIssueDateTouched(true);
                setIssueDate(event.target.value);
              }}
              className={inputClassName}
            />
          </div>
          <div>
            <label htmlFor="operationDate" className="mb-1 block text-sm font-medium text-gray-700">
              {t("invoices.fields.operationDate")}
            </label>
            <input
              id="operationDate"
              type="date"
              value={operationDate}
              max={dayInZone(Date.now(), salonTimezone)}
              onChange={(event) => setOperationDate(event.target.value)}
              aria-describedby="operationDateHint"
              className={inputClassName}
            />
            <p id="operationDateHint" className="mt-1 text-xs text-gray-500">
              {t("invoices.form.operationDateHint")}
            </p>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <h2 className="mb-4 text-lg font-semibold text-gray-900">
          {t("invoices.form.recipientDetails")}
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="client" className="mb-1 block text-sm font-medium text-gray-700">
              {t("invoices.form.registeredClient")}
            </label>
            <select
              id="client"
              value={recipientId}
              onChange={(event) => selectClient(event.target.value)}
              disabled={clients.isLoading}
              className={inputClassName}
            >
              <option value="">
                {clients.isLoading
                  ? t("invoices.form.loadingClients")
                  : t("invoices.form.manualRecipient")}
              </option>
              {clients.data?.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.firstName} {client.lastName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="recipientName" className="mb-1 block text-sm font-medium text-gray-700">
              {t("invoices.fields.recipientName")} *
            </label>
            <input
              id="recipientName"
              required
              value={recipientName}
              onChange={(event) => setRecipientName(event.target.value)}
              className={inputClassName}
            />
          </div>
          <div>
            <label htmlFor="recipientTaxId" className="mb-1 block text-sm font-medium text-gray-700">
              {t("invoices.fields.recipientTaxId")}
            </label>
            <input
              id="recipientTaxId"
              value={recipientTaxId}
              onChange={(event) => setRecipientTaxId(event.target.value.toUpperCase())}
              className={`${inputClassName} uppercase`}
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="recipientStreet" className="mb-1 block text-sm font-medium text-gray-700">
              {t("invoices.fields.recipientStreet")}
              {isCompanyTaxId(recipientTaxId) && " *"}
            </label>
            <input
              id="recipientStreet"
              value={address.street}
              maxLength={200}
              onChange={(event) => setAddress({ ...address, street: event.target.value })}
              className={inputClassName}
              aria-describedby="recipientAddressHint"
            />
            <p id="recipientAddressHint" className="mt-1 text-xs text-gray-500">
              {t("invoices.form.addressHint")}
            </p>
          </div>
          <div>
            <label htmlFor="recipientPostalCode" className="mb-1 block text-sm font-medium text-gray-700">
              {t("invoices.fields.recipientPostalCode")}
            </label>
            <input
              id="recipientPostalCode"
              value={address.postalCode}
              maxLength={12}
              onChange={(event) => setAddress({ ...address, postalCode: event.target.value })}
              className={inputClassName}
            />
          </div>
          <div>
            <label htmlFor="recipientCity" className="mb-1 block text-sm font-medium text-gray-700">
              {t("invoices.fields.recipientCity")}
              {isCompanyTaxId(recipientTaxId) && " *"}
            </label>
            <input
              id="recipientCity"
              value={address.city}
              maxLength={100}
              onChange={(event) => setAddress({ ...address, city: event.target.value })}
              className={inputClassName}
            />
          </div>
          <div>
            <label htmlFor="recipientState" className="mb-1 block text-sm font-medium text-gray-700">
              {t("invoices.fields.recipientState")}
            </label>
            <input
              id="recipientState"
              value={address.state}
              maxLength={100}
              onChange={(event) => setAddress({ ...address, state: event.target.value })}
              className={inputClassName}
            />
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 className="text-lg font-semibold text-gray-900">
            {t("invoices.fields.lines")}
          </h2>
          <button
            type="button"
            onClick={addLine}
            className="inline-flex items-center gap-2 rounded-lg border border-violet-200 px-3 py-2 text-sm font-medium text-violet-700 hover:bg-violet-50"
          >
            <Plus className="h-4 w-4" />
            {t("invoices.fields.addLine")}
          </button>
        </div>

        <p className="mb-4 text-sm text-gray-600" data-testid="prices-tax-hint">
          {taxSettingKnown ? (
            <>
              {t(pricesTaxHintKey(taxIncluded), { tax: taxLabel })}
              {" · "}
              <Link
                href="/dashboard/settings/fiscal"
                className="font-medium text-violet-700 hover:underline"
              >
                {t("invoices.form.pricesTaxSettingsLink")}
              </Link>
            </>
          ) : fiscalSettingsFailed ? (
            <span className="text-red-700">
              {t("invoices.form.pricesTaxUnavailable")}
            </span>
          ) : (
            t("invoices.form.pricesTaxLoading")
          )}
        </p>

        <div className="space-y-4">
          {lines.map((line, index) => (
            <div key={line.id} className="rounded-lg border border-gray-200 p-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-sm font-medium text-gray-700">
                  {t("invoices.form.lineNumber", { number: index + 1 })}
                </span>
                <button
                  type="button"
                  onClick={() => removeLine(line.id)}
                  disabled={lines.length === 1}
                  className="inline-flex items-center gap-1 text-sm text-red-600 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Trash2 className="h-4 w-4" />
                  {t("invoices.fields.removeLine")}
                </button>
              </div>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
                <div className="md:col-span-4">
                  <label htmlFor={`${line.id}-description`} className="mb-1 block text-xs font-medium text-gray-600">
                    {t("invoices.fields.description")} *
                  </label>
                  <input
                    id={`${line.id}-description`}
                    required
                    value={line.description}
                    onChange={(event) => updateLine(line.id, "description", event.target.value)}
                    className={inputClassName}
                  />
                </div>
                <div className="md:col-span-2">
                  <label htmlFor={`${line.id}-quantity`} className="mb-1 block text-xs font-medium text-gray-600">
                    {t("invoices.fields.quantity")}
                  </label>
                  <input
                    id={`${line.id}-quantity`}
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={line.quantity}
                    onChange={(event) => updateLine(line.id, "quantity", event.target.value)}
                    className={inputClassName}
                  />
                </div>
                <div className="md:col-span-2">
                  <label htmlFor={`${line.id}-unitPrice`} className="mb-1 block text-xs font-medium text-gray-600">
                    {t("invoices.fields.unitPrice")}
                  </label>
                  <input
                    id={`${line.id}-unitPrice`}
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={line.unitPrice}
                    onChange={(event) => updateLine(line.id, "unitPrice", event.target.value)}
                    className={inputClassName}
                  />
                </div>
                <div className="md:col-span-2">
                  <label htmlFor={`${line.id}-discountPct`} className="mb-1 block text-xs font-medium text-gray-600">
                    {t("invoices.fields.discountPct")}
                  </label>
                  <input
                    id={`${line.id}-discountPct`}
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    value={line.discountPct}
                    onChange={(event) => updateLine(line.id, "discountPct", event.target.value)}
                    className={inputClassName}
                  />
                </div>
                <div className="md:col-span-2">
                  <label htmlFor={`${line.id}-taxRate`} className="mb-1 block text-xs font-medium text-gray-600">
                    {t("invoices.fields.taxRate", { tax: taxLabel })}
                  </label>
                  <input
                    id={`${line.id}-taxRate`}
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={line.taxRate}
                    onChange={(event) => updateLine(line.id, "taxRate", event.target.value)}
                    className={inputClassName}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="ml-auto mt-6 max-w-xs space-y-2 border-t border-gray-200 pt-4 text-sm">
          <div className="flex justify-between text-gray-600">
            <span>{t("invoices.fields.subtotal")}</span>
            <span>{formatMoney(totals.subtotalCents)}</span>
          </div>
          <div className="flex justify-between text-gray-600">
            <span>{t("invoices.fields.tax", { tax: taxLabel })}</span>
            <span>{formatMoney(totals.taxCents)}</span>
          </div>
          <div className="flex justify-between text-base font-semibold text-gray-900">
            <span>{t("invoices.fields.total")}</span>
            <span>{formatMoney(totals.totalCents)}</span>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <label htmlFor="notes" className="mb-1 block text-sm font-medium text-gray-700">
          {t("invoices.fields.notes")}
        </label>
        <textarea
          id="notes"
          rows={4}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          className={`${inputClassName} resize-y`}
        />
      </section>

      <div className="flex flex-col-reverse justify-end gap-3 sm:flex-row">
        <Link
          href="/dashboard/billing/invoices"
          className="inline-flex items-center justify-center rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          {t("invoices.form.cancel")}
        </Link>
        <button
          type="submit"
          disabled={isSubmitting || !taxSettingKnown}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-violet-600 px-5 py-2 text-sm font-medium text-white shadow-sm hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
          {isSubmitting
            ? t("invoices.form.creating")
            : t("invoices.actions.create")}
        </button>
      </div>
    </form>
  );
}
