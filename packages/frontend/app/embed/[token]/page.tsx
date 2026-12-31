"use client";

import { SalonClockNote } from "@/components/SalonClockNote";
import { useEffect, useRef, useState } from "react";
import { EmailSuggestion } from "@/components/booking/email-suggestion";
import { BookingPaymentChoice } from "@/components/booking/payment-choice";
import {
  BOOKING_PAYMENT_TEXT,
  PaymentChoice,
  ServiceOnlinePayment,
  amountDueNow,
  bookingNeedsPayment,
  euros,
  paymentToSend,
  safeCancelUrl,
  safeCheckoutUrl,
} from "@/lib/booking-payment";
import { useParams } from "next/navigation";
import {
  Calendar,
  Clock,
  Scissors,
  User as UserIcon,
  Check,
  AlertCircle,
  MapPin,
  Phone,
} from "lucide-react";
import {
  appBaseUrl,
  formatPrice,
  preparingOnlineBookings,
  priceOnRequest,
  publicImageSrc,
  type BookingUnavailable,
  type PublicSalonLocation,
} from "@/lib/salon-seo";
import { EMBED_THEME_ATTR, embedTheme } from "@/lib/embed-theme";
import { moneyFormatOf } from "@/lib/money-format";
import { dateLocaleOf } from "@/lib/date-format";
import { rememberUnfinished } from "@/lib/unfinished-booking";
import { type BookingCalendar, clockAt, safeCalendar } from "@/lib/booking-calendar";
import { CalendarLinks } from "@/components/booking/calendar-links";
import { BOOKING_NOTES_MAX, NotesLeft } from "@/components/booking/notes-left";
import { isApiAnswer, isLostAnswer } from "@/lib/api-error-message";
import { newSaleId } from "@/lib/pos-cart";
import { UnfinishedBookingNotice } from "@/components/booking/unfinished-booking-notice";
import { salonPrivacyHref } from "@/lib/salon-legal";
import { postEmbedHeight } from "@/lib/embed-snippet";
import { HoneypotField } from "@/components/booking/honeypot-field";
import { RichText } from "@/components/rich-text";
import { publicPageText as t } from "@/lib/translate";
import {
  BOOKING_CHOICE_TEXT,
  bookingErrorMessage,
  formatBookingDate,
  isBeyondWindow,
  localDateString,
  splitClientName,
  whatsappPromotionsLabel,
} from "@/lib/public-booking";
import {
  bookingLocations,
  choiceAtLocation,
  chosenLocation,
  confirmedPlace,
  locationForProfessional,
  locationFromQuery,
  locationReady,
  professionalsAtLocation,
  professionalsForService,
  servicesAtLocation,
} from "@/lib/public-booking-locations";

interface WidgetConfig {
  tenant: {
    id: string;
    name: string;
    slug: string;
    /** URLs (publicImageSrc), never the uploaded data: URLs. */
    logoUrl?: string | null;
    coverImageUrl?: string | null;
    /** Shown instead of the steps while the salon takes no bookings. */
    phone?: string | null;
    city?: string;
    country?: string;
    timezone: string;
    currency: string;
    language: string;
    /**
     * The tax the service prices include (IVA, IGIC, IPSI): prices are
     * final. Absent from servers older than final prices.
     */
    taxLabel?: string;
  };
  widget: {
    id: string;
    name: string;
    allowedOrigins: string[];
    /** The salon's main colour for the widget (a hex code), when it set one. */
    theme?: { primaryColor?: string | null };
  };
  /**
   * The salon's own privacy policy (https), when it set one; otherwise the
   * widget links to its generated one (/sites/<slug>/privacidad).
   */
  privacyPolicyUrl?: string | null;
  services: Array<{
    id: string;
    name: string;
    description?: string;
    category: string;
    duration: number;
    price: number;
    currency: string;
    images: any;
    /** What a client may pay online when she books (cents). */
    onlinePayment?: ServiceOnlinePayment;
  }>;
  professionals: Array<{
    id: string;
    firstName: string;
    lastName: string;
    bio?: string;
    profileImage?: string;
    specialties: any;
    /** Which services they do (absent from older servers). */
    services?: Array<{ serviceId: string }>;
    /** Where they work, when the salon has locations to pick from. */
    locationIds?: string[];
    primaryLocationId?: string | null;
    /** False: named "Profesional" as the salon chose (Mostrar en la web). */
    listed?: boolean;
  }>;
  /**
   * Two or more locations to book at (multi-local), as on the public booking
   * page: the client picks one, or it follows from the professional. Empty
   * or absent for a salon with one location: no location step.
   */
  locations?: PublicSalonLocation[];
  /**
   * The salon has its WhatsApp number connected: the form offers
   * "Recibir los avisos de mi cita por WhatsApp". Absent from older servers.
   */
  whatsappNotices?: boolean;
  /**
   * ...and its plan includes WhatsApp campaigns: the form offers the
   * optional WhatsApp promotions box. Absent from older servers.
   */
  whatsappPromotions?: boolean;
  /**
   * False while the salon is read-only (trial ended, cancelled, suspended):
   * the widget gives its phone instead of the steps. Absent from older
   * servers (= true).
   */
  acceptsBookings?: boolean;
  /**
   * Why acceptsBookings is false; "not_ready": not set up yet (no service
   * it takes online, or nobody to book with). Older servers said
   * "no_professional".
   */
  bookingUnavailable?: BookingUnavailable;
  /** A service it takes online and someone to book with. Absent from older servers. */
  bookingReady?: boolean;
}

/** "Marta Gil", or "" when there is nobody to name. */
const personName = (p?: { firstName?: string | null; lastName?: string | null } | null) =>
  [p?.firstName, p?.lastName].filter(Boolean).join(" ").trim();

interface Slot {
  time: string;
  available: boolean;
  professionalId?: string;
}

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

export default function EmbedWidgetPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token as string;
  const [config, setConfig] = useState<WidgetConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 410: the salon's page is gone (past its read-only period).
  const [gone, setGone] = useState(false);
  const [step, setStep] = useState<"select" | "details" | "done">("select");
  const [serviceId, setServiceId] = useState("");
  const [professionalId, setProfessionalId] = useState("");
  // One of the salon's locations, when it has several (lib/public-booking-locations.ts).
  const [locationId, setLocationId] = useState("");
  const [date, setDate] = useState("");
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  // The slots could not be read: not the same as a day with none left.
  const [slotsFailed, setSlotsFailed] = useState(false);
  // Bumped to ask for the slots again (after a failed booking).
  const [slotsRefresh, setSlotsRefresh] = useState(0);
  // The visitor's calendar day, set after mount (not the server's UTC one).
  const [today, setToday] = useState("");
  const [time, setTime] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const requestId = useRef<string | null>(null);
  const [bookedReplayed, setBookedReplayed] = useState(false);
  // The hidden field for bots (HoneypotField): a person leaves it empty.
  const [website, setWebsite] = useState("");
  // The two boxes, both unticked (BOOKING_CHOICE_TEXT).
  const [refusesMarketingEmail, setRefusesMarketingEmail] = useState(false);
  // What she picked to pay online, for the service it was picked on.
  const [paymentPick, setPaymentPick] = useState<{ serviceId: string; value: PaymentChoice } | null>(null);
  const [goingToPay, setGoingToPay] = useState(false);
  const [wantsWhatsAppNotices, setWantsWhatsAppNotices] = useState(false);
  // Optional, never pre-ticked (config.whatsappPromotions).
  const [wantsWhatsAppPromotions, setWantsWhatsAppPromotions] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [bookingId, setBookingId] = useState<string | null>(null);
  // "confirmed", or waiting for the salon to confirm it (the salon's setting
  // applies to the widget too): the end screen must not call a request booked.
  const [bookedConfirmed, setBookedConfirmed] = useState(false);
  // "Cancelar mi cita", while she can still cancel online.
  const [bookedCancelUrl, setBookedCancelUrl] = useState<string | null>(null);
  // That link also lets her change the day.
  const [bookedCanMove, setBookedCanMove] = useState(false);
  // Only the first minutes allow it: until when, on her clock.
  const [bookedCancelUntil, setBookedCancelUntil] = useState<string | null>(null);
  const [bookedCalendar, setBookedCalendar] = useState<BookingCalendar | null>(null);
  // Where the server booked it (POST /appointments answers with the location).
  const [bookedPlace, setBookedPlace] = useState<{ name: string; address: string; phone?: string } | null>(null);
  // What the end screen sums up, from what the server booked.
  const [booked, setBooked] = useState<{ service: string; professional: string; date: string; time: string } | null>(null);
  const [bookingError, setBookingError] = useState<string | null>(null);
  // The last day the chosen service can be booked online (GET
  // /appointments/booking-window): the date picker stops there.
  const [bookingWindow, setBookingWindow] = useState<{ serviceId: string; lastDay: string } | null>(null);
  const lastDay = bookingWindow && bookingWindow.serviceId === serviceId ? bookingWindow.lastDay : null;
  // What the widget shows, measured for the salon's page (postEmbedHeight).
  const contentRef = useRef<HTMLDivElement | null>(null);

  // The salon's site sizes the iframe to the widget (the snippet's script,
  // lib/embed-snippet.ts): it is told the height, a bare number, on every
  // change. Without it a fixed 640 px put a scroll inside the page's scroll.
  useEffect(() => {
    const el = contentRef.current;
    if (!el || typeof window === "undefined" || window.parent === window) return;
    const send = () => postEmbedHeight(window.parent, el.getBoundingClientRect().height);
    send();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(send);
    observer.observe(el);
    return () => observer.disconnect();
  }, [config, error]);

  // The tab and screen readers name the widget after the salon.
  useEffect(() => {
    if (config?.tenant.name) document.title = t("publicPages.widget.tabTitle", { salon: config.tenant.name });
  }, [config?.tenant.name]);

  useEffect(() => {
    if (!token) return;
    fetch(`${API}/embed/${token}`)
      .then(async (r) => {
        if (r.status === 410) setGone(true);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data: WidgetConfig) => {
        setConfig(data);
        // ?locationId=<id> or ?location=<slug> on the embed URL: that location.
        const linked = locationFromQuery(new URLSearchParams(window.location.search), bookingLocations(data));
        if (linked) setLocationId(linked);
      })
      .catch((err) => setError(err.message ?? t("publicPages.widget.loadFailed")));
  }, [token]);

  // The locations to choose from: none unless the salon has two or more.
  const locations = config ? bookingLocations(config) : [];

  useEffect(() => {
    setToday(localDateString());
  }, []);

  // A time belongs to the service, professional and day it was offered for:
  // changing any of them drops it, or the old time went out with the new ones.
  useEffect(() => {
    setTime("");
  }, [serviceId, professionalId, date, locationId]);

  useEffect(() => {
    if (!config || !serviceId) return;
    let cancelled = false;
    const q = new URLSearchParams({ tenantId: config.tenant.id, serviceId });
    fetch(`${API}/appointments/booking-window?${q.toString()}`)
      .then(async (r) => (r.ok ? r.json() : null))
      .then((w) => {
        if (!cancelled && w?.lastDay) setBookingWindow({ serviceId, lastDay: w.lastDay });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [config, serviceId]);

  useEffect(() => {
    setSlots([]);
    setSlotsFailed(false);
    if (
      !config ||
      !serviceId ||
      !date ||
      !locationReady(bookingLocations(config), locationId) ||
      // Too far ahead: the message says so, nothing to ask.
      isBeyondWindow(date, lastDay)
    ) {
      setSlotsLoading(false);
      return;
    }
    let cancelled = false;
    setSlotsLoading(true);
    const params = new URLSearchParams({
      tenantId: config.tenant.id,
      date,
      serviceId,
      duration: String(
        config.services.find((s) => s.id === serviceId)?.duration ?? 60,
      ),
    });
    if (professionalId) params.append("professionalId", professionalId);
    // "Cualquiera": only this widget's professionals, as the booking assigns.
    else params.append("widgetInstanceId", config.widget.id);
    // At that location (multi-local): only the times of who works there.
    if (locationId) params.append("locationId", locationId);
    fetch(`${API}/appointments/available-slots?${params.toString()}`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data: Slot[]) => {
        if (cancelled) return;
        const free = data.filter((s: any) => s.isAvailable ?? s.available ?? true);
        setSlots(free);
        // Keep a picked time only while it is still free.
        setTime((prev) => (prev && !free.some((s) => s.time === prev) ? "" : prev));
      })
      .catch(() => {
        if (cancelled) return;
        setSlots([]);
        setSlotsFailed(true);
      })
      .finally(() => {
        if (!cancelled) setSlotsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [config, serviceId, professionalId, date, locationId, slotsRefresh, lastDay]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!config || !time) return;
    setSubmitting(true);
    setBookingError(null);
    const paymentSent = paymentToSend(
      config.services.find((s) => s.id === serviceId)?.onlinePayment,
      paymentPick && paymentPick.serviceId === serviceId ? paymentPick.value : null,
    );
    try {
      // "Ana" is Ana with no last name, not "Ana Ana".
      const { firstName, lastName } = splitClientName(name);
      requestId.current ??= newSaleId();
      const body = {
        // Kept until the server answers: a retry after a lost answer gets the booking already made.
        requestId: requestId.current,
        tenantId: config.tenant.id,
        serviceId,
        professionalId,
        scheduledDate: date,
        scheduledTime: time,
        notes: notes || undefined,
        source: "widget",
        widgetInstanceId: config.widget.id,
        // The location she picked, when the salon has several.
        ...(locationId ? { locationId } : {}),
        // The phone is required (the salon's way to reach the client about a
        // change); the email is optional.
        clientInfo: { firstName, lastName, phone, email: email.trim() || undefined },
        // The señal or the whole service, when the service takes payments online.
        ...(paymentSent ? { payment: paymentSent } : {}),
        // Only what she ticked: an unticked box sends nothing.
        ...(refusesMarketingEmail ? { refusesMarketingEmail: true } : {}),
        ...(config.whatsappNotices && wantsWhatsAppNotices ? { wantsWhatsAppNotices: true } : {}),
        ...(config.whatsappPromotions && wantsWhatsAppPromotions ? { wantsWhatsAppPromotions: true } : {}),
        ...(website ? { website } : {}),
      };
      const res = await fetch(`${API}/appointments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }).catch(() => null);
      const refusal = res && !res.ok ? await res.json().catch(() => null) : null;
      if (!res || isLostAnswer({ status: res.status, answered: isApiAnswer(refusal) })) throw new Error(t("bookingPublic.no_answer"));
      // Any other answer ends this attempt.
      requestId.current = null;
      if (!res.ok) {
        // In Spanish, without NestJS's field path ("clientInfo.").
        throw new Error(bookingErrorMessage(refusal?.message) || `HTTP ${res.status}`);
      }
      const appt = await res.json();
      // She has to pay to confirm it: held for her, announced when Stripe
      // says it is paid. Off to the payment page (the widget sits in an
      // iframe on the salon's site: the whole window goes, so Stripe's page
      // is not framed).
      if (bookingNeedsPayment(appt)) {
        const url = safeCheckoutUrl(appt.payment.checkoutUrl);
        if (!url) throw new Error(BOOKING_PAYMENT_TEXT.payFailed);
        setGoingToPay(true);
        rememberUnfinished(config.tenant.slug, {
          manageUrl: appt.payment.manageUrl ?? undefined,
          holdUntil: appt.payment.holdUntil,
          serviceName: config.services.find((s) => s.id === serviceId)?.name ?? "",
          date,
          time,
        });
        try {
          (window.top ?? window).location.assign(url);
        } catch {
          window.location.assign(url);
        }
        return;
      }
      setBookingId(appt.id);
      setBookedConfirmed(appt?.status === "confirmed");
      setBookedCancelUrl(safeCancelUrl(appt?.cancelUrl));
      setBookedCanMove(appt?.canMove === true);
      setBookedCancelUntil(clockAt(appt?.cancelUntil, dateLocaleOf(config.tenant), config.tenant.timezone));
      setBookedReplayed(appt?.replayed === true);
      setBookedCalendar(safeCalendar(appt?.calendar));
      setBookedPlace(confirmedPlace(bookingLocations(config), locationId, appt));
      setBooked({
        service: appt?.service?.name ?? config.services.find((s) => s.id === serviceId)?.name ?? "",
        professional: personName(appt?.professional ?? config.professionals.find((x) => x.id === professionalId)),
        date: appt?.scheduledDate ? String(appt.scheduledDate).slice(0, 10) : date,
        time: appt?.scheduledTime ?? time,
      });
      setStep("done");
    } catch (err: any) {
      setBookingError(err.message || t("publicPages.widget.bookFailed"));
      // The slot may have been taken meanwhile: ask again, and a time no
      // longer free is dropped (see the slots effect). Not without an answer
      // (the id is kept then): her own booking may be what took it, and she
      // has to be able to press again.
      if (!requestId.current) setSlotsRefresh((n) => n + 1);
    } finally {
      setSubmitting(false);
    }
  }

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
        <div className="bg-white rounded-xl p-6 shadow max-w-md w-full text-center">
          <AlertCircle className="w-10 h-10 text-red-500 mx-auto mb-3" />
          <h1 className="font-semibold text-gray-900">
            {gone ? t("publicPages.widget.goneTitle") : t("publicPages.widget.unavailableTitle")}
          </h1>
          <p className="text-sm text-gray-500 mt-2">
            {gone ? t("publicPages.widget.goneBody") : t("publicPages.widget.unavailableBody")}
          </p>
        </div>
      </div>
    );
  }
  if (!config) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-gray-500">{t("publicPages.common.loading")}</div>
      </div>
    );
  }

  const selectedService = config.services.find((s) => s.id === serviceId);
  const selectedProfessional = config.professionals.find((x) => x.id === professionalId);
  const dueNow = amountDueNow(
    selectedService?.onlinePayment,
    paymentPick && paymentPick.serviceId === serviceId ? paymentPick.value : null,
  );
  // With a location step: only what can be booked at the chosen location
  // (before one is chosen, every service and whoever works at any of them).
  const servicesHere = servicesAtLocation(config.services, config.professionals, locations, locationId);
  // Who does the chosen service (as on the salon's page): picking one who
  // does not only ever showed "No hay huecos".
  const professionalsAtHere = professionalsAtLocation(config.professionals, locations, locationId);
  const professionalsHere = serviceId ? professionalsForService(professionalsAtHere, serviceId) : professionalsAtHere;
  const pickService = (id: string) => {
    setServiceId(id);
    if (professionalId && !professionalsForService(config.professionals, id).some((p) => p.id === professionalId)) {
      setProfessionalId("");
    }
  };
  const locationHere = chosenLocation(locations, locationId);
  const pickLocation = (id: string) => {
    setLocationId(id);
    const kept = choiceAtLocation({ serviceId, professionalId }, config.services, config.professionals, locations, id);
    setServiceId(kept.serviceId);
    setProfessionalId(kept.professionalId);
  };

  const logo = publicImageSrc(config.tenant.logoUrl);
  const cover = publicImageSrc(config.tenant.coverImageUrl);
  const takesBookings = config.acceptsBookings !== false;
  const salonPhone = config.tenant.phone?.trim() || null;
  // How the salon writes money: its country's locale and its currency (Spain/EUR when absent).
  const money = moneyFormatOf(config.tenant);
  const dateLocale = dateLocaleOf(config.tenant);
  const priceLabel = (s: { price: number; currency: string }) =>
    priceOnRequest(s.price)
      ? t("publicPages.widget.onRequest")
      : formatPrice(Number(s.price), s.currency || money.currency, money.locale);
  // The salon's main colour, when it set one (lib/embed-theme.ts).
  const theme = embedTheme(config.widget.theme?.primaryColor);
  // Absolute: the widget is framed on the salon's own site.
  const privacyHref = salonPrivacyHref(
    { slug: config.tenant.slug, privacyPolicyUrl: config.privacyPolicyUrl },
    appBaseUrl(),
  );

  return (
    <div
      className="min-h-screen bg-gradient-to-br from-purple-50 to-white"
      {...(theme ? { [EMBED_THEME_ATTR]: "", style: theme.vars as React.CSSProperties } : {})}
    >
      {/* Only class selectors and var() of a validated hex: nothing the salon typed. */}
      {theme && <style dangerouslySetInnerHTML={{ __html: theme.css }} />}
      <div ref={contentRef}>
      {/* The salon's cover photo (Ajustes > Salón) above its name. */}
      {cover && (
        <img
          src={cover}
          alt=""
          width={1200}
          height={300}
          className="block h-28 w-full object-cover sm:h-40"
        />
      )}
      <header className="bg-white border-b border-gray-200 px-4 sm:px-6 py-4 flex items-center gap-3">
        {logo && (
          <img
            src={logo}
            alt=""
            width={40}
            height={40}
            className="w-10 h-10 rounded-full object-cover"
          />
        )}
        <div className="min-w-0">
          <h1 className="font-semibold text-gray-900 break-words">{config.tenant.name}</h1>
          <p className="text-xs text-gray-500">{t("publicPages.widget.onlineBooking")}</p>
        </div>
      </header>

      <main className="max-w-3xl mx-auto p-4 sm:p-6">
        {/* Not set up yet (a new salon): "preparando sus reservas online",
            with its phone as a link when it has one. */}
        {!takesBookings && preparingOnlineBookings(config) && (
          <div data-test="widget-booking-not-ready" className="text-center space-y-3 py-8 text-gray-700">
            <p>
              <span className="block font-semibold">{t("publicPages.widget.preparing")}</span>
              {t("publicPages.widget.comeBack")}
            </p>
            {salonPhone && (
              <p>
                <RichText
                  text={t("publicPages.widget.meanwhileCall")}
                  params={{ phone: salonPhone }}
                  marks={{
                    a: (content) => (
                      <a
                        href={`tel:${salonPhone.replace(/\s+/g, "")}`}
                        target="_top"
                        className="font-semibold text-purple-700 underline hover:text-purple-900"
                      >
                        {content}
                      </a>
                    ),
                  }}
                />
              </p>
            )}
          </div>
        )}
        {/* No online booking while the salon is read-only: its phone. */}
        {!takesBookings && !preparingOnlineBookings(config) && (
          <div data-test="widget-booking-unavailable" className="text-center space-y-4 py-8">
            <p className="text-gray-700">{t("publicPages.widget.cannotBookNow")}</p>
            {salonPhone && (
              <a
                href={`tel:${salonPhone.replace(/\s+/g, "")}`}
                target="_top"
                className="inline-flex items-center gap-2 rounded-lg bg-purple-600 px-5 py-2.5 font-medium text-white hover:bg-purple-700"
              >
                <Phone className="w-4 h-4" aria-hidden="true" />
                {t("publicPages.widget.callPhone", { phone: salonPhone })}
              </a>
            )}
          </div>
        )}
        {takesBookings && step === "select" && (
          <div className="space-y-6">
            <UnfinishedBookingNotice
              slug={config.tenant.slug}
              t={t}
              dateLocale={dateLocale}
              timeZone={config.tenant.timezone}
              onReturn={() => setGoingToPay(false)}
            />
            {locations.length > 0 && (
              <div data-test="widget-location-step">
                <h2 className="font-semibold text-gray-900 mb-3 flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-purple-600" /> {t("publicPages.widget.location")}
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {locations.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      aria-pressed={locationId === l.id}
                      onClick={() => pickLocation(l.id)}
                      className={`text-left p-4 border rounded-lg transition ${
                        locationId === l.id
                          ? "border-purple-500 bg-purple-50"
                          : "border-gray-200 hover:border-purple-300"
                      }`}
                    >
                      <div className="font-medium text-gray-900">{l.name}</div>
                      {l.address && <div className="text-xs text-gray-500 mt-1">{l.address}</div>}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div>
              <h2 className="font-semibold text-gray-900 mb-3 flex items-center gap-2">
                <Scissors className="w-4 h-4 text-purple-600" /> {t("publicPages.widget.service")}
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {servicesHere.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    aria-pressed={serviceId === s.id}
                    onClick={() => pickService(s.id)}
                    className={`text-left p-4 border rounded-lg transition ${
                      serviceId === s.id
                        ? "border-purple-500 bg-purple-50"
                        : "border-gray-200 hover:border-purple-300"
                    }`}
                  >
                    <div className="font-medium text-gray-900">{s.name}</div>
                    {s.description && (
                      <div className="text-xs text-gray-500 mt-1 line-clamp-2">
                        {s.description}
                      </div>
                    )}
                    <div className="flex items-center justify-between mt-2 text-sm">
                      <span className="text-gray-500">
                        <Clock className="inline w-3 h-3 mr-1" />
                        {t("publicPages.widget.minutes", { n: s.duration })}
                      </span>
                      <span className="font-semibold text-purple-600">{priceLabel(s)}</span>
                    </div>
                  </button>
                ))}
              </div>
              {config.tenant.taxLabel && (
                <p data-test="widget-tax-included" className="mt-2 text-xs text-gray-500">
                  {t("publicPages.widget.taxIncluded", { tax: config.tenant.taxLabel })}
                </p>
              )}
            </div>

            <div>
              <h2 className="font-semibold text-gray-900 mb-3 flex items-center gap-2">
                <UserIcon className="w-4 h-4 text-purple-600" /> {t("publicPages.widget.professional")}
              </h2>
              <div className="grid grid-cols-1 min-[360px]:grid-cols-2 md:grid-cols-3 gap-3">
                <button
                  type="button"
                  aria-pressed={!professionalId}
                  onClick={() => setProfessionalId("")}
                  className={`p-3 border rounded-lg text-sm transition ${
                    !professionalId
                      ? "border-purple-500 bg-purple-50"
                      : "border-gray-200 hover:border-purple-300"
                  }`}
                >
                  {t("publicPages.widget.anyone")}
                </button>
                {professionalsHere.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={professionalId === p.id}
                    onClick={() => {
                      setProfessionalId(p.id);
                      // No location chosen yet: hers (her main one when she works at several).
                      setLocationId((current) => locationForProfessional(p, locations, current));
                    }}
                    className={`p-3 border rounded-lg text-sm transition break-words ${
                      professionalId === p.id
                        ? "border-purple-500 bg-purple-50"
                        : "border-gray-200 hover:border-purple-300"
                    }`}
                  >
                    {p.firstName} {p.lastName}
                  </button>
                ))}
              </div>
            </div>

            {serviceId && !locationReady(locations, locationId) && (
              <p className="text-sm text-gray-500" aria-live="polite">
                {t("publicPages.widget.pickLocation")}
              </p>
            )}
            {serviceId && locationReady(locations, locationId) && (
              <div>
                <h2 className="font-semibold text-gray-900 mb-3 flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-purple-600" aria-hidden="true" />
                  <label htmlFor="widget-date">{t("publicPages.widget.dateTime")}</label>
                </h2>
                <input
                  id="widget-date"
                  type="date"
                  aria-label={t("publicPages.widget.date")}
                  value={date}
                  min={today || undefined}
                  max={lastDay || undefined}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full md:w-1/3 border border-gray-300 rounded-lg px-3 py-2"
                />
                {date && slots.length > 0 && (
                  <SalonClockNote t={t} timeZone={config.tenant.timezone} day={date} className="mt-3 block text-sm text-gray-600" />
                )}
                {date && (
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 mt-3">
                    {slots.length === 0 && (
                      <div className="col-span-full text-sm text-gray-500" aria-live="polite">
                        {isBeyondWindow(date, lastDay) && lastDay
                          ? t("publicPages.widget.onlyUntil", { date: formatBookingDate(lastDay, dateLocale) })
                          : slotsLoading
                            ? t("publicPages.widget.searching")
                            : slotsFailed
                              ? t("publicPages.widget.slotsFailed")
                              : t("publicPages.widget.noSlots")}
                        {slotsFailed && !slotsLoading && (
                          <button
                            type="button"
                            data-test="widget-slots-retry"
                            onClick={() => setSlotsRefresh((n) => n + 1)}
                            className="ml-2 text-purple-700 underline"
                          >
                            {t("publicPages.common.retry")}
                          </button>
                        )}
                      </div>
                    )}
                    {slots.map((slot) => (
                      <button
                        key={slot.time}
                        type="button"
                        aria-pressed={time === slot.time}
                        onClick={() => {
                          setTime(slot.time);
                          setStep("details");
                        }}
                        className={`p-2 border rounded text-sm transition ${
                          time === slot.time
                            ? "border-purple-500 bg-purple-50"
                            : "border-gray-200 hover:border-purple-300"
                        }`}
                      >
                        {slot.time}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {takesBookings && step === "details" && (
          <form onSubmit={handleSubmit} className="relative space-y-4">
            <HoneypotField value={website} onChange={setWebsite} />
            <div className="bg-purple-50 border border-purple-200 rounded-lg p-3 text-sm">
              <strong>{selectedService?.name}</strong>
              {selectedProfessional && ` · ${personName(selectedProfessional)}`}
              {locationHere && ` · ${locationHere.name}`}
              <br />
              {date ? formatBookingDate(date, dateLocale) : ""} · {time || "--:--"}
              {selectedService && ` · ${priceLabel(selectedService)}`}
            </div>
            {!time && (
              <div className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">
                {t("publicPages.widget.slotGone")}
              </div>
            )}
            {/* Labelled: a placeholder goes as soon as she types, and a
                screen reader then has no name for the field. */}
            <div>
              <label htmlFor="widget-name" className="block text-sm font-medium text-gray-700 mb-1">
                {t("publicPages.widget.nameLabel")}
              </label>
              <input
                id="widget-name"
                required
                autoComplete="name"
                placeholder={t("publicPages.widget.namePlaceholder")}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2"
              />
            </div>
            <div>
              <label htmlFor="widget-phone" className="block text-sm font-medium text-gray-700 mb-1">
                {t("publicPages.widget.phoneLabel")}
              </label>
              <input
                id="widget-phone"
                required
                type="tel"
                autoComplete="tel"
                placeholder={t("publicPages.widget.phonePlaceholder")}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2"
              />
            </div>
            <div>
              <label htmlFor="widget-email" className="block text-sm font-medium text-gray-700 mb-1">
                {t("publicPages.widget.emailLabel")}
              </label>
              <input
                id="widget-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2"
              />
              <EmailSuggestion value={email} onAccept={setEmail} />
            </div>
            <label htmlFor="widget-notes" className="sr-only">
              {t("publicPages.widget.notes")}
            </label>
            <textarea
              id="widget-notes"
              placeholder={t("publicPages.widget.notes")}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              maxLength={BOOKING_NOTES_MAX}
              aria-describedby="widget-notes-left"
              className="w-full border border-gray-300 rounded-lg px-3 py-2"
            />
            <NotesLeft id="widget-notes-left" length={notes.length} t={t} />
            {config.whatsappNotices && (
              <label className="flex items-start gap-2 text-sm text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={wantsWhatsAppNotices}
                  onChange={(e) => setWantsWhatsAppNotices(e.target.checked)}
                  className="mt-0.5"
                />
                <span>{BOOKING_CHOICE_TEXT.whatsappNotices}</span>
              </label>
            )}
            {config.whatsappPromotions && (
              <div>
                <label className="flex items-start gap-2 text-sm text-gray-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={wantsWhatsAppPromotions}
                    onChange={(e) => setWantsWhatsAppPromotions(e.target.checked)}
                    aria-describedby="widget-whatsapp-promotions-notice"
                    className="mt-0.5"
                  />
                  <span>{whatsappPromotionsLabel(config.tenant.name)}</span>
                </label>
                <p id="widget-whatsapp-promotions-notice" className="mt-1 ml-6 text-xs text-gray-500">
                  {BOOKING_CHOICE_TEXT.whatsappPromotionsNotice}
                </p>
              </div>
            )}
            <div>
              <label className="flex items-start gap-2 text-sm text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={refusesMarketingEmail}
                  onChange={(e) => setRefusesMarketingEmail(e.target.checked)}
                  aria-describedby="widget-marketing-notice"
                  className="mt-0.5"
                />
                <span>{BOOKING_CHOICE_TEXT.emailRefusal}</span>
              </label>
              <p id="widget-marketing-notice" className="mt-1 ml-6 text-xs text-gray-500">
                {BOOKING_CHOICE_TEXT.emailNotice}
              </p>
            </div>
            {bookingError && (
              <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded p-2">
                {bookingError}
              </div>
            )}
            <BookingPaymentChoice
              offer={selectedService?.onlinePayment}
              choice={paymentPick && paymentPick.serviceId === serviceId ? paymentPick.value : null}
              onChange={(value) => setPaymentPick({ serviceId, value })}
              disabled={submitting || goingToPay}
              money={money}
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setStep("select")}
                className="px-4 py-2 border border-gray-300 rounded-lg"
              >
                {t("publicPages.widget.back")}
              </button>
              <button
                type="submit"
                disabled={submitting || goingToPay || !time}
                className="flex-1 bg-purple-600 text-white px-4 py-2 rounded-lg hover:bg-purple-700 disabled:opacity-50"
              >
                {goingToPay
                  ? BOOKING_PAYMENT_TEXT.redirecting
                  : submitting
                    ? t("publicPages.common.sending")
                    : dueNow
                      ? BOOKING_PAYMENT_TEXT.payButton(euros(dueNow, money))
                      : t("publicPages.widget.confirm")}
              </button>
            </div>
            {/* Who uses these details and what for (RGPD art. 13). */}
            <p className="text-xs text-gray-500">
              <RichText
                text={t("publicPages.widget.dataUse")}
                params={{ salon: config.tenant.name }}
                marks={{
                  a: (content) => (
                    <a
                      href={privacyHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline hover:text-purple-700"
                    >
                      {content}
                    </a>
                  ),
                }}
              />
            </p>
          </form>
        )}

        {step === "done" && (
          <div className="text-center space-y-3 py-12">
            <Check className="w-12 h-12 text-green-600 mx-auto" />
            <h2 data-test="widget-done-title" className="text-xl font-semibold text-gray-900">
              {bookedConfirmed ? t("publicPages.widget.doneConfirmed") : t("publicPages.widget.doneRequested")}
            </h2>
            <p className="text-sm text-gray-500">
              {bookedConfirmed
                ? email.trim()
                  ? t("publicPages.widget.confirmedEmail", { email: email.trim() })
                  : t("publicPages.widget.confirmedPhone")
                : email.trim()
                  ? t("publicPages.widget.requestedEmail", { email: email.trim() })
                  : t("publicPages.widget.requestedPhone")}
            </p>
            {bookedReplayed && <p className="text-sm text-gray-700">{t("bookingPublic.already_booked")}</p>}
            {booked && (
              <dl
                data-test="widget-booked-summary"
                className="mx-auto grid w-fit max-w-full grid-cols-[auto,1fr] gap-x-4 gap-y-1 rounded-lg bg-gray-50 p-4 text-left text-sm"
              >
                <dt className="text-gray-500">{t("bookingPublic.summary_service")}</dt>
                <dd className="font-medium text-gray-900">{booked.service}</dd>
                {booked.professional && (
                  <>
                    <dt className="text-gray-500">{t("bookingPublic.summary_professional")}</dt>
                    <dd className="font-medium text-gray-900">{booked.professional}</dd>
                  </>
                )}
                <dt className="text-gray-500">{t("bookingPublic.summary_date")}</dt>
                <dd className="font-medium text-gray-900">{formatBookingDate(booked.date, dateLocale)}</dd>
                <dt className="text-gray-500">{t("bookingPublic.summary_time")}</dt>
                <dd className="font-medium text-gray-900">
                  {booked.time}{" "}
                  <SalonClockNote t={t} timeZone={config.tenant.timezone} day={date} className="font-normal text-gray-600" />
                </dd>
                <dt className="text-gray-500">{t("bookingPublic.summary_location")}</dt>
                <dd data-test="widget-booked-at" className="font-medium text-gray-900">
                  {bookedPlace ? bookedPlace.name : config.tenant.name}
                  {bookedPlace?.address ? ` · ${bookedPlace.address}` : ""}
                  {bookedPlace?.phone ? ` · ${bookedPlace.phone}` : ""}
                </dd>
                {selectedService && !priceOnRequest(selectedService.price) && (
                  <>
                    <dt className="text-gray-500">{t("bookingPublic.summary_price")}</dt>
                    <dd data-test="widget-booked-price" className="font-medium text-gray-900">
                      {priceLabel(selectedService)}
                    </dd>
                  </>
                )}
              </dl>
            )}
            <CalendarLinks calendar={bookedCalendar} />
            {bookedCancelUrl && (
              <p className="text-sm text-gray-600">
                {bookedCancelUntil &&
                  `${
                    bookedCanMove
                      ? t("bookingPublic.done_move_until", { time: bookedCancelUntil })
                      : t("bookingPublic.done_cancel_until", { time: bookedCancelUntil })
                  } `}
                <a
                  data-test="widget-cancel-link"
                  href={bookedCancelUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-purple-700 underline"
                >
                  {bookedCanMove ? t("bookingPublic.done_move_link") : t("publicPages.widget.cancelLink")}
                </a>
              </p>
            )}
            {bookingId && (
              <p className="text-xs text-gray-500">{t("publicPages.widget.ref", { ref: bookingId.slice(0, 8) })}</p>
            )}
          </div>
        )}
      </main>
      </div>
    </div>
  );
}