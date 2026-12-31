"use client";

import { useFeatureAccess } from "@/hooks/useFeatureAccess";
import { useState, useEffect, useMemo, useRef } from "react";
import apiClient from "@/lib/api";
import { NewClientForm } from "../appointments/components/appointment-drawer/sections/NewClientForm";
import type { ClientLoyaltySummary, PosQuote, PosSale, PosSaleProduct, Professional } from "@/lib/api";
import { useTranslations } from "@/lib/use-translation";
import { useSalonDateLocale, useSalonMoney, useSalonZone } from "@/lib/salon-money";
import { visitorName, visitServiceNames } from "@/lib/appointment-visitor";
import { useToast } from "@/components/ui/use-toast";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { RefundPaymentDialog } from "@/components/payments/RefundPaymentDialog";
import { PAYMENT_STATUS_LABELS, methodLabel, refundableCents, statusLabel } from "@/lib/payments-format";
import AppointmentSelector from "./components/appointment-selector";
import DiscountEditor from "./components/discount-editor";
import TenderPanel, { TENDER_LABEL_KEYS } from "./components/tender-panel";
import SaleReceipt from "./components/sale-receipt";
import GiftCardSaleDialog from "./components/gift-card-sale-dialog";
import CashDrawer from "./components/cash-drawer";
import { drawerProblem } from "@/lib/cash-session";
import { balanceClass, isNegativeBalance, pointsText } from "@/lib/loyalty-points";
import { IssuerDataBanner } from "@/components/invoices/issuer-data-banner";
import { applyDiscounts, discountProblem, staffLimitProblem, type DiscountSpec } from "@/lib/pos-discounts";
import {
  addLine,
  euros as formatEuros,
  giftCardsForServer,
  itemsForServer,
  newSaleId,
  removeLine,
  serviceLineWithoutProfessional,
  setProfessional,
  setQuantity,
  tenderProblem,
  tendersForServer,
  tendersOfRows,
  type CartLine,
  type GiftCardSale,
  type TenderMethod,
  type TenderRow,
} from "@/lib/pos-cart";
import { authStorage } from "@/lib/auth-storage";
import { isLostAnswer } from "@/lib/api-error-message";

/**
 * La caja (TPV). Every amount here is money in cents, tax included: what
 * the client pays and what the invoice says (lib/pos-cart.ts). The server
 * prices the ticket (POST /pos/quote) and the panel charges exactly its
 * total; each sale carries a `saleId` so a retry is recorded once.
 */

interface Service {
  id: string;
  name: string;
  price: number | string;
  /** What the till charges, tax included, in cents. */
  chargeCents: number;
  category: string;
  duration: number;
}

interface Client {
  id: string;
  firstName: string;
  lastName: string;
  phone?: string;
  email?: string;
}

interface POSSummary {
  date: string;
  totalSales: number;
  /** Paid with gift cards today: not in totalSales (counted when they were sold). */
  giftCardAmount?: number;
  totalTransactions: number;
  pendingPayments: number;
  refundedAmount: number;
  /** Of refundedAmount, charged on earlier days. */
  refundedEarlierAmount?: number;
  paymentBreakdown: { method: string; amount: number; count: number }[];
  topServices: { name: string; count: number; revenue: number }[];
  /** Only this team member's sales (staff). */
  ownSalesOnly?: boolean;
}

interface TodayPayment {
  id: string;
  tenantId: string;
  clientId?: string;
  appointmentId?: string;
  amount: number;
  currency: string;
  type: "appointment" | "deposit" | "product" | "service" | "gift_card" | "membership" | "other";
  /** The server's PaymentStatus enum (a partial refund leaves it "paid"). */
  status: "pending" | "paid" | "failed" | "refunded";
  /** Cents given back so far. */
  refundedAmount?: number;
  method: "card" | "cash" | "bizum" | "bank_transfer" | "wallet" | "gift_card";
  stripePaymentId?: string;
  description?: string;
  metadata?: Record<string, any>;
  createdAt: string;
  updatedAt: string;
  paidAt?: string;
  client?: { id: string; firstName: string; lastName: string; email?: string };
  appointment?: { id: string; scheduledDate: string; status: string };
}

/** The methods a quick sale may use (exactly the price, one method). */
const QUICK_METHODS: TenderMethod[] = ["cash", "card", "bizum", "bank_transfer"];

export default function POSPage() {
  const t = useTranslations();
  const money = useSalonMoney();
  const dateLocale = useSalonDateLocale();
  const timeZone = useSalonZone();
  const { toast } = useToast();
  const [services, setServices] = useState<Service[]>([]);
  const [products, setProducts] = useState<PosSaleProduct[]>([]);
  const [catalogTab, setCatalogTab] = useState<"services" | "products">("services");
  const [professionals, setProfessionals] = useState<Professional[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [allClients, setAllClients] = useState<Client[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [giftCards, setGiftCards] = useState<GiftCardSale[]>([]);
  const [selectedClient, setSelectedClient] = useState<Client | null>(null);
  const [tenderRows, setTenderRows] = useState<TenderRow[]>([{ method: "cash", amountText: "" }]);
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [summary, setSummary] = useState<POSSummary | null>(null);
  const [clientSearch, setClientSearch] = useState("");
  const [showClientSearch, setShowClientSearch] = useState(false);
  // What the last search that answered was for: none found is said, and she can be added here.
  const [searchedFor, setSearchedFor] = useState("");
  const [addingClient, setAddingClient] = useState(false);
  const clientSearchSeq = useRef(0);
  const [todayPayments, setTodayPayments] = useState<TodayPayment[]>([]);
  // The payment being refunded ("Devolver"), in the refund dialog.
  const [pendingVoid, setPendingVoid] = useState<TodayPayment | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  // Who is at the till (the token's user), to know whether they are one of the professionals.
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [showGiftCardSale, setShowGiftCardSale] = useState(false);
  const giftCardsInPlan = useFeatureAccess("gift_cards").enabled;
  // The receipt of the sale just charged.
  const [receiptOf, setReceiptOf] = useState<{ saleId: string; email?: string | null } | null>(null);
  // The cash drawer (arqueo): open or not (null while loading), and a key
  // bumped after each sale or refund so its expected cash is read again.
  const [drawerOpen, setDrawerOpen] = useState<boolean | null>(null);
  const [drawerKey, setDrawerKey] = useState(0);
  // "Venta rápida": confirmed first, with its amount and concept.
  const [quickSale, setQuickSale] = useState<{
    service: Service;
    method: TenderMethod;
    saleId: string;
    /** Who did it; empty: whoever charges, if they are a professional (commissions). */
    professionalId?: string;
  } | null>(null);

  // Loyalty: the selected client's rewards, and the one being redeemed.
  const [loyalty, setLoyalty] = useState<ClientLoyaltySummary | null>(null);
  const [rewardId, setRewardId] = useState<string>("");

  useEffect(() => {
    setRewardId("");
    setLoyalty(null);
    if (!selectedClient?.id) return;
    apiClient
      .getClientLoyalty(selectedClient.id)
      .then(setLoyalty)
      .catch(() => setLoyalty(null)); // no plan / no programme: nothing to show
  }, [selectedClient?.id]);

  // Manual discounts: one for the whole ticket (the lines carry their own),
  // and how far staff may go (the salon's setting; the server enforces it).
  const [orderDiscount, setOrderDiscount] = useState<DiscountSpec | undefined>(undefined);
  const [maxStaffDiscount, setMaxStaffDiscount] = useState(0);
  const [showDiscountSettings, setShowDiscountSettings] = useState(false);
  const [staffLimitInput, setStaffLimitInput] = useState("0");
  const [savingSettings, setSavingSettings] = useState(false);
  const [confirmingDiscount, setConfirmingDiscount] = useState(false);

  useEffect(() => {
    apiClient
      .getPosSettings()
      .then((s) => {
        setMaxStaffDiscount(s.maxStaffDiscountPercent);
        setStaffLimitInput(String(s.maxStaffDiscountPercent));
      })
      .catch(() => setMaxStaffDiscount(0));
  }, []);

  // The ticket as the server prices it, in money cents: the lines and
  // their discounts (lib/pos-discounts.ts), shown while the quote loads.
  const ticketLines = cart.map((item) => ({ price: item.unitCents, quantity: item.quantity, discount: item.discount }));
  const ticket = applyDiscounts(ticketLines, orderDiscount);
  const giftCardsCents = giftCards.reduce((s, g) => s + g.amountCents, 0);

  // Why the server would refuse the ticket's discounts, said before charging.
  const canDiscount = isAdmin || maxStaffDiscount > 0;
  const discountIssue = (): string | null => {
    for (let i = 0; i < cart.length; i++) {
      const d = cart[i].discount;
      if (d) {
        const problem = discountProblem(d, ticket.lines[i].grossCents, "la línea", t);
        if (problem) return `${cart[i].name}: ${problem}`;
      }
    }
    if (orderDiscount) {
      const problem = discountProblem(orderDiscount, ticket.orderBaseCents, "el ticket", t);
      if (problem) return problem;
    }
    return isAdmin ? null : staffLimitProblem(ticketLines, orderDiscount, maxStaffDiscount, t);
  };
  const issue = discountIssue();

  // Who did each walk-in service (commissions). Staff are themselves; a
  // manager who is one of the professionals defaults to "quien cobra"; one
  // who is not (a receptionist, an owner off the chair) has to choose, or
  // the commission would be nobody's.
  const cashierIsProfessional = !isAdmin || professionals.some((p) => !!currentUserId && p.userId === currentUserId);
  const mustChooseProfessional = isAdmin && !cashierIsProfessional && professionals.length > 0;
  const unassignedLine = serviceLineWithoutProfessional(cart, {
    cashierIsProfessional,
    professionalsToChoose: isAdmin ? professionals.length : 0,
  });
  const professionalIssue = unassignedLine
    ? t("pos.till.choose_professional", { name: unassignedLine.name })
    : null;
  const discountReasons = [
    ...new Set([...cart.map((i) => i.discount?.reason), orderDiscount?.reason].filter((r): r is string => !!r)),
  ];

  const setLineDiscount = (key: string, discount: DiscountSpec | undefined) => {
    setCart((current) => current.map((item) => (item.key === key ? { ...item, discount } : item)));
  };

  // A promotion code the client brings: the server checks it and takes it
  // off after the manual discounts, before the points. `promoCode` is the
  // one applied (sent with the quote); `promoInput` what is being typed.
  const [promoInput, setPromoInput] = useState("");
  const [promoCode, setPromoCode] = useState<string | undefined>(undefined);
  const applyPromo = () => {
    const code = promoInput.trim().toUpperCase();
    if (code) setPromoCode(code);
  };
  const removePromo = () => {
    setPromoCode(undefined);
    setPromoInput("");
  };

  // An emptied ticket forgets the ticket's discount and the code too.
  const empty = cart.length === 0 && giftCards.length === 0;
  useEffect(() => {
    if (cart.length === 0) {
      setOrderDiscount(undefined);
      setPromoCode(undefined);
      setPromoInput("");
    }
  }, [cart.length]);

  // ---------------------------------------------------------- the quote
  // What the server will charge: asked again whenever the ticket changes.
  const [quote, setQuote] = useState<PosQuote | null>(null);
  const [quoteKey, setQuoteKey] = useState<string>("");
  const [quoteError, setQuoteError] = useState<string | null>(null);
  // Asked again by itself when the connection was lost: nothing was charged,
  // and the ticket stayed blocked until something in it changed.
  const [quoteTry, setQuoteTry] = useState(0);
  const ticketBody = useMemo(
    () => ({
      clientId: selectedClient?.id,
      items: itemsForServer(cart),
      giftCards: giftCardsForServer(giftCards),
      appointmentIds: cart.filter((l) => l.appointmentId).map((l) => l.appointmentId as string),
      ...(rewardId ? { loyaltyRewardId: rewardId } : {}),
      ...(orderDiscount ? { discount: orderDiscount } : {}),
      ...(promoCode ? { promotionCode: promoCode } : {}),
    }),
    [selectedClient?.id, cart, giftCards, rewardId, orderDiscount, promoCode],
  );
  const bodyKey = JSON.stringify(ticketBody);
  useEffect(() => {
    if (empty || issue) {
      setQuote(null);
      setQuoteKey("");
      setQuoteError(null);
      return;
    }
    let alive = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      apiClient
        .posQuote(ticketBody)
        .then((q) => {
          if (!alive) return;
          setQuote(q);
          setQuoteKey(bodyKey);
          setQuoteError(null);
        })
        .catch((e) => {
          if (!alive) return;
          setQuote(null);
          setQuoteKey("");
          if (isLostAnswer(e)) {
            setQuoteError(t("pos.till.quote_offline"));
            retry = setTimeout(() => setQuoteTry((n) => n + 1), 3000);
            return;
          }
          setQuoteError(e instanceof Error ? e.message : t("pos.till.quote_failed"));
        });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
      clearTimeout(retry);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bodyKey, empty, issue, quoteTry]);
  const quoteFresh = !!quote && quoteKey === bodyKey;
  // What is charged: the server's total (shown from the local ticket while it loads).
  const dueCents = quoteFresh ? quote!.total : Math.max(0, ticket.totalCents + giftCardsCents);
  const tenders = tendersOfRows(tenderRows, dueCents);
  // Cash needs the drawer open; card, Bizum and the rest do not (lib/cash-session.ts).
  const drawerIssueKey = empty ? null : drawerProblem(tenders, drawerOpen);
  const tenderIssue = empty ? null : tenderProblem(tenders, dueCents, t) ?? (drawerIssueKey ? t(drawerIssueKey) : null);
  const invoiceProblem = quoteFresh ? quote!.invoice.problem ?? null : null;

  // The sale's id: the same while the same ticket is retried, however it is
  // paid (the key is the ticket without its payments), a new one for any
  // other ticket (POST /pos/checkout records each id once).
  const attempt = useRef<{ key: string; saleId: string } | null>(null);
  const saleIdFor = (key: string) => {
    if (!attempt.current || attempt.current.key !== key) attempt.current = { key, saleId: newSaleId() };
    return attempt.current.saleId;
  };
  // A sale whose answer was lost: it may be charged. Until that is known,
  // nothing else is charged in its place (a changed ticket, a quick sale).
  const inDoubt = useRef<string | null>(null);
  // The same, drawn: the notice went after a few seconds and nothing on the
  // ticket said that a charge was unknown (round 5, 18).
  const [doubtId, setDoubtId] = useState<string | null>(null);
  const [checkingDoubt, setCheckingDoubt] = useState(false);
  const setDoubt = (saleId: string | null) => {
    inDoubt.current = saleId;
    setDoubtId(saleId);
  };
  const paidWith = (sale: PosSale) =>
    [...new Set((sale.payments ?? []).filter((p) => Number(p.amount) > 0).map((p) => p.method))]
      .map((m) => (m && m in TENDER_LABEL_KEYS ? t(TENDER_LABEL_KEYS[m as keyof typeof TENDER_LABEL_KEYS]) : ""))
      .filter(Boolean)
      .join(" + ");
  /** False when the earlier sale did go through: it is shown and nothing is charged now. */
  const earlierSaleSettled = async (saleId: string): Promise<boolean> => {
    if (!inDoubt.current || inDoubt.current === saleId) return true;
    const earlier = await apiClient.getPosSaleOfRequest(inDoubt.current);
    setDoubt(null);
    if (!earlier) return true;
    toast({
      title: t("pos.till.earlier_sale_title"),
      description: t("pos.till.earlier_sale_desc", { amount: formatEuros(earlier.total, money), method: paidWith(earlier) }),
      variant: "destructive",
    });
    setReceiptOf({ saleId: earlier.saleId, email: null });
    await refreshAfterSale();
    return false;
  };
  /** "Comprobar": whether the sale without an answer was charged. */
  const checkDoubt = async () => {
    const saleId = inDoubt.current;
    if (!saleId) return;
    setCheckingDoubt(true);
    try {
      const sale = await apiClient.getPosSaleOfRequest(saleId);
      setDoubt(null);
      if (!sale) {
        toast({ title: t("pos.till.doubt_not_charged_title"), description: t("pos.till.doubt_not_charged_desc") });
        return;
      }
      if (attempt.current?.saleId === saleId) resetTicket();
      toast({
        title: t("pos.till.already_charged_title"),
        description: t("pos.till.already_charged_desc", { amount: formatEuros(sale.total, money), method: paidWith(sale) }),
      });
      setReceiptOf({ saleId: sale.saleId, email: null });
      await refreshAfterSale();
    } catch {
      toast({ title: t("pos.till.no_answer_title"), description: t("pos.till.doubt_still_offline"), variant: "destructive" });
    } finally {
      setCheckingDoubt(false);
    }
  };

  const saveStaffLimit = async () => {
    const value = Number(staffLimitInput);
    if (!Number.isInteger(value) || value < 0 || value > 100) {
      toast({ title: t("pos.till.limit_invalid"), description: t("pos.till.limit_invalid_desc"), variant: "destructive" });
      return;
    }
    setSavingSettings(true);
    try {
      const saved = await apiClient.savePosSettings({ maxStaffDiscountPercent: value });
      setMaxStaffDiscount(saved.maxStaffDiscountPercent);
      setStaffLimitInput(String(saved.maxStaffDiscountPercent));
      toast({
        title: t("pos.till.limit_saved"),
        description:
          saved.maxStaffDiscountPercent === 0
            ? t("pos.till.limit_saved_none")
            : t("pos.till.limit_saved_desc", { percent: saved.maxStaffDiscountPercent }),
      });
      setShowDiscountSettings(false);
    } catch (error: any) {
      toast({ title: t("pos.till.limit_save_failed"), description: error?.message, variant: "destructive" });
    } finally {
      setSavingSettings(false);
    }
  };

  // Appointment payment integration
  const [showAppointmentSelector, setShowAppointmentSelector] = useState(false);
  const selectedAppointments = cart.filter((l) => l.kind === "appointment");

  // Filter states
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [methodFilter, setMethodFilter] = useState<string>("");
  const [clientFilter, setClientFilter] = useState<string>("");
  const [clientSearchQuery, setClientSearchQuery] = useState<string>("");
  const [serviceFilter, setServiceFilter] = useState<string>("");

  // Pagination states
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(10);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [totalPayments, setTotalPayments] = useState<number>(0);

  // Sorting states
  const [sortBy, setSortBy] = useState<string>("createdAt");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");

  // Owner and managers see the salon; staff, their own sales (the API decides).
  useEffect(() => {
    const token = authStorage().getItem("kira_auth_token");
    if (token) {
      try {
        const payload = JSON.parse(atob(token.split(".")[1]));
        setIsAdmin(payload.role === "admin" || payload.role === "owner");
        setCurrentUserId(typeof payload.sub === "string" ? payload.sub : null);
      } catch (e) {
        console.error("Failed to parse token:", e);
      }
    }
  }, []);

  useEffect(() => {
    loadData();
    loadAllClients();
  }, []);

  // Who did a service sold at the till (commissions): managers pick; staff are themselves.
  useEffect(() => {
    if (!isAdmin) return;
    apiClient
      .getProfessionals()
      .then((list) => setProfessionals((list ?? []).filter((p: any) => p.isActive !== false)))
      .catch(() => setProfessionals([]));
  }, [isAdmin]);

  // Load payments with filters, pagination, sorting
  const loadPayments = async () => {
    try {
      const today = new Date();
      const startOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
      const endOfDay = new Date(startOfDay);
      endOfDay.setHours(23, 59, 59, 999);

      const params: any = {
        dateFrom: startOfDay.toISOString(),
        dateTo: endOfDay.toISOString(),
        page: currentPage,
        limit: pageSize,
        sortBy,
        sortOrder,
      };
      if (statusFilter) params.status = statusFilter;
      if (methodFilter) params.method = methodFilter;
      if (clientFilter) params.clientId = clientFilter;

      const response = await apiClient.getPayments(params);
      let paymentsArray: TodayPayment[] = response.payments as unknown as TodayPayment[];

      // The concept is searched here (the API filters the rest).
      if (serviceFilter) {
        const lower = serviceFilter.toLowerCase();
        paymentsArray = paymentsArray.filter((payment) => payment.description?.toLowerCase().includes(lower));
      }
      if (response.pagination) {
        setTotalPages(response.pagination.totalPages);
        setTotalPayments(response.pagination.total);
      }
      setTodayPayments(paymentsArray);
    } catch (error) {
      console.error("Failed to load payments:", error);
      setTodayPayments([]);
    }
  };

  // Reload payments when any filter, pagination, or sorting changes
  useEffect(() => {
    loadPayments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, methodFilter, clientFilter, serviceFilter, currentPage, pageSize, sortBy, sortOrder]);

  const loadData = async () => {
    try {
      setLoading(true);
      const [servicesData, productsData, summaryData] = await Promise.all([
        apiClient.getPosServices().catch(() => []),
        apiClient.getPosSaleProducts().catch(() => []),
        apiClient.getPosDashboard().catch(() => null),
      ]);
      setServices(servicesData || []);
      setProducts(productsData || []);
      setSummary(summaryData);
      await loadPayments();
    } finally {
      setLoading(false);
    }
  };

  const refreshAfterSale = async () => {
    const [summaryData, productsData] = await Promise.all([
      apiClient.getPosDashboard().catch(() => null),
      apiClient.getPosSaleProducts().catch(() => null),
    ]);
    if (summaryData) setSummary(summaryData);
    if (productsData) setProducts(productsData);
    setDrawerKey((k) => k + 1);
    await loadPayments();
  };

  const searchClients = async (query: string) => {
    const request = ++clientSearchSeq.current;
    if (!query.trim()) {
      setClients([]);
      setSearchedFor("");
      return;
    }
    try {
      const found = await apiClient.getPosClients(query);
      if (request !== clientSearchSeq.current) return;
      setClients(found);
      setSearchedFor(query);
    } catch (error) {
      console.error("Failed to search clients:", error);
    }
  };

  const loadAllClients = async () => {
    try {
      setAllClients(await apiClient.getClients());
    } catch (error) {
      console.error("Failed to load clients:", error);
    }
  };

  const addService = (service: Service) => {
    setCart((c) => addLine(c, { kind: "service", serviceId: service.id, name: service.name, unitCents: service.chargeCents }));
  };

  const addProduct = (product: PosSaleProduct) => {
    const inCart = cart.find((l) => l.productId === product.id)?.quantity ?? 0;
    if (product.trackInventory && inCart >= product.quantity) {
      toast({ title: t("pos.till.out_of_stock"), description: t("pos.till.no_more_units", { name: product.name }), variant: "destructive" });
      return;
    }
    setCart((c) =>
      addLine(c, {
        kind: "product",
        productId: product.id,
        name: product.name,
        unitCents: product.chargeCents,
        stock: product.trackInventory ? product.quantity : null,
      }),
    );
  };

  const resetTicket = () => {
    setCart([]);
    setGiftCards([]);
    setSelectedClient(null);
    setOrderDiscount(undefined);
    setRewardId("");
    removePromo();
    setTenderRows([{ method: "cash", amountText: "" }]);
    attempt.current = null;
  };

  // A discounted ticket is confirmed first, in the panel's dialog.
  const requestCheckout = () => {
    if (empty) return;
    const problem = issue ?? professionalIssue ?? quoteError ?? invoiceProblem ?? tenderIssue;
    if (problem) {
      toast({ title: t("pos.till.check_ticket"), description: problem, variant: "destructive" });
      return;
    }
    if (ticket.discountCents > 0) {
      setConfirmingDiscount(true);
      return;
    }
    void processCheckout();
  };

  const processCheckout = async () => {
    if (empty || !quoteFresh) return;
    const payments = tendersForServer(tenders);
    const body = { ...ticketBody, payments };
    const saleId = saleIdFor(JSON.stringify(ticketBody));
    try {
      setProcessing(true);
      if (!(await earlierSaleSettled(saleId))) return;
      const result = await apiClient.posCheckout({ ...body, saleId });
      setDoubt(null);
      const pts = result?.loyalty;
      const summary =
        `${formatEuros(result.total, money)}` +
        (result.change ? ` ${t("pos.till.summary_change", { amount: formatEuros(result.change, money) })}` : "") +
        (result.discount?.total ? ` ${t("pos.till.summary_discount", { amount: formatEuros(result.discount.total, money) })}` : "") +
        (result.promotion ? ` · ${t("pos.promo_line", { code: result.promotion.code })} −${formatEuros(result.promotion.discount, money)}` : "") +
        (pts?.pointsSpent ? ` ${t("pos.till.summary_points_spent", { points: pointsText(pts.pointsSpent, t) })}` : "") +
        (pts?.pointsEarned ? ` ${t("pos.till.summary_points_earned", { points: pointsText(pts.pointsEarned, t) })}` : "") +
        (pts?.gift ? ` ${t("pos.till.summary_gift", { gift: pts.gift })}` : "") +
        (result.giftCards?.some((g) => g.emailSent) ? ` ${t("pos.till.summary_gift_card_emailed")}` : "");
      // A loyalty reward a visit's issued invoice could not take: the owner
      // credits it by hand (also flagged on the payment, in Pagos). One toast
      // at a time, so the sale's summary goes with the warning.
      const offInvoice = result.loyaltyNotOnInvoice ?? [];
      // Charged without its invoice: the salon has no NIF, razón social or
      // address yet and invoices are refused for it. The sale is recorded.
      const skipped = result.invoiceSkipped?.reason;
      toast(
        offInvoice.length || skipped
          ? {
              variant: "destructive",
              title: skipped ? t("pos.invoice_skipped_title") : t("pos.loyalty_not_on_invoice_title"),
              description: [
                `${t("pos.sale_completed")}: ${summary}.`,
                ...(skipped ? [skipped] : []),
                ...offInvoice.map((off) =>
                  t("pos.loyalty_not_on_invoice", { invoice: off.invoice, amount: formatEuros(off.amountCents, money) }),
                ),
              ].join(" "),
            }
          : result.replayed
            ? {
                title: t("pos.till.already_charged_title"),
                description: t("pos.till.already_charged_desc", {
                  amount: formatEuros(result.total, money),
                  method: paidWith(result),
                }),
              }
            : { title: t("pos.sale_completed"), description: summary },
      );
      setReceiptOf({ saleId: result.saleId, email: selectedClient?.email ?? null });
      resetTicket();
      await refreshAfterSale();
    } catch (error: any) {
      // The same ticket sent again keeps its sale id: recorded once.
      const lost = isLostAnswer(error);
      if (lost && !inDoubt.current) setDoubt(saleId);
      toast({
        title: lost ? t("pos.till.no_answer_title") : t("pos.checkout_failed"),
        description: lost ? t("pos.till.checkout_retry") : error?.message || t("pos.till.checkout_retry"),
        variant: "destructive",
      });
      // The drawer may have been closed from another till meanwhile.
      setDrawerKey((k) => k + 1);
    } finally {
      setProcessing(false);
    }
  };

  const requestQuickSale = (service: Service) => {
    const current = tenderRows.length === 1 ? tenderRows[0].method : "cash";
    setQuickSale({ service, method: QUICK_METHODS.includes(current) ? current : "cash", saleId: newSaleId() });
  };

  // A quick sale does not touch the ticket being built (nor its client).
  const processQuickSale = async () => {
    if (!quickSale) return;
    if (mustChooseProfessional && !quickSale.professionalId) {
      toast({
        title: t("pos.quick_sale_failed"),
        description: t("pos.till.choose_professional", { name: quickSale.service.name }),
        variant: "destructive",
      });
      return;
    }
    const closedDrawer = drawerProblem([{ method: quickSale.method, amount: quickSale.service.chargeCents }], drawerOpen);
    if (closedDrawer) {
      toast({ title: t("pos.quick_sale_failed"), description: t(closedDrawer), variant: "destructive" });
      return;
    }
    try {
      setProcessing(true);
      if (!(await earlierSaleSettled(quickSale.saleId))) {
        setQuickSale(null);
        return;
      }
      const result = await apiClient.posQuickSale({
        serviceId: quickSale.service.id,
        paymentMethod: quickSale.method,
        clientId: selectedClient?.id,
        saleId: quickSale.saleId,
        ...(quickSale.professionalId ? { professionalId: quickSale.professionalId } : {}),
      });
      setDoubt(null);
      const clientName = selectedClient ? `${selectedClient.firstName} ${selectedClient.lastName}` : t("pos.walk_in");
      const quickSkipped = result.invoiceSkipped?.reason;
      toast({
        title: quickSkipped ? t("pos.invoice_skipped_title") : t("pos.quick_sale_completed"),
        description:
          `${clientName} · ${quickSale.service.name} · ${formatEuros(result.total, money)} (${result.replayed ? paidWith(result) : t(TENDER_LABEL_KEYS[quickSale.method])})` +
          (quickSkipped ? `. ${quickSkipped}` : ""),
        ...(quickSkipped ? { variant: "destructive" as const } : {}),
      });
      setQuickSale(null);
      setReceiptOf({ saleId: result.saleId, email: selectedClient?.email ?? null });
      await refreshAfterSale();
    } catch (error: any) {
      const lost = isLostAnswer(error);
      if (lost && !inDoubt.current) setDoubt(quickSale.saleId);
      toast({
        title: lost ? t("pos.till.no_answer_title") : t("pos.quick_sale_failed"),
        description: lost ? t("pos.till.checkout_retry") : error?.message,
        variant: "destructive",
      });
    } finally {
      setProcessing(false);
    }
  };

  const afterRefund = async () => {
    // A cash refund comes out of the open drawer.
    setDrawerKey((k) => k + 1);
    await Promise.all([
      apiClient
        .getPosDashboard()
        .then(setSummary)
        .catch(() => {}),
      loadPayments(),
    ]);
  };

  const handleSelectAppointments = (appointments: any[]) => {
    if (appointments.length === 0) return;
    setSelectedClient(appointments[0].client);
    // The appointments replace any chosen before; what else is on the ticket stays.
    setCart((current) => {
      let next = current.filter((l) => l.kind !== "appointment");
      for (const a of appointments) {
        next = addLine(next, {
          kind: "appointment",
          serviceId: a.service?.id,
          appointmentId: a.id,
          name: `${visitServiceNames(a, t("pos.till.appointment_fallback"))} (${visitorName(a)})`,
          // What is still owed, tax included (a deposit already counts).
          unitCents: a.amountDue ?? a.chargeTotal ?? a.totalAmount,
        });
      }
      return next;
    });
    const due = appointments.reduce((sum: number, a: any) => sum + (a.amountDue ?? a.chargeTotal ?? a.totalAmount), 0);
    toast({
      title: t(appointments.length === 1 ? "pos.till.appointments_added_one" : "pos.till.appointments_added_other", {
        count: appointments.length,
      }),
      description: `${appointments.map((a: any) => visitorName(a)).join(", ")} — ${formatEuros(due, money)}`,
    });
  };

  const breakdown = (method: string) => summary?.paymentBreakdown?.find((p) => p.method === method)?.amount ?? 0;
  const checkoutBlocked =
    empty || processing || !!issue || !!professionalIssue || !quoteFresh || !!quoteError || !!invoiceProblem || !!tenderIssue;

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-lg">{t("pos.loading")}</div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* No issuer data: sales are charged, their invoices skipped once refused. */}
      <IssuerDataBanner />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-bold truncate">{t("pos.title")}</h1>
        <div className="flex flex-wrap items-center gap-3">
          {isAdmin && (
            <button
              type="button"
              onClick={() => setShowDiscountSettings((v) => !v)}
              aria-expanded={showDiscountSettings}
              className="px-4 py-2 rounded-lg border border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
            >
              {t("pos.till.staff_discounts")}
            </button>
          )}
          {/* Gift cards are Pro and up; the backend refuses them on Esencial too. */}
          {giftCardsInPlan && (
            <button
              type="button"
              onClick={() => setShowGiftCardSale(true)}
              className="px-4 py-2 rounded-lg border border-purple-300 bg-white text-purple-700 hover:bg-purple-50"
            >
              {t("pos.till.sell_gift_card")}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowAppointmentSelector(true)}
            className="px-4 py-2 rounded-lg bg-purple-600 text-white hover:bg-purple-700"
          >
            {t("pos.select_appointment")}
          </button>
        </div>
      </div>

      {/* The cash drawer: open it with a float, money in or out, close it with the count. */}
      <CashDrawer refreshKey={drawerKey} onStateChange={setDrawerOpen} />

      {isAdmin && showDiscountSettings && (
        <div className="bg-white p-4 rounded-lg shadow max-w-xl">
          <h2 className="text-lg font-semibold mb-1">{t("pos.till.staff_discounts")}</h2>
          <p className="text-sm text-gray-500 mb-3">{t("pos.till.staff_discounts_help")}</p>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="pos-staff-discount-limit" className="text-sm text-gray-700">
              {t("pos.till.max_per_line")}
            </label>
            <input
              id="pos-staff-discount-limit"
              type="number"
              min={0}
              max={100}
              step={1}
              value={staffLimitInput}
              onChange={(e) => setStaffLimitInput(e.target.value)}
              className="w-24 px-3 py-2 border rounded-lg"
            />
            <span className="text-sm text-gray-700">%</span>
            <button
              type="button"
              onClick={saveStaffLimit}
              disabled={savingSettings}
              className="ml-2 px-4 py-2 rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:bg-blue-300"
            >
              {savingSettings ? t("pos.till.saving") : t("pos.till.save")}
            </button>
          </div>
        </div>
      )}

      {showAppointmentSelector && (
        <AppointmentSelector onSelectAppointments={handleSelectAppointments} onClose={() => setShowAppointmentSelector(false)} />
      )}

      {/* Summary: the salon's day for owner and managers, their own sales for staff (the API scopes it). */}
      {summary && (
        <div>
          {summary.ownSalesOnly && <p className="mb-2 text-sm text-gray-600">{t("pos.own_sales_only")}</p>}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            <div className="bg-white p-4 rounded-lg shadow">
              <div className="text-sm text-gray-500">{summary.ownSalesOnly ? t("pos.till.your_sales_today") : t("pos.today_sales")}</div>
              <div className="text-2xl font-bold text-green-600">{formatEuros(summary.totalSales, money)}</div>
              {(summary.giftCardAmount ?? 0) > 0 && (
                <div className="mt-1 text-xs text-gray-500">
                  {t("pos.gift_cards_apart", { amount: formatEuros(summary.giftCardAmount ?? 0, money) })}
                </div>
              )}
            </div>
            <div className="bg-white p-4 rounded-lg shadow">
              <div className="text-sm text-gray-500">{t("pos.transactions")}</div>
              <div className="text-2xl font-bold">{summary.totalTransactions}</div>
            </div>
            <div className="bg-white p-4 rounded-lg shadow">
              <div className="text-sm text-gray-500">{t("pos.refunded")}</div>
              <div className="text-2xl font-bold text-red-600">{formatEuros(summary.refundedAmount, money)}</div>
              {(summary.refundedEarlierAmount ?? 0) > 0 && (
                <div className="text-xs text-gray-500">
                  {t("pos.refunded_earlier", { amount: formatEuros(summary.refundedEarlierAmount ?? 0, money) })}
                </div>
              )}
            </div>
            <div className="bg-white p-4 rounded-lg shadow">
              <div className="text-sm text-gray-500">{t("pos.cash")}</div>
              <div className="text-2xl font-bold text-blue-600">{formatEuros(breakdown("cash"), money)}</div>
            </div>
            <div className="bg-white p-4 rounded-lg shadow">
              <div className="text-sm text-gray-500">{t("pos.card")}</div>
              <div className="text-2xl font-bold text-purple-600">{formatEuros(breakdown("card"), money)}</div>
            </div>
            <div className="bg-white p-4 rounded-lg shadow">
              <div className="text-sm text-gray-500">Bizum</div>
              <div className="text-2xl font-bold text-teal-600">{formatEuros(breakdown("bizum"), money)}</div>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* What the till sells */}
        <div className="lg:col-span-2">
          <div className="bg-white rounded-lg shadow">
            <div className="p-4 border-b flex gap-2" role="tablist">
              {(["services", "products"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={catalogTab === tab}
                  onClick={() => setCatalogTab(tab)}
                  className={`px-3 py-1 rounded-lg text-sm font-semibold ${
                    catalogTab === tab ? "bg-blue-600 text-white" : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                  }`}
                >
                  {tab === "services" ? t("pos.services") : t("pos.products")}
                </button>
              ))}
            </div>
            <div className="p-4">
              {catalogTab === "services" ? (
                <>
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                    {services.map((service) => (
                      // Two sibling buttons: a button inside a button is invalid HTML.
                      <div key={service.id} className="border rounded-lg hover:border-blue-500 transition-colors">
                        <button
                          type="button"
                          onClick={() => addService(service)}
                          className="block w-full p-3 text-left hover:bg-blue-50 rounded-t-lg"
                        >
                          <div className="font-medium text-sm truncate">{service.name}</div>
                          <div className="text-lg font-bold text-green-600">{formatEuros(service.chargeCents, money)}</div>
                          <div className="text-xs text-gray-500">{service.duration} min</div>
                        </button>
                        <div className="px-3 pb-3">
                          <button
                            type="button"
                            onClick={() => requestQuickSale(service)}
                            className="w-full text-xs bg-blue-600 text-white py-1 rounded hover:bg-blue-700 disabled:bg-blue-300"
                            disabled={processing}
                          >
                            {t("pos.quick_sale")}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                  {services.length === 0 && <div className="text-center py-8 text-gray-500">{t("pos.no_services_available")}</div>}
                </>
              ) : (
                <>
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                    {products.map((product) => {
                      const out = product.trackInventory && product.quantity <= 0;
                      return (
                        <button
                          key={product.id}
                          type="button"
                          disabled={out}
                          onClick={() => addProduct(product)}
                          className="p-3 border rounded-lg text-left hover:border-blue-500 hover:bg-blue-50 transition-colors disabled:opacity-50 disabled:hover:bg-white"
                        >
                          <div className="font-medium text-sm truncate">{product.name}</div>
                          <div className="text-lg font-bold text-green-600">{formatEuros(product.chargeCents, money)}</div>
                          <div className={`text-xs ${out ? "text-red-600" : "text-gray-500"}`}>
                            {product.trackInventory
                              ? out
                                ? t("pos.till.out_of_stock")
                                : t("pos.till.in_stock", { count: product.quantity })
                              : t("pos.till.no_stock_tracking")}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  {products.length === 0 && (
                    <div className="text-center py-8 text-gray-500">
                      {t("pos.till.no_products")}
                      {isAdmin ? ` ${t("pos.till.no_products_admin_hint")}` : ""}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>

        {/* The ticket */}
        <div>
          <div className="bg-white rounded-lg shadow">
            <div className="p-4 border-b">
              <h2 className="text-lg font-semibold">{t("pos.cart")}</h2>
            </div>
            <div className="p-4">
              {/* Client */}
              <div className="mb-4">
                <label className="block text-sm font-medium text-gray-700 mb-1">{t("pos.client_optional")}</label>
                {selectedClient ? (
                  <div className="flex items-center justify-between bg-gray-100 p-2 rounded">
                    <span>
                      {selectedClient.firstName} {selectedClient.lastName}
                    </span>
                    {selectedAppointments.length === 0 && (
                      <button type="button" onClick={() => setSelectedClient(null)} className="text-red-600 text-sm">
                        {t("pos.remove")}
                      </button>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowClientSearch(!showClientSearch)}
                    className="w-full text-left px-3 py-2 border rounded-lg text-gray-500"
                  >
                    {t("pos.add_client")} · {t("pos.walk_in")}
                  </button>
                )}
                {showClientSearch && !selectedClient && (
                  <div className="mt-2">
                    <input
                      type="text"
                      placeholder={t("pos.search_client")}
                      value={clientSearch}
                      onChange={(e) => {
                        setClientSearch(e.target.value);
                        searchClients(e.target.value);
                      }}
                      className="w-full px-3 py-2 border rounded-lg"
                    />
                    {clients.length > 0 && (
                      <div className="mt-2 border rounded-lg max-h-32 overflow-y-auto">
                        {clients.map((client) => (
                          <button
                            type="button"
                            key={client.id}
                            onClick={() => {
                              setSelectedClient(client);
                              setShowClientSearch(false);
                              setClientSearch("");
                            }}
                            className="w-full text-left px-3 py-2 hover:bg-gray-100"
                          >
                            {client.firstName} {client.lastName}
                            {client.phone && <span className="text-gray-500"> - {client.phone}</span>}
                          </button>
                        ))}
                      </div>
                    )}
                    {addingClient ? (
                      <NewClientForm
                        search={clientSearch}
                        onCreated={(_shown, created) => {
                          setSelectedClient(created);
                          setAddingClient(false);
                          setShowClientSearch(false);
                          setClientSearch("");
                          setClients([]);
                          setSearchedFor("");
                        }}
                        onCancel={() => setAddingClient(false)}
                      />
                    ) : (
                      searchedFor && (
                        <div className="mt-2 text-sm text-gray-600">
                          {clients.length === 0 && <p>{t("pos.till.client_not_found", { query: searchedFor })}</p>}
                          <button type="button" onClick={() => setAddingClient(true)} className="mt-1 font-medium text-blue-600 hover:underline">
                            {t("clients.add_new_client")}
                          </button>
                        </div>
                      )
                    )}
                  </div>
                )}
              </div>

              {/* Lines: keyed by what they sell, so each control changes only its own line. */}
              <div className="space-y-2 mb-4">
                {cart.map((item, index) => {
                  const line = ticket.lines[index];
                  return (
                    <div key={item.key} className="flex items-start justify-between gap-2 border-b pb-2">
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-sm break-words">
                          {item.name}
                          {item.kind === "appointment" && <span className="ml-1 text-xs text-purple-700">{t("pos.till.appointment_tag")}</span>}
                        </div>
                        <div className="text-xs text-gray-500">
                          {formatEuros(item.unitCents, money)} × {item.quantity}
                          {item.kind === "appointment" && ` ${t("pos.till.pending_charge")}`}
                          {line && line.netCents !== line.grossCents && (
                            <span className="ml-1 text-gray-700">
                              = <span className="line-through">{formatEuros(line.grossCents, money)}</span> <strong>{formatEuros(line.netCents, money)}</strong>
                            </span>
                          )}
                        </div>
                        {item.kind === "service" && isAdmin && professionals.length > 0 && (
                          <select
                            aria-label={t("pos.till.who_did", { name: item.name })}
                            value={item.professionalId ?? ""}
                            onChange={(e) => setCart((c) => setProfessional(c, item.key, e.target.value || undefined))}
                            className="mt-1 w-full rounded border px-1 py-0.5 text-xs"
                          >
                            {mustChooseProfessional ? (
                              <option value="" disabled>
                                {t("pos.till.choose_who_did")}
                              </option>
                            ) : (
                              <option value="">{t("pos.till.did_it_cashier")}</option>
                            )}
                            {professionals.map((p) => (
                              <option key={p.id} value={p.id}>
                                {t("pos.till.did_it")} {p.firstName} {p.lastName}
                              </option>
                            ))}
                          </select>
                        )}
                        {/* A product earns its seller a commission ("Comisión de productos"). */}
                        {item.kind === "product" && isAdmin && professionals.length > 0 && (
                          <select
                            aria-label={t("pos.till.who_sold", { name: item.name })}
                            value={item.professionalId ?? ""}
                            onChange={(e) => setCart((c) => setProfessional(c, item.key, e.target.value || undefined))}
                            className="mt-1 w-full rounded border px-1 py-0.5 text-xs"
                          >
                            <option value="">{t("pos.till.sold_by_cashier")}</option>
                            {professionals.map((p) => (
                              <option key={p.id} value={p.id}>
                                {t("pos.till.sold_by")} {p.firstName} {p.lastName}
                              </option>
                            ))}
                          </select>
                        )}
                        {canDiscount && line && (
                          <DiscountEditor
                            value={item.discount}
                            baseCents={line.grossCents}
                            amountCents={line.lineDiscountCents}
                            scope="la línea"
                            onChange={(d) => setLineDiscount(item.key, d)}
                            disabled={processing}
                          />
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {item.kind !== "appointment" && (
                          <>
                            <button
                              type="button"
                              aria-label={t("pos.till.one_less", { name: item.name })}
                              onClick={() => setCart((c) => setQuantity(c, item.key, item.quantity - 1))}
                              className="w-6 h-6 rounded bg-gray-200 text-gray-600"
                            >
                              −
                            </button>
                            <span className="w-5 text-center">{item.quantity}</span>
                            <button
                              type="button"
                              aria-label={t("pos.till.one_more", { name: item.name })}
                              disabled={item.stock != null && item.quantity >= item.stock}
                              onClick={() => setCart((c) => setQuantity(c, item.key, item.quantity + 1))}
                              className="w-6 h-6 rounded bg-gray-200 text-gray-600 disabled:opacity-40"
                            >
                              +
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          aria-label={t("pos.till.remove_line", { name: item.name })}
                          onClick={() => setCart((c) => removeLine(c, item.key))}
                          className="text-red-600 text-sm ml-1"
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  );
                })}
                {giftCards.map((card) => (
                  <div key={card.key} className="flex items-start justify-between gap-2 border-b pb-2">
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-sm">{t("pos.till.gift_card")}</div>
                      <div className="text-xs text-gray-500">
                        {formatEuros(card.amountCents, money)} {t("pos.till.no_vat")}
                        {card.recipientName ? ` ${t("pos.till.gift_for", { name: card.recipientName })}` : ""}
                        {card.recipientEmail ? ` ${t("pos.till.gift_sent_to", { email: card.recipientEmail })}` : ""}
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label={t("pos.till.remove_gift_card")}
                      onClick={() => setGiftCards((g) => g.filter((x) => x.key !== card.key))}
                      className="text-red-600 text-sm"
                    >
                      ×
                    </button>
                  </div>
                ))}
                {empty && <div className="text-center py-4 text-gray-500">{t("pos.cart_empty")}</div>}
              </div>

              {/* Loyalty reward */}
              {loyalty?.member && (
                <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-2 text-sm">
                  <div className="mb-1">
                    {t("pos.till.points_label")} <strong className={balanceClass(loyalty.member.currentPoints)}>{loyalty.member.currentPoints}</strong>
                  </div>
                  {isNegativeBalance(loyalty.member.currentPoints) && (
                    <div role="note" className="mb-1 text-xs text-red-700">
                      <strong>{t("pos.loyalty_negative", { points: pointsText(loyalty.member.currentPoints, t) })}.</strong>{" "}
                      {t("pos.loyalty_negative_help")}
                    </div>
                  )}
                  {loyalty.rewards.some((r) => r.redeemable) ? (
                    <select value={rewardId} onChange={(e) => setRewardId(e.target.value)} className="w-full rounded border px-2 py-1">
                      <option value="">{t("pos.till.no_redeem")}</option>
                      {loyalty.rewards
                        .filter((r) => r.redeemable)
                        .map((r) => (
                          <option key={r.id} value={r.id}>
                            {t("pos.till.reward_option", { name: r.name, points: pointsText(r.pointsCost, t) })}
                          </option>
                        ))}
                    </select>
                  ) : (
                    <div className="text-xs text-gray-600">{t("pos.till.no_reward_yet")}</div>
                  )}
                </div>
              )}

              {/* Discount on the whole ticket */}
              {canDiscount && cart.length > 0 && (
                <div className="mb-3">
                  <DiscountEditor
                    value={orderDiscount}
                    baseCents={ticket.orderBaseCents}
                    amountCents={ticket.orderDiscountCents}
                    scope="el ticket"
                    onChange={setOrderDiscount}
                    disabled={processing}
                  />
                  {!isAdmin && <div className="mt-1 text-xs text-gray-500">{t("pos.till.staff_limit_hint", { percent: maxStaffDiscount })}</div>}
                </div>
              )}

              {/* Promotion code: checked and priced by the server */}
              {cart.length > 0 && (
                <div className="mb-3">
                  <label htmlFor="pos-promo-code" className="block text-sm text-gray-700">
                    {t("pos.promo_code")}
                  </label>
                  {promoCode ? (
                    <div className="mt-1 flex items-center justify-between gap-2 rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-sm">
                      <span className="min-w-0 truncate">
                        <code>{promoCode}</code>
                        {quoteFresh && quote!.promotion ? ` · ${quote!.promotion.name}` : ""}
                      </span>
                      <button type="button" onClick={removePromo} disabled={processing} className="shrink-0 text-xs text-red-600">
                        {t("pos.promo_remove")}
                      </button>
                    </div>
                  ) : (
                    <div className="mt-1 flex gap-2">
                      <input
                        id="pos-promo-code"
                        value={promoInput}
                        onChange={(e) => setPromoInput(e.target.value.replace(/\s/g, ""))}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            applyPromo();
                          }
                        }}
                        maxLength={50}
                        autoComplete="off"
                        placeholder={t("pos.promo_code_placeholder")}
                        disabled={processing}
                        className="min-w-0 flex-1 rounded border px-2 py-1 text-sm uppercase"
                      />
                      <button
                        type="button"
                        onClick={applyPromo}
                        disabled={processing || !promoInput.trim()}
                        className="shrink-0 rounded border px-3 py-1 text-sm disabled:opacity-50"
                      >
                        {t("pos.promo_apply")}
                      </button>
                    </div>
                  )}
                  <div className="mt-1 text-xs text-gray-500">{t("pos.promo_code_help")}</div>
                </div>
              )}

              {/* Total: the server's */}
              <div className="border-t pt-4">
                {(ticket.discountCents > 0 || (quoteFresh && !!quote!.promotion)) && (
                  <div className="flex justify-between text-sm text-gray-600">
                    <span>{t("pos.till.subtotal")}</span>
                    <span>{formatEuros(ticket.subtotalCents + giftCardsCents, money)}</span>
                  </div>
                )}
                {ticket.discountCents > 0 && (
                  <div className="flex justify-between text-sm text-rose-700">
                    <span>{t("pos.till.discounts")}</span>
                    <span>−{formatEuros(ticket.discountCents, money)}</span>
                  </div>
                )}
                {quoteFresh && quote!.promotion && (
                  <div className="flex justify-between text-sm text-emerald-700">
                    <span>{t("pos.promo_line", { code: quote!.promotion.code })}</span>
                    <span>−{formatEuros(quote!.promotion.discount, money)}</span>
                  </div>
                )}
                {quoteFresh && quote!.loyalty && (
                  <div className="flex justify-between text-sm text-amber-700">
                    <span>{t("pos.till.points_discount", { reward: quote!.loyalty.rewardName })}</span>
                    <span>−{formatEuros(quote!.loyalty.discount, money)}</span>
                  </div>
                )}
                <div className="flex justify-between text-lg font-bold">
                  <span>{t("pos.total")}</span>
                  <span>{formatEuros(dueCents, money)}</span>
                </div>
                {quoteFresh && quote!.tax.cents > 0 && (
                  <div className="flex justify-between text-xs text-gray-500">
                    <span>{quote!.tax.note}</span>
                    <span>{formatEuros(quote!.tax.cents, money)}</span>
                  </div>
                )}
                {!empty && quoteFresh && quote!.invoice.external && (
                  <div className="mt-1 text-xs text-gray-600">{t("pos.external_invoicing_note")}</div>
                )}
                {!empty && !quoteFresh && !quoteError && !issue && <div className="text-xs text-gray-400">{t("pos.till.calculating")}</div>}
                {(issue || professionalIssue || quoteError || invoiceProblem) && (
                  <div role="alert" className="mt-2 rounded border border-red-200 bg-red-50 p-2 text-xs text-red-700">
                    {issue ?? professionalIssue ?? quoteError ?? invoiceProblem}
                  </div>
                )}
              </div>

              {/* How she pays */}
              {!empty && (
                <div className="mt-4 mb-4">
                  <TenderPanel
                    dueCents={dueCents}
                    rows={tenderRows}
                    onChange={setTenderRows}
                    canUseWallet={!!selectedClient}
                    disabled={processing}
                  />
                  {tenderIssue && quoteFresh && <div className="mt-2 text-xs text-amber-700">{tenderIssue}</div>}
                </div>
              )}

              {doubtId && (
                <div role="alert" data-test="sale-in-doubt" className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                  <p className="font-semibold">{t("pos.till.no_answer_title")}</p>
                  <p className="mt-1">{t("pos.till.doubt_desc")}</p>
                  <button
                    type="button"
                    onClick={() => void checkDoubt()}
                    disabled={checkingDoubt || processing}
                    className="mt-2 rounded border border-amber-400 bg-white px-3 py-1.5 font-medium hover:bg-amber-100 disabled:opacity-50"
                  >
                    {checkingDoubt ? t("pos.till.doubt_checking") : t("pos.till.doubt_check")}
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={requestCheckout}
                disabled={checkoutBlocked}
                className={`w-full py-3 rounded-lg font-semibold ${
                  checkoutBlocked ? "bg-gray-300 text-gray-500 cursor-not-allowed" : "bg-green-600 text-white hover:bg-green-700"
                }`}
              >
                {processing
                  ? t("pos.processing")
                  : empty
                    ? t("pos.cart_empty")
                    : t("pos.till.charge_amount", { amount: formatEuros(dueCents, money) })}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Today's Payments */}
      <div className="bg-white rounded-lg shadow">
        <div className="p-4 border-b">
          <div className="flex justify-between items-center mb-4">
            <h2 className="text-lg font-semibold">{t("pos.today_payments")}</h2>
            <button
              onClick={loadPayments}
              disabled={loading}
              className="px-3 py-1 bg-blue-600 text-white text-sm rounded hover:bg-blue-700 disabled:bg-blue-400 flex items-center gap-1"
            >
              <svg
                className="w-4 h-4"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                />
              </svg>
              {t("common.refresh")}
            </button>
          </div>

          {/* Filters */}
          <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
            {/* Status Filter */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                {t("payments.status")}
              </label>
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
              >
                <option value="">{t("common.all")}</option>
                {/* The server's statuses: the old options (succeeded,
                    processing...) do not exist and are now a 400. */}
                {Object.entries(PAYMENT_STATUS_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            {/* Method Filter */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                {t("payments.method")}
              </label>
              <select
                value={methodFilter}
                onChange={(e) => {
                  setMethodFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
              >
                <option value="">{t("common.all")}</option>
                <option value="card">
                  {t("payments.payment_methods.card")}
                </option>
                <option value="cash">
                  {t("payments.payment_methods.cash")}
                </option>
                <option value="bank_transfer">
                  {t("payments.payment_methods.bank_transfer")}
                </option>
                <option value="bizum">Bizum</option>
                <option value="wallet">
                  {t("payments.payment_methods.wallet")}
                </option>
                <option value="gift_card">{t("pos.till.gift_card")}</option>
              </select>
            </div>

            {/* Client Filter */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                {t("pos.client")}
              </label>
              <input
                type="text"
                list="clients-list"
                value={clientSearchQuery}
                onChange={(e) => {
                  const val = e.target.value;
                  setClientSearchQuery(val);
                  const client = allClients.find(
                    (c) => `${c.firstName} ${c.lastName}` === val,
                  );
                  setClientFilter(client ? client.id : "");
                }}
                placeholder={t("pos.search_client")}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
              />
              <datalist id="clients-list">
                {allClients.map((client) => (
                  <option
                    key={client.id}
                    value={`${client.firstName} ${client.lastName}`}
                  />
                ))}
              </datalist>
              {clientFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setClientFilter("");
                    setClientSearchQuery("");
                  }}
                  className="mt-1 text-xs text-red-600 hover:underline"
                >
                  {t("common.clear")}
                </button>
              )}
            </div>

            {/* Service Filter */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                {t("pos.service")}
              </label>
              <input
                type="text"
                value={serviceFilter}
                onChange={(e) => {
                  setServiceFilter(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder={t("pos.search_service")}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
              />
            </div>

            {/* Clear Filters */}
            <div className="flex items-end">
              <button
                onClick={() => {
                  setStatusFilter("");
                  setMethodFilter("");
                  setClientFilter("");
                  setClientSearchQuery("");
                  setServiceFilter("");
                  setCurrentPage(1);
                }}
                className="w-full px-4 py-2 border border-gray-300 rounded-md text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                {t("common.clear")}
              </button>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-[720px] w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th
                  className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 transition-colors"
                  onClick={() => {
                    setSortBy("id");
                    setSortOrder(sortOrder === "asc" ? "desc" : "asc");
                    setCurrentPage(1);
                  }}
                >
                  <div className="flex items-center">
                    {t("pos.id")}
                    {sortBy === "id" && (
                      <svg
                        className="w-4 h-4 ml-1 text-blue-600"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d={
                            sortOrder === "asc"
                              ? "M5 15l7-7 7 7"
                              : "M19 9l-7 7-7-7"
                          }
                        />
                      </svg>
                    )}
                  </div>
                </th>
                <th
                  className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 transition-colors"
                  onClick={() => {
                    setSortBy("createdAt");
                    setSortOrder(sortOrder === "asc" ? "desc" : "asc");
                    setCurrentPage(1);
                  }}
                >
                  <div className="flex items-center">
                    {t("pos.time")}
                    {sortBy === "createdAt" && (
                      <svg
                        className="w-4 h-4 ml-1 text-blue-600"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d={
                            sortOrder === "asc"
                              ? "M5 15l7-7 7 7"
                              : "M19 9l-7 7-7-7"
                          }
                        />
                      </svg>
                    )}
                  </div>
                </th>
                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  {t("pos.client")}
                </th>
                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  {t("pos.description")}
                </th>
                <th
                  className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 transition-colors"
                  onClick={() => {
                    setSortBy("amount");
                    setSortOrder(sortOrder === "asc" ? "desc" : "asc");
                    setCurrentPage(1);
                  }}
                >
                  <div className="flex items-center">
                    {t("pos.amount")}
                    {sortBy === "amount" && (
                      <svg
                        className="w-4 h-4 ml-1 text-blue-600"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d={
                            sortOrder === "asc"
                              ? "M5 15l7-7 7 7"
                              : "M19 9l-7 7-7-7"
                          }
                        />
                      </svg>
                    )}
                  </div>
                </th>
                <th
                  className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 transition-colors"
                  onClick={() => {
                    setSortBy("method");
                    setSortOrder(sortOrder === "asc" ? "desc" : "asc");
                    setCurrentPage(1);
                  }}
                >
                  <div className="flex items-center">
                    {t("pos.method")}
                    {sortBy === "method" && (
                      <svg
                        className="w-4 h-4 ml-1 text-blue-600"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d={
                            sortOrder === "asc"
                              ? "M5 15l7-7 7 7"
                              : "M19 9l-7 7-7-7"
                          }
                        />
                      </svg>
                    )}
                  </div>
                </th>
                <th
                  className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 transition-colors"
                  onClick={() => {
                    setSortBy("status");
                    setSortOrder(sortOrder === "asc" ? "desc" : "asc");
                    setCurrentPage(1);
                  }}
                >
                  <div className="flex items-center">
                    {t("pos.status")}
                    {sortBy === "status" && (
                      <svg
                        className="w-4 h-4 ml-1 text-blue-600"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d={
                            sortOrder === "asc"
                              ? "M5 15l7-7 7 7"
                              : "M19 9l-7 7-7-7"
                          }
                        />
                      </svg>
                    )}
                  </div>
                </th>
                {isAdmin && (
                  <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    {t("pos.action")}
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {todayPayments.length === 0 ? (
                <tr>
                  <td
                    colSpan={isAdmin ? 8 : 7}
                    className="px-4 py-8 text-center text-gray-500"
                  >
                    {t("pos.no_payments_today")}
                  </td>
                </tr>
              ) : (
                todayPayments.map((payment) => (
                  <tr key={payment.id} className="hover:bg-gray-50">
                    <td className="px-4 py-2 text-sm font-mono text-gray-900">
                      {payment.id.slice(0, 8)}...
                    </td>
                    <td className="px-4 py-2 text-sm text-gray-500">
                      {new Date(payment.createdAt).toLocaleTimeString(dateLocale, {
                        hour: "2-digit",
                        minute: "2-digit",
                        timeZone,
                      })}
                    </td>
                    <td className="px-4 py-2 text-sm text-gray-900">
                      {payment.client &&
                      typeof payment.client === "object" &&
                      payment.client.firstName &&
                      payment.client.lastName
                        ? `${payment.client.firstName} ${payment.client.lastName}`
                        : "-"}
                    </td>
                    <td className="px-4 py-2 text-sm text-gray-500">
                      {payment.description || "-"}
                    </td>
                    <td className="px-4 py-2 text-sm font-medium text-gray-900">
                      {formatEuros(payment.amount, money)}
                    </td>
                    <td className="px-4 py-2 text-sm text-gray-500">
                      {methodLabel(payment.method)}
                    </td>
                    <td className="px-4 py-2">
                      <span
                        className={`px-2 inline-flex text-xs leading-5 font-semibold rounded-full ${
                          payment.status === "paid"
                            ? "bg-green-100 text-green-800"
                            : payment.status === "pending"
                              ? "bg-yellow-100 text-yellow-800"
                              : payment.status === "refunded"
                                ? "bg-gray-100 text-gray-800"
                                : "bg-red-100 text-red-800"
                        }`}
                      >
                        {payment.status === "paid" && (payment.refundedAmount ?? 0) > 0
                          ? t("pos.till.paid_partly_refunded")
                          : statusLabel(payment.status)}
                      </span>
                    </td>
                    {isAdmin && (
                      <td className="px-4 py-2">
                        {refundableCents(payment) > 0 && (
                          <button
                            onClick={() => setPendingVoid(payment)}
                            className="text-red-600 hover:text-red-800 text-sm"
                          >
                            {t("pos.till.refund")}
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Controls */}
        {totalPages > 1 && (
          <div className="bg-white px-4 py-3 flex items-center justify-between border-t border-gray-200 sm:px-6">
            <div className="flex-1 flex justify-between sm:hidden">
              <button
                onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
                disabled={currentPage <= 1}
                className="relative inline-flex items-center px-4 py-2 border border-gray-300 text-sm font-medium rounded-lg text-gray-700 bg-white hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {t("common.previous")}
              </button>
              <button
                onClick={() =>
                  setCurrentPage((prev) => Math.min(prev + 1, totalPages))
                }
                disabled={currentPage >= totalPages}
                className="ml-3 relative inline-flex items-center px-4 py-2 border border-gray-300 text-sm font-medium rounded-lg text-gray-700 bg-white hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {t("common.next")}
              </button>
            </div>
            <div className="hidden sm:flex-1 sm:flex sm:items-center sm:justify-between">
              <div>
                <p className="text-sm text-gray-700">
                  {t("payments.showing")}{" "}
                  <span className="font-medium">
                    {(currentPage - 1) * pageSize + 1}
                  </span>{" "}
                  {t("payments.to")}{" "}
                  <span className="font-medium">
                    {Math.min(currentPage * pageSize, totalPayments)}
                  </span>{" "}
                  {t("payments.of")}{" "}
                  <span className="font-medium">{totalPayments}</span>{" "}
                  {t("payments.results")}
                </p>
              </div>
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-2">
                  <label className="text-sm text-gray-700">
                    {t("common.show")}:
                  </label>
                  <select
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setCurrentPage(1);
                    }}
                    className="border border-gray-300 rounded-md text-sm py-1 px-2"
                  >
                    <option value={10}>10</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() =>
                      setCurrentPage((prev) => Math.max(prev - 1, 1))
                    }
                    disabled={currentPage <= 1}
                    className="px-3 py-1 border border-gray-300 rounded-md text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {t("common.previous")}
                  </button>
                  <span className="text-sm text-gray-700">
                    {currentPage} / {totalPages}
                  </span>
                  <button
                    onClick={() =>
                      setCurrentPage((prev) => Math.min(prev + 1, totalPages))
                    }
                    disabled={currentPage >= totalPages}
                    className="px-3 py-1 border border-gray-300 rounded-md text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {t("common.next")}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmingDiscount}
        title={t("pos.till.confirm_discount_title", {
          total: formatEuros(dueCents, money),
          discount: formatEuros(ticket.discountCents, money),
        })}
        description={
          <>
            {t("pos.till.confirm_discount_amounts", {
              subtotal: formatEuros(ticket.subtotalCents + giftCardsCents, money),
              discount: formatEuros(ticket.discountCents, money),
            })}
            {discountReasons.length > 0 && <> {t("pos.till.confirm_discount_reason", { reasons: discountReasons.join(" · ") })}</>}{" "}
            {t("pos.till.confirm_discount_recorded")}
          </>
        }
        confirmLabel={t("pos.till.charge_with_discount")}
        cancelLabel={t("pos.till.back")}
        loading={processing}
        onCancel={() => setConfirmingDiscount(false)}
        onConfirm={() => {
          setConfirmingDiscount(false);
          void processCheckout();
        }}
      />

      <ConfirmDialog
        open={!!quickSale}
        title={quickSale ? t("pos.till.quick_sale_title", { amount: formatEuros(quickSale.service.chargeCents, money) }) : ""}
        description={
          quickSale ? (
            <div className="space-y-2">
              <p>
                {t("pos.till.quick_sale_body", {
                  service: quickSale.service.name,
                  client: selectedClient ? `${selectedClient.firstName} ${selectedClient.lastName}` : t("pos.walk_in"),
                })}
              </p>
              <label className="flex items-center gap-2 text-sm">
                {t("pos.till.payment_method")}
                <select
                  value={quickSale.method}
                  onChange={(e) => setQuickSale({ ...quickSale, method: e.target.value as TenderMethod })}
                  className="rounded border px-2 py-1"
                >
                  {QUICK_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {t(TENDER_LABEL_KEYS[m])}
                    </option>
                  ))}
                </select>
              </label>
              {/* A manager who also does services charges for others too: always asked (round 5, 12). */}
              {isAdmin && professionals.length > 0 && (
                <label className="flex items-center gap-2 text-sm">
                  {t("pos.till.did_it_label")}
                  <select
                    aria-label={t("pos.till.who_did", { name: quickSale.service.name })}
                    value={quickSale.professionalId ?? ""}
                    onChange={(e) => setQuickSale({ ...quickSale, professionalId: e.target.value || undefined })}
                    className="rounded border px-2 py-1"
                  >
                    <option value="" disabled={mustChooseProfessional}>
                      {t(mustChooseProfessional ? "pos.till.choose_who_did" : "pos.till.cashier")}
                    </option>
                    {professionals.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.firstName} {p.lastName}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {doubtId === quickSale.saleId && (
                <p role="alert" className="rounded border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">
                  {t("pos.till.no_answer_title")}. {t("pos.till.checkout_retry")}
                </p>
              )}
            </div>
          ) : null
        }
        confirmLabel={t("pos.till.charge")}
        cancelLabel={t("pos.till.cancel")}
        loading={processing}
        onCancel={() => setQuickSale(null)}
        onConfirm={() => void processQuickSale()}
      />

      {showGiftCardSale && (
        <GiftCardSaleDialog
          onAdd={(card) => setGiftCards((g) => [...g, { ...card, key: newSaleId() }])}
          onClose={() => setShowGiftCardSale(false)}
        />
      )}

      {receiptOf && (
        <SaleReceipt saleId={receiptOf.saleId} clientEmail={receiptOf.email} canEmail={isAdmin} onClose={() => setReceiptOf(null)} />
      )}

      <RefundPaymentDialog payment={pendingVoid} onClose={() => setPendingVoid(null)} onRefunded={() => void afterRefund()} />
    </div>
  );
}
