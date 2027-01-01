import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Logger,
  Optional,
} from "@nestjs/common";
import { countryPackOf, DEFAULT_COUNTRY_PACK, DEFAULT_SALON_TIMEZONE } from "@kira/shared";
import { clientText as t } from "../translations/client-texts";
import { salonHasSmsNotices } from "../notifications/sms-plan-gate";
import { PrismaService } from "../common/prisma/prisma.service";
import {
  ShiftWindow,
  bookingSlotStep,
  candidateStarts,
  clockOf as clockOfMinutes,
  notInTeam,
  workingWindowsFor,
  bookableWindows,
  fitsInShifts,
  minutesOf,
  salonWindowsFor,
  subtractWindows,
} from "./working-hours";
import { availableWindows, dayBlocks, salonClosedOn } from "../time-off/time-off-rules";
import { timeOffBetween } from "../time-off/time-off-query";
import { ProductEventsService, PRODUCT_EVENTS } from "../common/telemetry/product-events.service";
import {
  AppointmentStatus,
  PaymentStatus,
  AppointmentSource,
} from "@prisma/client";
import { NotificationsService } from "../notifications/notifications.service";
import { ClientCadenceService } from "../rebooking/client-cadence.service";
import { WaitListService } from "../wait-list/wait-list.service";
import { LoyaltyService } from "../loyalty/loyalty.service";
import { InvoiceService } from "../invoices/invoices.service";
import { EmailService } from "../notifications/services/email.service";
import { SmsService } from "../notifications/services/sms.service";
import {
  AppointmentNoticeKind,
  WhatsAppTemplateService,
} from "../whatsapp/whatsapp-template.service";
import { NotificationType } from "../notifications/dto";
import { salonTeamRecipients } from "./salon-team-recipients";
import { TranslationsService } from "../translations/translations.service";
import { ConsentService } from "../consent/consent.service";
import { publicNameOf } from "../public-site/public-professional";
import { refreshClientStats } from "../clients/client-stats";
import { salonInstant } from "./salon-time";
import { NO_SHOW_BEFORE_START_MESSAGE, startsLater } from "./no-show-timing";
import { SalonBookingAlertsService } from "./salon-booking-alerts.service";
import { PublicBookingNoticesService } from "./public-booking-notices.service";
import { PushService } from "../push/push.service";
import type { PushEvent } from "../push/push-message";
import { assertCanBook, assertCanReschedule, salonDayAndTime } from "./reschedule-check";
import {
  MoveScope,
  VisitService,
  changedServices,
  clientDoubleBooked,
  currentVisitSchedule,
  planRetime,
  planVisitMove,
  visitSpan,
} from "./visit-move";
import { VisitTeam, professionalChanged, visitTeamText } from "./professional-change";
import { realEmail } from "../common/placeholder-email";
import {
  BusyBlock,
  VISIT_ROW_ORDER,
  VISIT_ROW_SELECT,
  appointmentBusyBlocks,
  cleanupMinutesOf,
  clashesWithBlock,
  plannedCleanup,
  VisitRow,
  clockOf,
  endClock,
  freesProfessional,
  isLiveRow,
  layoutVisit,
  normalizeAddons,
  visitSchedule,
  visitTotals,
} from "./visit-totals";
import { editChangesRows, planRowEdit } from "./visit-edit";
import { priceIsFrozen } from "./visit-sync";
import { bookedAddon, bookedService, bookedServiceName, snapshotAddons, snapshotOf, visitServiceName, VISIT_NAME_ROWS, withBookedService, withVisitName } from "./appointment-snapshot";
import { VISIT_LINE_PROFESSIONAL, colleagueProfessional } from "./appointment-response";
import { appointmentLocationId } from "../multi-location/appointment-location";
import { assertProfessionalsAt, professionalsAt } from "../multi-location/professional-locations";
import { rebookUrl } from "../web-domain/rebook-url";
import {
  bookingPlace,
  clientLocations,
  formatLocationAddress,
  professionalLocationsOf,
} from "../multi-location/client-locations";
import {
  clientEmailFilter,
  findClientIdByPhone,
  normalizeClientEmail,
  normalizeClientPhone,
  salonCountry,
} from "../clients/client-contact";
import { takesBookings } from "../common/guards/read-only-tenant.guard";
import { assertSalonBookingReady } from "../public-site/booking-availability";
import type { OnlineBookingDto, StaffBookingDto } from "./dto/book-appointment.dto";
import { UpdateAppointmentDto } from "./dto/update-appointment.dto";
import type { ClientMoveDto, ClientMoveSlot } from "./dto/client-move.dto";
import { type ClientMoveState, anyoneMayTakeIt, clientMoveState } from "./client-move";
import type { UpdateAppointmentPaymentDto } from "./dto/update-appointment-payment.dto";
import { appointmentTotalCents, assertVisitChargeable } from "../payments/appointment-payment";
import { moneyOfCatalogueCents, salonTaxBasis, type SalonTaxBasis } from "../payments/appointment-charge";
import { appointmentDeleteBlocker, deleteAppointmentRow } from "./appointment-delete";
import type Stripe from "stripe";
import { KeyedTurns } from "../common/keyed-turns";
import { formatMoneyCents, moneyFormatOf } from "@kira/shared";
import { bookedForName, visitorForEmail, visitorLabel } from "./booked-for";
import { clientIdsMatching } from "../clients/client-search";
import { HOLD_MINUTES, OnlineBookingPaymentService } from "./online-booking-payment.service";
import { onlinePaymentSummary } from "./online-payment-summary";
import { isForeignKeyViolation } from "../common/prisma/history-deletes";
import { snapshotAppointmentCommissions } from "../commissions/appointment-commission";
import { FeatureFlagService } from "../common/feature-flags/feature-flag.service";
import { publicBookingSmsHeld, reservePublicBookingSms } from "./public-booking-sms-cap";
import { assertPublicBookingAllowed } from "./public-booking-caps";
import { RedisService } from "../common/cache/redis.service";
import { isTestBooking } from "../onboarding/test-booking";
import {
  appointmentCancelUrl,
  heldBookingUrl,
  bookedOnline,
  liveCancelUrl,
  onlineCancelTimes,
  parseAppointmentCancelToken,
} from "./public-cancel-link";
import { type CalendarLinks, calendarFile, calendarLinks } from "./appointment-calendar";
import {
  assertTransition,
  concurrentChange,
  isStaleWrite,
  needsConsent,
} from "./appointment-status";

interface AppointmentActivity {
  action: string;
  details: any;
  userId?: string;
}

export interface CreateAppointmentDto {
  /**
   * Ignored. The tenant is decided server-side: from the professional for an
   * online booking, from the token for a staff one. Callers sent placeholders
   * ('default', '1', a hardcoded salon UUID) and the old code trusted them.
   */
  tenantId?: string;
  clientId?: string;
  clientInfo?: {
    firstName: string;
    lastName: string;
    /** Email or phone, at least one; see findOrCreateClient. */
    email?: string;
    phone?: string;
  };
  serviceId: string;
  professionalId: string;
  scheduledDate: string | Date;
  scheduledTime: string;
  notes?: string;
  source?: string;
  widgetInstanceId?: string;
}

/**
 * req.user for the team. It carries no professional id: a professional's
 * own record is the one whose userId is theirs (see ownProfessionalId).
 */
export interface AuthenticatedUser {
  id: string;
  tenantId: string;
  role: string;
}

export { UpdateAppointmentDto };

/** An appointment nobody has closed: not completed, cancelled nor a no-show. */
export const UNCLOSED_STATUSES: readonly AppointmentStatus[] = [
  AppointmentStatus.pending,
  AppointmentStatus.confirmed,
  AppointmentStatus.in_progress,
];

/** A date of the query as a Date; a 400 for one that is not ("20271-03-28", typed halfway), which was a 500. */
function realDate(value: string | Date): Date {
  const date = new Date(value);
  const year = date.getUTCFullYear();
  if (Number.isNaN(year) || year < 1 || year > 9999) throw new BadRequestException(t("appointment.error.dateTimeInvalid"));
  return date;
}

export interface AppointmentFiltersDto {
  tenantId?: string;
  professionalId?: string;
  clientId?: string;
  clientEmail?: string;
  serviceId?: string;
  status?: string;
  startDate?: Date;
  endDate?: Date;
  searchQuery?: string;
  /** "true": not paid, and neither cancelled nor a no-show (Inicio's "sin cobrar", the till's «Cobrar citas»). */
  unpaid?: string | boolean;
  /** "true": still pending, confirmed or in progress. */
  unclosed?: string | boolean;
}

/** What a status change may carry besides the status. */
/** How long an online booking may wait for the salon to confirm it: then it is cancelled. */
export const PENDING_BOOKING_MAX_HOURS = 48;

/** The reason recorded when the client cancels from her link. */
export const CLIENT_LINK_CANCEL_REASON = "Cancelada por el cliente desde el enlace del aviso";

/** What the public "Cancelar mi cita" page shows. */
export interface CancelLinkInfo {
  /** cancellable; too_late (inside minCancelHours: call the salon); cancelled; closed (past, done, no-show). */
  state: "cancellable" | "too_late" | "cancelled" | "closed" | "awaiting_payment";
  canCancel: boolean;
  status: string;
  salonName: string;
  salonPhone: string | null;
  /** Which of the salon's locations, when it has several (bookingPlace). */
  place: { name: string; address: string | null } | null;
  /** The salon's time zone (IANA): the hours are said in it. */
  timezone: string;
  serviceName: string | null;
  /** First name only. */
  professionalName: string | null;
  /** YYYY-MM-DD, the salon's day. */
  date: string;
  /** HH:mm, the salon's clock. */
  time: string;
  minCancelHours: number;
  /** The salon's booking page, once cancelled ("Reservar otra cita"). */
  bookingUrl: string | null;
  /** False: the salon takes no bookings now (read-only or blocked), so "book another" is a phone call. */
  acceptsBookings: boolean;
  /** Inside minCancelHours but just booked: until when it can be undone (ISO instant). Null otherwise. */
  graceUntil: string | null;
  /** "Cambiar de día" (client-move.ts): whether she may, and the salon days she may pick from. */
  move: { state: ClientMoveState; firstDay: string | null; lastDay: string | null };
  /** "Añadir a mi calendario", while it is confirmed and ahead. */
  calendar: CalendarLinks | null;
  /** Online payment at booking: held while she pays, paid, or none. */
  payment: {
    state: "none" | "awaiting" | "paid";
    kind: "deposit" | "full" | null;
    amountCents: number | null;
    /** ISO instant; only while awaiting. */
    holdUntil: string | null;
  };
  /**
   * How the salon writes dates and money, for the page to show them its way:
   * its country (ISO code), its language and its currency (ISO 4217).
   */
  country: string | null;
  language: string | null;
  currency: string | null;
}

export interface StatusChangeOptions {
  /** Cancellation reason. */
  reason?: string;
  /** Completion notes; they replace the appointment's when given. */
  notes?: string;
  /** Further columns written with the status, for internal callers (the copilot's no-show fee). */
  data?: Record<string, unknown>;
  /**
   * Cancelled because the professional is away or the salon is closed: the
   * freed slot is not offered to the wait list (nobody can be booked in it),
   * and the client's notice links to the booking page to book again.
   */
  blockedSlot?: boolean;
  /**
   * An online booking the salon left pending too long, cancelled by the
   * expiry job (pending-booking-expiry.scheduler.ts): the client is told the
   * salon could not confirm it, with a link to book again.
   */
  notConfirmed?: boolean;
  /**
   * Cancelled, but the money paid online stays with the salon (a late
   * cancellation it chooses to charge for). Without it, cancelling a booking
   * that was paid online gives the payment back in full.
   */
  keepOnlinePayment?: boolean;
  /**
   * A no-show whose online payment goes back to the client. The other way
   * round from a cancellation: without it the salon keeps the money.
   */
  refundOnlinePayment?: boolean;
}

/** What the refund of a cancelled booking says in Stripe and Pagos. */
const cancelledRefundReason = (reason: string | null | undefined): string =>
  reason?.trim() ? `Cita cancelada: ${reason.trim()}` : "Cita cancelada";

/** Appointments that still hold their time: the ones a time off clash can still move or cancel. */
const LIVE_APPOINTMENT_STATUSES: string[] = [
  AppointmentStatus.pending,
  AppointmentStatus.confirmed,
  AppointmentStatus.in_progress,
];

/** What the client reads when the salon cancels for time off and no reason is given. */
export const TIME_OFF_CANCEL_REASON = "No podremos atenderte en ese horario.";

export interface PendingPaymentFiltersDto {
  searchQuery?: string;
  dateFrom?: string;
  dateTo?: string;
  status?: string;
}

/**
 * The candidate slots of a salon that recorded no hours of its own:
 * 09:00–20:00. It was hardcoded to 09:00–18:00 once, which made the
 * suggestion engine return nothing past 17:30.
 */
const DEFAULT_SLOT_GRID: ShiftWindow = { startMinutes: 9 * 60, endMinutes: 20 * 60 };

/**
 * A professional's agenda as an appointment filter: their appointments and
 * the colleagues' visits where they do one of the services. A visit "corte
 * con Ana + color con Marta" has Ana as its professional; Marta only
 * appeared on its service row, so her calendar (and her pending payments)
 * left out the colour she had to do.
 */
export function staffAgendaWhere(ownProfessionalId: string) {
  return {
    OR: [
      { professionalId: ownProfessionalId },
      { services: { some: { professionalId: ownProfessionalId } } },
    ],
  };
}

/**
 * An appointment as a staff member sees it (`own` is their professional;
 * null for the owner and managers, who see it whole): a colleague's visit
 * they take part in carries its professional's name and photo only, not the
 * colleague's whole record (commission, personal email and phone...).
 */
export function asSeenBy<T extends { professionalId?: string | null; professional?: unknown }>(
  appointment: T,
  own: string | null,
): T {
  if (!own || !appointment || appointment.professionalId === own) return appointment;
  return { ...appointment, professional: colleagueProfessional(appointment.professional) };
}

/**
 * Rolls back a dry run of createByStaff once the appointment is written in
 * its transaction, carrying what would have been created.
 */
class StaffBookingDryRun extends Error {
  constructor(readonly appointment: any) {
    super("staff_booking_dry_run");
  }
}

/** Which of the client's channels a notice would go by (her preferences, the salon's plan and connections). */
export interface ClientNoticeChannels {
  email: boolean;
  sms: boolean;
  /** Only from the salon's own WhatsApp number, when it is connected. */
  whatsapp: boolean;
}

/**
 * A panel booking as it would be made now (previewStaffBooking): the same
 * checks as POST /appointments/staff, nothing written. Amounts in cents.
 */
export interface StaffBookingPreview {
  client: { id: string | null; firstName: string; lastName: string; phone: string | null; isNew: boolean };
  professional: { id: string; firstName: string; lastName: string };
  /** The visit's professionals other than the main one (a service with a colleague). */
  otherProfessionals: Array<{ id: string; firstName: string }>;
  services: string[];
  day: string;
  time: string;
  durationMinutes: number;
  /** The status it starts in (a panel booking starts pending). */
  status: string;
  /** What the client pays, tax included. */
  chargeTotalCents: number;
  currency: string;
  /** The señal recorded on the appointment, or null. */
  depositCents: number | null;
  /** The confirmation's channels; WhatsApp goes once the salon confirms a pending booking. */
  notices: ClientNoticeChannels;
}

/** What cancelling an appointment now would do (previewCancellation). Amounts in cents. */
export interface CancellationPreview {
  appointmentId: string;
  status: string;
  client: { id: string | null; firstName: string; lastName: string };
  professional: { id: string | null; firstName: string };
  services: string[];
  day: string;
  time: string;
  /** It has started or is over in the salon's clock. */
  past: boolean;
  /** Still held while the client pays online: not a booking yet. */
  awaitingOnlinePayment: boolean;
  /** Paid online and still held: given back on cancelling unless the salon keeps it. */
  onlinePaidCents: number;
  /** What cancelling gives back to the client (0 when the salon keeps it). */
  refundCents: number;
  /** Paid at the till: cancelling does not give it back. */
  otherPaidCents: number;
  notices: ClientNoticeChannels;
  /** The freed slot is offered to the wait list (ahead, and not a test booking). */
  offeredToWaitList: boolean;
}

/**
 * The salon said no to an online request it had not accepted yet: she is told
 * that, not that "her appointment" was cancelled, for she never had one.
 */
function requestDeclined(
  from: AppointmentStatus,
  appointment: Parameters<typeof bookedOnline>[0],
  by?: { role?: string } | null,
): { declined?: true } {
  const bySalon = ["owner", "admin", "staff"].includes(by?.role ?? "");
  return bySalon && from === AppointmentStatus.pending && bookedOnline(appointment) ? { declined: true } : {};
}

/** What the answer to a public booking is made from (publicBooking), and its notices. */
const PUBLIC_BOOKING_INCLUDE = {
  client: true,
  professional: true,
  service: true,
  tenant: true,
  // Where it is (multi-local): the public booking's answer names it.
  salonLocation: {
    select: { id: true, name: true, street: true, city: true, state: true, postalCode: true, phone: true },
  },
} as const;

/** The visit's rows for a notice: its name, and who does each (clientMoveState). */
const VISIT_NOTICE_ROWS = { ...VISIT_NAME_ROWS, select: { ...VISIT_NAME_ROWS.select, professionalId: true } } as const;

/** Outside the hours only for an owner or manager who confirmed it, as when booking (createByStaff). */
function mayForceHours(user: { role?: string } | null | undefined, asked: boolean | undefined): boolean {
  return asked === true && (user?.role === "owner" || user?.role === "admin");
}

@Injectable()
export class AppointmentsService {
  private readonly logger = new Logger(AppointmentsService.name);
  /** New bookings of one salon and day, one at a time in this process (inBookingTransaction). */
  private readonly bookingTurns = new KeyedTurns();

  constructor(
    private prisma: PrismaService,
    private readonly events: ProductEventsService,
    private notificationsService: NotificationsService,
    private emailService: EmailService,
    private smsService: SmsService,
    private translationsService: TranslationsService,
    private consentService: ConsentService,
    @Optional() private clientCadenceService?: ClientCadenceService,
    @Optional() private invoiceService?: InvoiceService,
    @Optional() private readonly waitListService?: WaitListService,
    @Optional() private readonly loyaltyService?: LoyaltyService,
    @Optional() private readonly whatsappTemplates?: WhatsAppTemplateService,
    // Whether the salon still has multi-location (Empresa) for the booking
    // locations (client-locations.ts). Global FeatureFlagModule.
    @Optional() private readonly featureFlags?: FeatureFlagService,
    // The owner's and admins' emails on online bookings and self-cancellations (audit 7 D12).
    @Optional() private readonly salonAlerts?: SalonBookingAlertsService,
    // Online payment when booking (señal / pago anticipado) on the salon's own Stripe account.
    @Optional() private readonly onlinePayments?: OnlineBookingPaymentService,
    // Notices on the team's phones and browsers (web push): new booking, cancellation, change of time.
    @Optional() private readonly push?: PushService,
    // Counts public bookings per address (public-booking-caps.ts). Global RedisCacheModule.
    @Optional() private readonly redis?: RedisService,
    // Who is told when a salon nears or reaches its online bookings of the day.
    @Optional() private readonly bookingCapNotices?: PublicBookingNoticesService,
  ) {}

  /**
   * The team's push notices for this appointment (push/push.service.ts):
   * the one place every path that books, cancels or moves an appointment
   * goes through (afterAppointmentCreated, afterStatusChange, update,
   * applyVisit). Not awaited: a slow push service never holds up the
   * booking, and PushService logs its own errors. `actorUserId` is whoever
   * made the change (never told); none for a client or the system.
   */
  private pushTeam(
    kind: PushEvent,
    appointment: any,
    actorUserId?: unknown,
    move: { oldDate?: Date | string | null; oldTime?: string | null } = {},
  ): void {
    if (!this.push || !appointment?.id || isTestBooking(appointment)) return;
    void this.push
      .appointmentEvent(kind, appointment.id, {
        actorUserId: typeof actorUserId === "string" ? actorUserId : null,
        ...move,
      })
      .catch(() => undefined);
  }

  /**
   * Loyalty points follow the appointment: completed and paid earns,
   * cancelled or refunded gives them back. Both calls are idempotent and
   * do nothing until their condition holds, so this runs after any status
   * or payment change. A failure never fails the appointment change; the
   * hourly loyalty sweep catches up.
   */
  private async loyaltyAfterStatus(tenantId: string, appointmentId: string) {
    if (!this.loyaltyService) return;
    try {
      const apt = await this.prisma.appointment.findFirst({
        where: { id: appointmentId, tenantId },
        select: { status: true, paymentStatus: true },
      });
      if (!apt) return;
      if (apt.status === AppointmentStatus.cancelled || apt.paymentStatus === PaymentStatus.refunded) {
        await this.loyaltyService.reverseAppointment(
          tenantId,
          appointmentId,
          apt.status === AppointmentStatus.cancelled ? "Cita cancelada" : "Devolución del pago de la cita",
        );
      } else {
        await this.loyaltyService.settleAppointment(tenantId, appointmentId);
      }
    } catch (err) {
      this.logger.warn(`loyalty for appointment ${appointmentId} failed: ${(err as Error).message}`);
    }
  }

  /**
   * The visit's commission snapshot once it is completed and paid, and
   * recomputed while it is not paid out (commissions/appointment-commission.ts).
   * Never fails the change that set it off.
   */
  private async commissionAfterChange(tenantId: string, appointmentId: string) {
    await snapshotAppointmentCommissions(this.prisma as any, tenantId, [appointmentId], this.logger);
  }

  /**
   * A WhatsApp notice from the salon's own WhatsApp Business number, with
   * the Meta-approved template for it. A confirmation, cancellation or change
   * usually reaches a client who has not written in the last 24 hours, and
   * WhatsApp refuses free text outside that window. Returns false when the
   * salon has no WhatsApp connected or the template is not approved yet, so
   * the caller falls back to the platform sender as before.
   */
  private async sendWhatsAppViaSalon(kind: AppointmentNoticeKind, appointment: any): Promise<boolean> {
    if (!this.whatsappTemplates || !appointment?.client?.phone) return false;
    try {
      const result = await this.whatsappTemplates.sendAppointmentNotice(appointment.tenantId, kind, {
        phone: appointment.client.phone,
        clientName: appointment.client.firstName,
        salonName: appointment.tenant?.name || "tu salón",
        serviceName: bookedServiceName(appointment, "tu servicio"),
        date: new Date(appointment.scheduledDate),
        time: appointment.scheduledTime,
        country: appointment.tenant?.country ?? undefined,
      });
      if (!result.sent && result.reason !== "not_connected") {
        this.logger.log(`WhatsApp ${kind} template not used for appointment ${appointment.id}: ${result.reason}`);
      }
      return result.sent;
    } catch (error) {
      this.logger.warn(`WhatsApp ${kind} template for appointment ${appointment.id} failed: ${(error as Error).message}`);
      return false;
    }
  }

  /**
   * The visit as its notices tell it: every service it has, as booked. Its
   * rows are read when the caller did not load them; without them the notice
   * still names the first service.
   */
  private async forNotice(appointment: any): Promise<any> {
    if (!appointment || isTestBooking(appointment)) return appointment;
    if (Array.isArray(appointment.services)) return withVisitName(appointment);
    const services = await Promise.resolve(
      this.prisma.appointmentService?.findMany?.({ where: { appointmentId: appointment.id }, ...(VISIT_NOTICE_ROWS as any) }),
    ).catch(() => null);
    return withVisitName(Array.isArray(services) ? { ...appointment, services } : appointment);
  }

  /**
   * Enrich appointment data with computed totalAmount (in cents) and amountDue.
   * The database totalAmount field is not set on creation, so we compute it from service price.
   */
  private enrichAppointment(raw: any, basis?: SalonTaxBasis | null): any {
    // Its services as they were booked (appointment-snapshot.ts): the panel
    // shows and adds up these, not today's catalog.
    const apt = raw?.service ? withBookedService(raw) : raw;
    if (Array.isArray(apt?.services)) {
      apt.services = apt.services.map((r: any) => (r?.service ? withBookedService(r) : r));
    }
    const servicePrice = Number(bookedService(apt)?.price || 0);
    const totalAmount = apt.totalAmount && Number(apt.totalAmount) > 0
      ? Number(apt.totalAmount)
      : Math.round(servicePrice * 100); // Convert dollars to cents
    const amountPaid = Number(apt.amountPaid || 0);
    // amountPaid is money (tax included); totalAmount is the catalogue
    // figure. For a salon whose prices are the base, what is due is the
    // money total (base + tax: appointment-charge.ts), what the till
    // charges. A visit of several services may differ by a cent from its
    // invoice here; the till prices it exactly (POST /pos/quote).
    const chargeTotal = basis ? moneyOfCatalogueCents(totalAmount, basis) : totalAmount;
    return {
      ...apt,
      // Rows saved before the fix hold {"set": [...]}: always a plain list.
      ...(apt.addons !== undefined ? { addons: normalizeAddons(apt.addons) } : {}),
      totalAmount,
      chargeTotal,
      amountDue: Math.max(0, chargeTotal - amountPaid),
    };
  }

  /** The salon's tax basis for amountDue (null when it cannot be read: catalogue = money). */
  private async chargeBasisOf(tenantId: string): Promise<SalonTaxBasis | null> {
    const tenant = await (this.prisma as any).tenant?.findUnique?.({
      where: { id: tenantId },
      select: { fiscalSettings: true },
    });
    return tenant && tenant.fiscalSettings !== undefined ? salonTaxBasis(tenant.fiscalSettings) : null;
  }

  /**
   * A booking made from outside the salon: the public site, the widget, the
   * client portal. The route is @Public(), so nothing the caller sends about
   * the tenant can be trusted, and nothing stops a direct POST from asking
   * for 03:00, for yesterday, or for a slot already taken.
   *
   * - The salon is the chosen professional's -- or, for the widget's "any
   *   professional", the widget's. A widget named alongside a professional
   *   must be that salon's (assertBookableOnline).
   * - Only a service the salon offers online (active, isOnlineBookable), and
   *   only an active professional.
   * - The start must be inside the service's booking window
   *   (minAdvanceBooking hours to maxAdvanceBooking days from now).
   * - The slot must be one getAvailableSlots offers: on the professional's
   *   shift, inside opening hours, and not overlapping another booking.
   * - Check and insert run under a per-salon, per-day advisory lock, so two
   *   concurrent requests for the same slot cannot both pass the check.
   *   Notifications are sent after the lock is released.
   */
  async createOnline(dto: OnlineBookingDto, meta: { ip?: string } = {}) {
    const professionalId = dto.professionalId || undefined;
    let tenantId: string;
    let widgetProfessionals: string[] = [];

    if (professionalId) {
      const professional = await this.prisma.professional.findFirst({
        where: { id: professionalId, isActive: true },
        select: { tenantId: true },
      });
      if (!professional) throw new NotFoundException(t("appointment.error.professionalNotFound"));
      tenantId = professional.tenantId;
    } else {
      // "Any professional": the widget says which salon (and narrows the
      // team to its list); the salon page sends its salon. Either way the
      // service must be that salon's (assertBookableOnline).
      if (dto.widgetInstanceId) {
        const widget = await this.prisma.widgetInstance.findUnique({
          where: { id: dto.widgetInstanceId },
          select: { tenantId: true, professionals: true },
        });
        if (!widget) throw new NotFoundException(t("appointment.error.widgetNotFound"));
        tenantId = widget.tenantId;
        widgetProfessionals = widget.professionals ?? [];
      } else {
        if (!dto.tenantId) throw new BadRequestException(t("appointment.error.chooseProfessional"));
        const tenant = await this.prisma.tenant.findFirst({
          where: { id: dto.tenantId, deletedAt: null },
          select: { id: true },
        });
        if (!tenant) throw new NotFoundException(t("appointment.error.salonNotFound"));
        tenantId = tenant.id;
      }
    }

    // Sent again after a lost answer: the booking it made, before the limits
    // (it already counts in them).
    const made = await this.bookingOfRequest(tenantId, dto.requestId);
    if (made) return this.replayedBooking(made);

    // Before anything is looked up for her, held or emailed.
    await assertPublicBookingAllowed(
      this.prisma,
      this.redis,
      { tenantId, ip: meta.ip, email: dto.clientInfo?.email, phone: dto.clientInfo?.phone },
      // Not awaited: she does not wait for our emails, and it never throws.
      { notice: (level, cap) => void this.bookingCapNotices?.notify(level, tenantId, cap) },
    );
    return this.bookOnline(tenantId, dto, widgetProfessionals, meta);
  }

  /**
   * The online booking itself, for a salon the caller has already
   * established: createOnline (from the professional or the widget) and the
   * virtual receptionist (the salon it answers for). Window, availability,
   * lock and insert; notifications after the lock.
   *
   * `allowedProfessionals` limits "any professional" to a widget's list.
   * `meta.ip` is the booker's, for the record of what she ticked.
   */
  async bookOnline(
    tenantId: string,
    dto: OnlineBookingDto,
    allowedProfessionals: string[] = [],
    meta: { ip?: string } = {},
  ) {
    const professionalId = dto.professionalId || undefined;
    const widgetProfessionals = allowedProfessionals;
    // A salon not set up yet (no service it takes online, or nobody to book
    // with): one clear refusal, before anything about the service named.
    await this.assertOnlineBookingReady(tenantId);
    await this.assertBookableOnline(tenantId, dto);
    const window = await this.onlineBookingWindow(tenantId, dto.serviceId);
    if (!window) throw new NotFoundException(t("appointment.error.serviceNotFound"));

    const scheduledDay = String(dto.scheduledDate).slice(0, 10);
    const fit = this.fitsOnlineWindow(scheduledDay, dto.scheduledTime, window);
    if (fit === "too-soon") {
      throw new ConflictException(t("appointment.error.tooSoonOnline"));
    }
    if (fit === "too-far") {
      throw new BadRequestException(
        t("appointment.error.tooFarOnline", { days: window.maxHours / 24 }),
      );
    }

    // Whether she has to pay to book (the salon's rules, her history, her choice).
    const plan = (await this.onlinePayments?.plan(tenantId, dto)) ?? null;

    const date = new Date(scheduledDay);
    // At one of the salon's locations: only who works there (multi-local).
    const locationId = dto.locationId || undefined;
    if (locationId && professionalId) {
      await assertProfessionalsAt(this.prisma as any, tenantId, locationId, [professionalId]);
    }
    // Whether this booking made the client. Anyone can type an email or phone
    // that is already on file, so only a client created here may be opted in
    // by what the form ticks (audit 2026-11-06).
    let clientCreatedHere = false;
    // The same attempt arrived twice at once: the other one booked it.
    let already = false;
    const appointment = await this.inBookingTransaction(
      tenantId,
      scheduledDay,
      async (tx) => {
        clientCreatedHere = false;
        const made = await this.bookingOfRequest(tenantId, dto.requestId, tx);
        already = !!made;
        if (made) return made;

        let assigned: string;
        if (professionalId) {
          if (!(await this.isSlotFree(tenantId, date, professionalId, dto.serviceId, dto.scheduledTime, tx))) {
            throw new ConflictException(t("appointment.error.slotTaken"));
          }
          assigned = professionalId;
        } else {
          assigned = await this.findFreeProfessional(
            tenantId, date, dto.serviceId, dto.scheduledTime, widgetProfessionals, locationId, tx,
          );
        }

        // In this transaction: the lock goes when it commits, so the next
        // request's check sees the booking. `online`: an existing client's
        // contact details are left as they are (findOrCreateClient).
        return this.insertAppointment({ ...dto, professionalId: assigned }, tenantId, {
          db: tx,
          online: true,
          onClientCreated: () => {
            clientCreatedHere = true;
          },
          ...(plan && {
            hold: { until: new Date(Date.now() + HOLD_MINUTES * 60_000), kind: plan.kind, cents: plan.cents },
          }),
        });
      },
    );

    if (already) return this.replayedBooking(appointment);

    // What she ticked, once the booking found or created her; before the
    // confirmation goes out, so a WhatsApp request already applies to it.
    if ((dto.refusesMarketingEmail || dto.wantsWhatsAppNotices || dto.wantsWhatsAppPromotions) && appointment.clientId) {
      await this.consentService
        ?.recordBookingChoices({
          tenantId,
          clientId: appointment.clientId,
          appointmentId: appointment.id,
          source: dto.source === "widget" ? "widget" : "booking",
          ip: meta.ip,
          typedPhone: dto.clientInfo?.phone,
          refusesMarketingEmail: dto.refusesMarketingEmail,
          // Turning something ON is for her own new file only; saying no is
          // always safe, so the refusal above applies to an existing client too.
          wantsWhatsAppNotices: clientCreatedHere ? dto.wantsWhatsAppNotices : false,
          wantsWhatsAppPromotions: clientCreatedHere ? dto.wantsWhatsAppPromotions : false,
        })
        .catch((err) => this.logger.warn(`Booking choices not recorded: ${(err as Error).message}`));
    }

    // She has to pay to book: the payment page on the salon's account, and
    // nothing is sent until it is paid (completeOnlinePayment). If the page
    // cannot be made, the held booking goes: she is told to try again.
    if (plan) {
      try {
        const checkout = await this.onlinePayments!.createCheckout(appointment as any, plan);
        await this.prisma.appointment.update({
          where: { id: appointment.id },
          data: { checkoutSessionId: checkout.sessionId, paymentHoldUntil: checkout.holdUntil },
        });
        return Object.assign(appointment, {
          confirmationEmailSent: false,
          confirmationSmsSent: false,
          payment: {
            required: true as const,
            kind: plan.kind,
            amountCents: plan.cents,
            currency: plan.currency,
            checkoutUrl: checkout.checkoutUrl,
            // Her booking's page, to finish paying or let it go if she leaves Stripe with "back".
            manageUrl: heldBookingUrl(appointment.id, await this.slugOf(tenantId)),
            holdUntil: checkout.holdUntil.toISOString(),
          },
        });
      } catch (err) {
        await deleteAppointmentRow(this.prisma, appointment.id).catch((e) =>
          this.logger.error(`Held booking ${appointment.id} not released: ${(e as Error).message}`),
        );
        throw err;
      }
    }

    // From outside the salon: its SMS count against the daily caps
    // (public-booking-sms-cap.ts).
    const notified = await this.afterAppointmentCreated(appointment, dto.source, { publicBooking: true });
    // The salon's owner and admins hear of it (their preference permitting).
    void this.salonAlerts?.notify("booked", appointment.id);
    // Not columns: tell the chat receptionist whether it may say the
    // confirmation email or SMS was sent.
    return Object.assign(appointment, {
      confirmationEmailSent: notified?.emailSent === true,
      confirmationSmsSent: notified?.smsSent === true,
      // The confirmation screen offers it, as the email does, instead of
      // sending her to the phone for something she can do herself.
      cancelUrl: liveCancelUrl(appointment) ?? null,
      // Booked so near that only the first minutes allow it: until when.
      cancelUntil: onlineCancelTimes(appointment).graceUntil?.toISOString() ?? null,
      canMove: clientMoveState(appointment as any) === "open",
      calendar: await this.calendarFor(appointment),
    });
  }

  /**
   * The appointment this attempt (OnlineBookingDto.requestId) already made,
   * unless it was cancelled since. Undefined without an id.
   */
  private async bookingOfRequest(tenantId: string, requestId: string | undefined, db: any = this.prisma) {
    if (!requestId) return undefined;
    const found = await db.appointment.findUnique({
      where: { tenantId_bookingRequestId: { tenantId, bookingRequestId: requestId } },
      include: PUBLIC_BOOKING_INCLUDE,
    });
    if (!found) return undefined;
    // She cancelled it and is still on the same page: that attempt is over.
    if (found.status === AppointmentStatus.cancelled) {
      await db.appointment.update({ where: { id: found.id }, data: { bookingRequestId: null } });
      return undefined;
    }
    return found;
  }

  /** The answer of a booking already made, for the attempt that never got it. Nothing is sent again. */
  private async replayedBooking(appointment: any) {
    const times = {
      replayed: true as const,
      confirmationEmailSent: false,
      confirmationSmsSent: false,
      cancelUrl: liveCancelUrl(appointment) ?? null,
      cancelUntil: onlineCancelTimes(appointment).graceUntil?.toISOString() ?? null,
      canMove: clientMoveState(appointment) === "open",
    };
    if (appointment.paymentHoldUntil && !appointment.depositPaid) {
      const checkoutUrl = (await this.onlinePayments?.reopenCheckoutUrl(appointment)) ?? null;
      // The first request is still making the payment page, or it expired.
      if (!checkoutUrl) throw new ConflictException(t("appointment.error.paymentPageNotReady"));
      return Object.assign(appointment, {
        ...times,
        payment: {
          required: true as const,
          kind: appointment.onlinePaymentKind,
          amountCents:
            appointment.onlinePaymentKind === "deposit" ? Number(appointment.depositAmount) : Number(appointment.totalAmount),
          currency: appointment.currency,
          checkoutUrl,
          manageUrl: heldBookingUrl(appointment.id, await this.slugOf(appointment.tenantId)),
          holdUntil: new Date(appointment.paymentHoldUntil).toISOString(),
        },
      });
    }
    return Object.assign(appointment, { ...times, calendar: await this.calendarFor(appointment) });
  }

  /**
   * What an online booking may not name, whoever makes it (the site, the
   * widget, the virtual receptionist): a service the salon does not offer
   * online -- inactive, or marked not bookable online -- an inactive
   * professional, or another salon's widget. The panel's bookings
   * (createByStaff) do not come through here: the team may book any of
   * the salon's services by hand.
   */
  /**
   * Refuses (403 SALON_NOT_READY, "Este salón está preparando sus reservas
   * online. Vuelve pronto.") while the salon is not set up to take bookings
   * online: no active service it takes online, or no active professional
   * (public-site/booking-availability.ts). For online bookings and the
   * public availability of the page and the widget; the team's own bookings
   * do not come through here.
   */
  async assertOnlineBookingReady(tenantId: string): Promise<void> {
    await assertSalonBookingReady(this.prisma, tenantId);
  }

  private async assertBookableOnline(tenantId: string, dto: OnlineBookingDto): Promise<void> {
    const professionalId = dto.professionalId || undefined;
    const [service, professional, widget] = await Promise.all([
      this.prisma.service.findFirst({
        where: { id: dto.serviceId, tenantId },
        select: { isActive: true, isOnlineBookable: true },
      }),
      professionalId
        ? this.prisma.professional.findFirst({
            where: { id: professionalId, tenantId },
            select: { isActive: true },
          })
        : Promise.resolve(undefined),
      dto.widgetInstanceId
        ? this.prisma.widgetInstance.findFirst({
            where: { id: dto.widgetInstanceId, tenantId },
            select: { id: true },
          })
        : Promise.resolve(undefined),
    ]);
    if (!service || !service.isActive) throw new NotFoundException(t("appointment.error.serviceNotFound"));
    if (!service.isOnlineBookable) {
      throw new ForbiddenException({
        code: "SERVICE_NOT_BOOKABLE_ONLINE",
        message: t("appointment.error.notBookableOnline"),
      });
    }
    if (professional !== undefined && !professional?.isActive) {
      throw new NotFoundException(t("appointment.error.professionalNotFound"));
    }
    // Attribution only, but never to another salon's widget.
    if (widget === null) throw new NotFoundException(t("appointment.error.widgetNotFound"));
    // The booking page only offers the professionals who perform the
    // service; a direct POST could name anyone.
    if (professionalId && !(await this.offersService(tenantId, professionalId, dto.serviceId))) {
      throw new BadRequestException(t("appointment.error.professionalNotOffering"));
    }
  }

  /**
   * Whether a professional performs a service, by the rule the public
   * booking page (salon-booking-page.tsx) and findFreeProfessional use: the
   * active professionals linked to the service (ProfessionalService) -- or,
   * when none is linked, as in salons that never filled that in, every
   * active professional.
   */
  async offersService(
    tenantId: string,
    professionalId: string,
    serviceId: string,
    db: any = this.prisma,
  ): Promise<boolean> {
    const active: Array<{ id: string; services?: Array<{ serviceId: string }> }> =
      await db.professional.findMany({
        where: { tenantId, isActive: true },
        select: { id: true, services: { select: { serviceId: true } } },
      });
    const offering = active.filter((p) => (p.services ?? []).some((s) => s.serviceId === serviceId));
    return offering.length === 0 || offering.some((p) => p.id === professionalId);
  }

  /**
   * When a client may book a service online: from minAdvanceBooking hours to
   * maxAdvanceBooking days from now, in the salon's timezone. Without a
   * service, only "not in the past". Null when the service is not an active
   * service of this salon.
   */
  async onlineBookingWindow(
    tenantId: string,
    serviceId?: string,
  ): Promise<{ timeZone: string; minHours: number; maxHours: number } | null> {
    const [tenant, service] = await Promise.all([
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { timezone: true } }),
      serviceId
        ? this.prisma.service.findFirst({
            where: { id: serviceId, tenantId, isActive: true },
            select: { minAdvanceBooking: true, maxAdvanceBooking: true },
          })
        : Promise.resolve(undefined),
    ]);
    if (service === null) return null;
    return {
      timeZone: tenant?.timezone || "Europe/Madrid",
      minHours: service?.minAdvanceBooking ?? 0,
      maxHours: service ? (service.maxAdvanceBooking ?? 30) * 24 : Infinity,
    };
  }

  /**
   * The last salon-calendar day a client may book a service online (GET
   * /appointments/booking-window): the booking page and the widget stop the
   * date picker there and, for a later day, say "solo se puede reservar hasta
   * el …" instead of "no quedan horas libres". Only a service offered online.
   */
  async publicBookingWindow(
    tenantId: string,
    serviceId: string,
    now: number = Date.now(),
  ): Promise<{ maxAdvanceDays: number; lastDay: string }> {
    const service = await this.prisma.service.findFirst({
      where: { id: serviceId, tenantId, isActive: true, isOnlineBookable: true },
      select: { id: true },
    });
    const window = service ? await this.onlineBookingWindow(tenantId, serviceId) : null;
    if (!window) throw new NotFoundException(t("appointment.error.serviceNotFound"));
    return { maxAdvanceDays: window.maxHours / 24, lastDay: this.lastBookableDay(window, now) };
  }

  /** The salon-calendar day `maxHours` from now ("YYYY-MM-DD"). */
  private lastBookableDay(window: { timeZone: string; maxHours: number }, now: number): string {
    return new Intl.DateTimeFormat("en-CA", { timeZone: window.timeZone }).format(
      new Date(now + window.maxHours * 3_600_000),
    );
  }

  /**
   * The most is counted in whole days of the salon's calendar: the last day
   * the page announces can be booked at any of its hours. Counted to the
   * minute (30 days from now, at this time), that day only had the hours
   * before the present one, and in the morning none.
   */
  fitsOnlineWindow(
    day: string,
    time: string,
    window: { timeZone: string; minHours: number; maxHours: number },
    now: number = Date.now(),
  ): "ok" | "too-soon" | "too-far" {
    const hoursAhead = (salonInstant(day, time, window.timeZone).getTime() - now) / 3_600_000;
    if (hoursAhead < window.minHours) return "too-soon";
    if (Number.isFinite(window.maxHours) && day > this.lastBookableDay(window, now)) return "too-far";
    return "ok";
  }

  /**
   * The per-salon, per-day booking lock (`booking:<tenant>:<YYYY-MM-DD>`)
   * that online and panel bookings take before their check and insert, for
   * each day given, in order so two callers never wait on each other. Moves
   * from the panel take it too (update, applyVisit). Inside `tx`; released
   * when it commits.
   */
  private async lockBookingDays(tx: any, tenantId: string, days: string[]): Promise<void> {
    for (const day of [...new Set(days.map((d) => d.slice(0, 10)))].sort()) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`booking:${tenantId}:${day}`}))`;
    }
  }

  /**
   * A new booking's check and insert, one at a time per salon and day.
   *
   * The day's lock lives in the database (it holds across processes), but a
   * request waiting for it there keeps a connection busy. `bookingTurns`
   * makes this process's own requests wait in memory first, so a rush of
   * bookings at one salon takes one connection of the pool and the other
   * salons go on.
   *
   * `work` must do ALL its reads and writes through `tx`. Asking for a
   * second connection while holding this one froze the whole API as soon as
   * there were as many bookings at once as connections in the pool: each
   * waited for one that only the others could give back.
   */
  private inBookingTransaction<T>(tenantId: string, day: string, work: (tx: any) => Promise<T>): Promise<T> {
    return this.bookingTurns.run(`${tenantId}:${day.slice(0, 10)}`, () =>
      this.prisma.$transaction(
        async (tx: any) => {
          await this.lockBookingDays(tx, tenantId, [day]);
          return work(tx);
        },
        { timeout: 15_000, maxWait: 10_000 },
      ),
    );
  }

  private async isSlotFree(
    tenantId: string,
    date: Date,
    professionalId: string,
    serviceId: string,
    time: string,
    db?: any,
    moving?: { appointmentId: string; durationMinutes: number },
  ): Promise<boolean> {
    const slots = await this.getAvailableSlots(tenantId, date, professionalId, serviceId, undefined, undefined, {
      db,
      ...(moving && { moving }),
    });
    return !!slots.find((s: { time: string; isAvailable: boolean }) => s.time === time)?.isAvailable;
  }

  /**
   * The first professional, by name, who offers the service and is free for
   * the slot. Limited to the widget's professionals when it lists any. When
   * no professional is linked to the service at all -- salons that never
   * filled that in -- every active professional is a candidate.
   */
  async findFreeProfessional(
    tenantId: string,
    date: Date,
    serviceId: string,
    time: string,
    allowed: string[],
    /** Only those who work at this location (multi-local). */
    locationId?: string,
    /** The booking's transaction, when it holds the day's lock (inBookingTransaction). */
    db: any = this.prisma,
    /** An appointment being moved (getAvailableSlots). */
    moving?: { appointmentId: string; durationMinutes: number },
  ): Promise<string> {
    const here = locationId ? await professionalsAt(db, tenantId, locationId) : null;
    const active: Array<{ id: string; services: Array<{ serviceId: string }> }> = await db.professional.findMany({
      where: { tenantId, isActive: true },
      select: { id: true, services: { select: { serviceId: true } } },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    });
    const offering = active.filter((p) => p.services.some((s) => s.serviceId === serviceId));
    // Who offers the service is decided salon-wide (nobody linked to it means
    // everyone), as for a named professional (offersService) and as
    // getAvailableSlots offers it; the widget's list and the location then
    // narrow that down. Deciding it within the widget's list gave the
    // service to a widget professional who does not do it.
    const candidates = (offering.length > 0 ? offering : active).filter(
      (p) => (allowed.length === 0 || allowed.includes(p.id)) && (!here || here.has(p.id)),
    );
    for (const candidate of candidates) {
      if (await this.isSlotFree(tenantId, date, candidate.id, serviceId, time, db, moving)) return candidate.id;
    }
    throw new ConflictException(t("appointment.error.slotTaken"));
  }

  /**
   * Create an appointment in `tenantId`, which the caller has already
   * established -- never taken from the DTO.
   */
  async create(createAppointmentDto: CreateAppointmentDto, tenantId: string) {
    const appointment = await this.insertAppointment(createAppointmentDto, tenantId);
    await this.afterAppointmentCreated(appointment, createAppointmentDto.source);
    return appointment;
  }

  /**
   * The salon's client with this email or, failing that, this phone; else a
   * new one. Always in THIS salon: searching every salon matched a client of
   * salon A booking on salon B's site to their salon-A record.
   *
   * Online bookings require a phone and make the email optional, so a
   * returning client may come with either. A detail the record lacks is
   * filled in on a booking by the team (`fillMissing`); one it has is never
   * overwritten by what a booking form says.
   *
   * A public booking (the site, the widget, the receptionist) changes
   * nothing on an existing client: whoever books is only known by the one
   * detail that matched. Filling in the other one from the form would send
   * that client's notices to whoever typed it. The booking is still made
   * for the matched client; a different name typed stays on the
   * appointment (bookedForName), a different contact detail is not kept.
   */
  private async findOrCreateClient(
    tenantId: string,
    info: { firstName: string; lastName: string; email?: string; phone?: string },
    db: any = this.prisma,
    { fillMissing, onCreated }: { fillMissing: boolean; onCreated?: () => void } = { fillMissing: true },
  ): Promise<string> {
    // Emails are stored in lower case and matched whatever their case (see
    // clients/client-contact.ts): "Ana@Mail.com" is the client "ana@mail.com".
    const email = normalizeClientEmail(info.email) ?? undefined;
    const phone = info.phone?.trim() || undefined;
    if (!email && !phone) {
      // An undefined filter is dropped by Prisma: a lookup without either
      // would match the salon's first client.
      throw new BadRequestException("Client email or phone is required");
    }

    let existing = email
      ? await db.client.findFirst({
          where: { email: clientEmailFilter(email), tenantId },
          orderBy: { createdAt: "asc" },
        })
      : null;
    if (!existing && phone) {
      // Stored numbers are in whatever format they were typed ("600 111
      // 222", "+34600111222"): compared on their last nine digits.
      const id = await findClientIdByPhone(db, tenantId, phone);
      existing = id ? await db.client.findFirst({ where: { id, tenantId } }) : null;
    }

    if (existing) {
      if (!fillMissing) return existing.id;
      const fill: Record<string, string> = {};
      if (email && !existing.email) fill.email = email;
      if (phone && !existing.phone) fill.phone = await this.salonPhone(tenantId, phone, db);
      if (Object.keys(fill).length > 0) {
        await db.client.update({ where: { id: existing.id, tenantId }, data: fill });
      }
      return existing.id;
    }

    const created = await db.client.create({
      data: {
        tenantId,
        firstName: info.firstName,
        lastName: info.lastName,
        email: email ?? null,
        phone: phone ? await this.salonPhone(tenantId, phone, db) : null,
        status: "active",
      },
    });
    onCreated?.();
    return created.id;
  }

  /** A client's phone in international form, using the salon's country. */
  private async salonPhone(tenantId: string, phone: string, db: any = this.prisma): Promise<string> {
    return normalizeClientPhone(phone, await salonCountry(db, tenantId)) ?? phone;
  }

  /**
   * Validate and insert. No side effects beyond creating the client.
   *
   * `visit`: a panel booking passes its transaction (`db`), so the client,
   * the appointment and its service rows are written together or not at
   * all; the visit's length when it has several services; and those rows,
   * already timed. `online`: a public booking, which leaves an existing
   * client's contact details as they are (findOrCreateClient).
   */
  private async insertAppointment(
    createAppointmentDto: CreateAppointmentDto & { commissionRate?: number },
    tenantId: string,
    visit: {
      db?: any;
      duration?: number;
      services?: Array<{
        serviceId: string;
        professionalId: string;
        isParallel: boolean;
        scheduledStart: Date;
        scheduledEnd: Date;
      }>;
      online?: boolean;
      /** Called when the booking created the client (rather than finding hers). */
      onClientCreated?: () => void;
      /** A deposit the salon asked for (owner/admin only), in cents. */
      deposit?: { amountCents: number };
      /**
       * The booking is held while the client pays online: pending, with the
       * status it takes once paid. Nothing is sent to anyone until it is.
       */
      hold?: { until: Date; kind: "deposit" | "full"; cents: number };
    } = {},
  ) {
    const db = visit.db ?? this.prisma;
    if (!createAppointmentDto.professionalId) {
      throw new BadRequestException("Professional ID is required");
    }

    // A salon without an active plan (trial ended, cancelled, suspended) is
    // read-only: no new appointments from its page, its widget or the
    // receptionist either. ReadOnlyTenantGuard covers the team's own routes.
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { subscriptionStatus: true, autoConfirmOnlineBookings: true, blockedAt: true },
    });
    // Blocked from the console (audit 8 D4): no bookings either.
    if (!takesBookings(tenant)) {
      throw new ForbiddenException({
        code: "SALON_NOT_ACCEPTING_BOOKINGS",
        message: t("appointment.error.salonNotAccepting"),
      });
    }

    // Professional and service first: a booking that fails on them must not
    // leave a new client record behind.
    const professional = await db.professional.findFirst({
      where: { id: createAppointmentDto.professionalId, tenantId: tenantId },
    });
    if (!professional) {
      throw new NotFoundException(t("appointment.error.professionalNotFound"));
    }

    const service = await db.service.findFirst({
      where: { id: createAppointmentDto.serviceId, tenantId: tenantId },
    });
    if (!service) {
      throw new NotFoundException(t("appointment.error.serviceNotFound"));
    }

    let clientId = createAppointmentDto.clientId;

    // Find or create client if clientInfo provided
    if (!clientId && createAppointmentDto.clientInfo) {
      clientId = await this.findOrCreateClient(tenantId, createAppointmentDto.clientInfo, db, {
        fillMissing: !visit.online,
        onCreated: visit.onClientCreated,
      });
    }

    if (!clientId) {
      throw new BadRequestException("Client ID is required");
    }

    // The client must belong to the same salon as the appointment.
    const client = await db.client.findFirst({
      where: { id: clientId, tenantId },
    });
    if (!client) {
      throw new NotFoundException(t("appointment.error.clientNotFound"));
    }
    // A client the salon blocked cannot book from its page, its widget or
    // the receptionist; the team can still book her from the panel. The
    // message does not say why: the reason is the salon's.
    if (visit.online && client.status === "blocked") {
      throw new ForbiddenException({
        code: "ONLINE_BOOKING_NOT_AVAILABLE",
        message: t("appointment.error.onlineNotAvailable"),
      });
    }

    // A visit of several services lasts from its first to its last service.
    const duration = visit.duration ?? service.duration;
    const endTime = this.calculateEndTime(createAppointmentDto.scheduledTime, duration);

    const tenantRow = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { timezone: true },
    });
    // Which of the salon's locations: the one booked at, when the booking
    // names one (every professional of the visit must work there), else the
    // professional's own. The consolidated report reads it.
    const bookedAt = (createAppointmentDto as { locationId?: string }).locationId || undefined;
    if (bookedAt) {
      await assertProfessionalsAt(db, tenantId, bookedAt, [
        professional.id,
        ...(visit.services ?? []).map((r) => r.professionalId),
      ]);
    }
    const locationId = bookedAt ?? (await appointmentLocationId(db, tenantId, professional.id));

    // Convert scheduledDate to Date if it's a string
    const scheduledDate =
      typeof createAppointmentDto.scheduledDate === "string"
        ? new Date(createAppointmentDto.scheduledDate)
        : createAppointmentDto.scheduledDate;

    // A visit of several services costs all of them (visit-totals.ts); it
    // was charged its first service only.
    let priceCents = Math.round(Number(service.price) * 100);
    // Each service of the visit as it is now: the rows keep it (snapshot).
    let priced: Array<{ id: string; name: string; duration: number; price: unknown }> = [];
    if (visit.services?.length) {
      priced = await db.service.findMany({
        where: { tenantId, id: { in: [...new Set(visit.services.map((r) => r.serviceId))] } },
        select: { id: true, name: true, duration: true, price: true },
      });
      priceCents = visitTotals({
        start: visit.services[0].scheduledStart,
        professionalId: professional.id,
        mainService: service,
        rows: visit.services.map((r, i) => ({
          id: String(i),
          serviceId: r.serviceId,
          professionalId: r.professionalId,
          scheduledStart: r.scheduledStart,
          scheduledEnd: r.scheduledEnd,
          isParallel: r.isParallel,
          service: priced.find((p) => p.id === r.serviceId) ?? null,
        })),
      }).totalCents;
    }

    // Create appointment
    const dto = createAppointmentDto as any;
    // A salon that confirms online bookings automatically (its general
    // settings) gets them confirmed, unless the service still needs consent
    // forms the client hasn't signed: confirming is where that is checked
    // (needsConsent), so such a visit starts pending like any other. Nor a
    // service the salon marked "requires approval": the team confirms those.
    const autoConfirm =
      visit.online &&
      !!tenant?.autoConfirmOnlineBookings &&
      !service.requiresApproval &&
      (await this.consentAllowsConfirming(tenantId, clientId, dto.serviceId, db));
    // A mother books for each of her children with her own phone and email:
    // both go to her file. The name typed for this one stays on the
    // appointment: the agenda, the till and the notices show it.
    const forName =
      visit.online && !createAppointmentDto.clientId ? bookedForName(dto.clientInfo, client.firstName) : null;
    const appointment = await db.appointment.create({
      data: {
        tenantId: tenantId,
        clientId: clientId,
        serviceId: dto.serviceId,
        professionalId: dto.professionalId,
        scheduledDate: scheduledDate,
        scheduledTime: dto.scheduledTime,
        // The real instant. The reminder jobs select on it, and it was never
        // written: no appointment ever got a 24-hour or 1-hour reminder.
        startTime: salonInstant(
          scheduledDate,
          dto.scheduledTime,
          tenantRow?.timezone || "Europe/Madrid",
        ),
        duration,
        endTime: endTime,
        status: visit.hold
          ? AppointmentStatus.pending
          : autoConfirm
            ? AppointmentStatus.confirmed
            : AppointmentStatus.pending,
        ...(visit.hold && {
          statusAfterPayment: autoConfirm ? AppointmentStatus.confirmed : AppointmentStatus.pending,
          paymentHoldUntil: visit.hold.until,
          onlinePaymentKind: visit.hold.kind,
          ...(visit.hold.kind === "deposit" && { depositRequired: true, depositAmount: visit.hold.cents }),
        }),
        price: priceCents / 100,
        totalAmount: priceCents, // Store in cents
        currency: service.currency,
        // The service as booked: a later edit of it in the catalog does not
        // reach this appointment (appointment-snapshot.ts).
        ...snapshotOf(service),
        paymentStatus: PaymentStatus.pending,
        notes: dto.notes || null,
        ...(forName && { bookedForName: forName }),
        ...(visit.online && dto.requestId && { bookingRequestId: dto.requestId }),
        source: (dto.source as AppointmentSource) || AppointmentSource.online,
        widgetInstanceId: dto.widgetInstanceId || null,
        locationId,
        // Commission rate can be set by admin/owner
        ...(dto.commissionRate !== undefined && {
          commissionRate: dto.commissionRate,
        }),
        // Never from the booking itself: an online booking sends the same
        // fields, and the deposit is the salon's term.
        ...(visit.deposit && {
          depositRequired: true,
          depositAmount: visit.deposit.amountCents,
        }),
      },
      include: PUBLIC_BOOKING_INCLUDE,
    });

    // In the order given: which service comes first is the visit's flow.
    if (visit.services?.length) {
      await db.appointmentService.createMany({
        data: visit.services.map((row, order) => ({
          appointmentId: appointment.id,
          serviceId: row.serviceId,
          professionalId: row.professionalId,
          isParallel: row.isParallel,
          order,
          scheduledStart: row.scheduledStart,
          scheduledEnd: row.scheduledEnd,
          ...(priced.find((p) => p.id === row.serviceId)
            ? snapshotOf(priced.find((p) => p.id === row.serviceId)!)
            : {}),
        })),
      });
    }
    return appointment;
  }

  /**
   * Stripe's notices about online bookings (Checkout paid / expired), from the
   * connected-accounts webhook. A paid one makes the held booking real and
   * sends what a booking sends; an expired one frees the slot.
   */
  async handleOnlinePaymentEvent(event: Stripe.Event): Promise<void> {
    if (!this.onlinePayments) return;
    const session = event.data.object as Stripe.Checkout.Session;
    if (event.type === "checkout.session.expired") {
      await this.onlinePayments.expire(session);
      return;
    }
    const out = await this.onlinePayments.complete(session, event.account);
    if (out.result === "paid") await this.finishPaidBooking(out.appointmentId, out.tenantId);
  }

  /** What a booking sends when it is created, for one that waited for its payment. */
  async finishPaidBooking(appointmentId: string, tenantId: string): Promise<void> {
    const appointment = await this.prisma.appointment.findFirst({
      where: { id: appointmentId, tenantId },
      include: { client: true, professional: true, service: true, tenant: true },
    });
    if (!appointment) return;
    await this.afterAppointmentCreated(appointment, appointment.source ?? undefined, { publicBooking: true }).catch((err) =>
      this.logger.error(`Notices of paid booking ${appointmentId} failed: ${(err as Error).message}`),
    );
    void this.salonAlerts?.notify("booked", appointment.id);
  }

  /** Notifications, rebooking cleanup and telemetry for a new appointment. */
  private async afterAppointmentCreated(
    appointment: any,
    source?: string,
    opts: { publicBooking?: boolean; actorUserId?: string } = {},
  ): Promise<{ emailSent: boolean; smsSent: boolean }> {
    const { actorUserId, ...notify } = opts;
    // Send notifications for appointment creation
    const notified = await this.sendAppointmentCreatedNotifications(appointment, notify);
    // The team's phones (whoever booked it from the panel is not told).
    this.pushTeam("booked", appointment, actorUserId);

    // P1.4 — Cancel any pending rebooking reminders for this client/service
    // now that they have a fresh booking.
    if (
      this.clientCadenceService &&
      ["confirmed", "pending"].includes(appointment.status)
    ) {
      this.clientCadenceService
        .cancelPending(
          appointment.clientId,
          appointment.serviceId,
          appointment.id,
        )
        .catch((err) => {
          this.logger.warn(
            `cancelPending failed for client ${appointment.clientId}: ${(err as Error).message}`,
          );
        });
    }

    // She booked the service she was waiting for: her wait-list entry for
    // it closes ("Ha reservado") and she is not offered slots any more.
    if (this.waitListService && appointment.clientId && appointment.serviceId) {
      this.waitListService
        .onAppointmentBooked({
          tenantId: appointment.tenantId,
          clientId: appointment.clientId,
          serviceId: appointment.serviceId,
          professionalId: appointment.professionalId ?? null,
          locationId: appointment.locationId ?? null,
        })
        .catch((err) => {
          this.logger.warn(
            `wait-list close failed for appointment ${appointment.id}: ${(err as Error).message}`,
          );
        });
    }

    // Third funnel milestone, and the one that matters: the salon has a
    // real booking in the system. Time from tenant_signed_up to this is
    // the activation metric. Any source, panel or online; never a test
    // booking (D27), and imported appointments never come through here
    // (the importer writes them directly). The console's funnel reads the
    // appointments themselves (saas/activation-funnel.ts explains each
    // "first booking" signal).
    if (!isTestBooking(appointment)) {
      await this.events.recordOnce(
        PRODUCT_EVENTS.FIRST_BOOKING_RECEIVED,
        appointment.tenantId,
        { source: source ?? 'dashboard' },
      );
    }
    return notified;
  }

  /**
   * An appointment booked from the panel by the salon's team.
   *
   * - The salon is the caller's, from the token.
   * - A professional (role staff) books on their own agenda: their
   *   professional is the one whose userId is theirs (the token carries no
   *   professional id, and comparing with one that was never set refused
   *   every booking). A colleague's agenda only when the salon allows
   *   cross-booking (Configuración → Asignación profesional).
   * - Owners and managers book for any professional of the salon, and may
   *   set the commission.
   * - A visit of several services is one request: the appointment and its
   *   service rows are written in one transaction, so a failure leaves
   *   nothing behind and a retry cannot book it twice.
   * - Under the same per-salon, per-day advisory lock as online bookings,
   *   every service must fit its professional's agenda (assertCanBook): an
   *   overlap is always refused; the past and the hours only an owner or
   *   manager may override, after confirming (allowOutsideHours).
   */
  async createByStaff(dto: StaffBookingDto, user: AuthenticatedUser, opts: { dryRun?: boolean } = {}) {
    const tenantId = user.tenantId;
    const manager = user.role === "owner" || user.role === "admin";
    let professionalId = dto.professionalId || undefined;
    const requested = (dto.services ?? []).map((s) => ({
      serviceId: s.serviceId,
      professionalId: s.professionalId || undefined,
      isParallel: !!s.isParallel,
    }));

    if (user.role === "staff") {
      const own = await this.ownProfessionalId(user);
      if (!own) {
        throw new ForbiddenException(t("appointment.error.userNotLinked"));
      }
      professionalId = professionalId ?? own;
      const forColleague = [professionalId, ...requested.map((r) => r.professionalId)].some(
        (id) => id !== undefined && id !== own,
      );
      if (forColleague) {
        const tenant = await this.prisma.tenant.findUnique({
          where: { id: tenantId },
          select: { allowProfessionalCrossBooking: true },
        });
        if (!tenant?.allowProfessionalCrossBooking) {
          throw new ForbiddenException(t("appointment.error.staffOnlyOwn"));
        }
      }
    }
    if (!professionalId) throw new BadRequestException(t("appointment.error.chooseProfessional"));
    const rows = requested.map((r) => ({ ...r, professionalId: r.professionalId ?? professionalId! }));

    // Every id the visit points at is this salon's; durations for the timing.
    await this.assertSalonRecords(tenantId, {
      serviceIds: [dto.serviceId, ...rows.map((r) => r.serviceId)],
      professionalIds: [professionalId, ...rows.map((r) => r.professionalId)],
      clientIds: [dto.clientId],
    });
    const serviceIds = [...new Set([dto.serviceId, ...rows.map((r) => r.serviceId)])];
    const [tenantRow, catalog] = await Promise.all([
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { timezone: true } }),
      this.prisma.service.findMany({
        where: { tenantId, id: { in: serviceIds } },
        select: { id: true, duration: true, isActive: true, name: true, bufferTime: true },
      }),
    ]);
    // A deactivated service is off the menu: the pickers no longer offer it,
    // and a stale form or a direct call must not book it either. Its past
    // appointments keep it.
    const inactive = catalog.find((s: { isActive?: boolean }) => s.isActive === false);
    if (inactive) {
      throw new BadRequestException(
        t("appointment.error.serviceInactive", { service: String(inactive.name) }),
      );
    }
    const timeZone = tenantRow?.timezone || "Europe/Madrid";
    const minutes = (serviceId: string) => catalog.find((s) => s.id === serviceId)?.duration ?? 0;

    const day = String(dto.scheduledDate).slice(0, 10);
    const start = salonInstant(day, dto.scheduledTime, timeZone);
    // Where each service falls, as the calendar draws a visit: serial ones
    // one after another from the start, parallel ones with the start.
    const visit: VisitService[] = rows.length
      ? currentVisitSchedule({
          appointmentStart: start,
          appointmentProfessionalId: professionalId,
          services: rows.map((r, i) => ({
            id: String(i),
            professionalId: r.professionalId,
            scheduledStart: null,
            scheduledEnd: null,
            isParallel: r.isParallel,
            durationMinutes: minutes(r.serviceId),
          })),
        })
      : [{
          id: "0",
          professionalId,
          start,
          end: new Date(start.getTime() + minutes(dto.serviceId) * 60_000),
          isParallel: false,
        }];
    const span = visitSpan(visit);
    // The cleanup after the visit, on the service it ends with (visit-totals.ts).
    const inCatalog = (id: string) => catalog.find((s) => s.id === id) ?? null;
    const cleanup = rows.length
      ? plannedCleanup(visit, rows.map((r) => ({ service: inCatalog(r.serviceId) })))
      : { index: 0, minutes: cleanupMinutesOf(inCatalog(dto.serviceId)) };

    const { services: _rows, allowOutsideHours, commissionRate, depositRequired, depositAmount, ...booking } =
      dto;
    const appointment = await this.inBookingTransaction(
      tenantId,
      day,
      async (tx: any) => {
        for (const [i, s] of visit.entries()) {
          const at = salonDayAndTime(s.start, timeZone);
          await assertCanBook(
            tx,
            {
              tenantId,
              professionalId: s.professionalId,
              locationId: (booking as { locationId?: string | null }).locationId || null,
              day: at.day,
              time: at.time,
              durationMinutes: Math.round((s.end.getTime() - s.start.getTime()) / 60_000),
              cleanupMinutes: i === cleanup.index ? cleanup.minutes : 0,
            },
            // A professional's bookings stay inside the hours.
            { allowOutsideHours: manager && allowOutsideHours === true },
          );
        }
        return this.insertAppointment(
          {
            ...booking,
            professionalId: professionalId!,
            source: AppointmentSource.staff,
            // The commission is the salon's term: a professional booking with
            // `commissionRate: 100` set their own pay. Unset, the
            // professional's or the service's default applies.
            commissionRate: manager ? commissionRate : undefined,
          },
          tenantId,
          {
            db: tx,
            duration: rows.length
              ? Math.round((span.end.getTime() - span.start.getTime()) / 60_000)
              : undefined,
            services: rows.length
              ? rows.map((r, i) => ({
                  ...r,
                  scheduledStart: visit[i].start,
                  scheduledEnd: visit[i].end,
                }))
              : undefined,
            // The panel's deposit (cents) was accepted and never written.
            deposit:
              manager && depositRequired
                ? { amountCents: Math.max(0, Math.round(Number(depositAmount ?? 0))) }
                : undefined,
          },
          // A dry run (previewStaffBooking) stops here: the transaction rolls
          // back, nothing is kept and nobody is told.
        ).then((created: any) => (opts.dryRun ? Promise.reject(new StaffBookingDryRun(created)) : created));
      },
    );

    // Who booked it, in the appointment's history (cancellations and edits
    // are recorded there already): a booking made by a professional for a
    // client is on record.
    await this.logAppointmentActivity(appointment.id, "appointment_created", user, {
      source: AppointmentSource.staff,
      professionalId,
      clientId: dto.clientId,
    });

    // After the commit: notifications never run for a booking that rolled back.
    await this.afterAppointmentCreated(appointment, undefined, { actorUserId: user.id });
    return appointment;
  }

  /** The caller's own professional record, or null when the account has none. */
  private async ownProfessionalId(user: { id: string; tenantId: string }): Promise<string | null> {
    const own = await this.prisma.professional.findFirst({
      where: { userId: user.id, tenantId: user.tenantId },
      select: { id: true },
    });
    return own?.id ?? null;
  }

  /**
   * A panel booking as it would be made now, nothing written: createByStaff
   * runs whole (who may book for whom, the services and the client of this
   * salon, the hours, time off, overlaps and cleanup time of every
   * professional of the visit, the price) and its transaction is rolled back
   * once the appointment is in it. Refuses exactly as the real booking would.
   * The copilot proposes a booking with this before the salon approves it,
   * and the approval books through createByStaff itself, checked again.
   */
  async previewStaffBooking(dto: StaffBookingDto, user: AuthenticatedUser): Promise<StaffBookingPreview> {
    let draft: any;
    try {
      await this.createByStaff(dto, user, { dryRun: true });
    } catch (err) {
      if (!(err instanceof StaffBookingDryRun)) throw err;
      draft = err.appointment;
    }
    if (!draft) throw new Error("A dry run of a booking was not rolled back");

    const tenantId = user.tenantId;
    const rows = (dto.services ?? []).length ? dto.services! : [{ serviceId: dto.serviceId, professionalId: undefined }];
    const [kept, catalog, others, basis] = await Promise.all([
      // Rolled back: a client the booking would create is not there.
      this.prisma.client.findFirst({ where: { id: draft.clientId, tenantId }, select: { id: true } }),
      this.prisma.service.findMany({
        where: { tenantId, id: { in: rows.map((r) => r.serviceId) } },
        select: { id: true, name: true },
      }),
      this.prisma.professional.findMany({
        where: {
          tenantId,
          id: {
            in: rows
              .map((r) => r.professionalId)
              .filter((id): id is string => !!id && id !== draft.professionalId),
          },
        },
        select: { id: true, firstName: true },
      }),
      this.chargeBasisOf(tenantId),
    ]);
    const priced = this.enrichAppointment({ ...draft, services: undefined }, basis);
    const deposit = draft.depositRequired ? Math.round(Number(draft.depositAmount ?? 0)) : 0;
    return {
      client: {
        id: kept ? draft.clientId : null,
        firstName: draft.client?.firstName ?? "",
        lastName: draft.client?.lastName ?? "",
        phone: draft.client?.phone ?? null,
        isNew: !kept,
      },
      professional: {
        id: draft.professionalId,
        firstName: draft.professional?.firstName ?? "",
        lastName: draft.professional?.lastName ?? "",
      },
      otherProfessionals: others,
      services: rows.map((r) => catalog.find((s) => s.id === r.serviceId)?.name ?? "Servicio"),
      day: new Date(draft.scheduledDate).toISOString().slice(0, 10),
      time: draft.scheduledTime,
      durationMinutes: Number(draft.duration) || 0,
      status: draft.status,
      chargeTotalCents: Math.round(Number(priced.chargeTotal ?? 0)),
      currency: draft.currency ?? DEFAULT_COUNTRY_PACK.currency,
      depositCents: deposit > 0 ? deposit : null,
      notices: await this.clientNoticeChannels(draft, "appointment_confirmed"),
    };
  }

  /**
   * What cancelling the appointment now would do, nothing changed: the same
   * reach as the cancel route (a professional, only her own appointments)
   * and the same transition table; what the client paid online that the
   * cancellation gives back (unless the salon keeps it), what was paid at
   * the till, who is told and whether the slot goes to the wait list.
   */
  async previewCancellation(
    user: any,
    id: string,
    opts: { keepOnlinePayment?: boolean } = {},
  ): Promise<CancellationPreview> {
    const appointment = await this.findOne(user, id);
    assertTransition(appointment.status as AppointmentStatus, AppointmentStatus.cancelled);

    const timeZone = appointment.tenant?.timezone || "Europe/Madrid";
    const day = new Date(appointment.scheduledDate).toISOString().slice(0, 10);
    const time = clockOf(appointment.scheduledTime ?? "", timeZone) ?? appointment.scheduledTime;
    const past = salonInstant(day, time || "00:00", timeZone).getTime() <= Date.now();
    const onlinePaidCents =
      (await this.onlinePayments?.refundableOnCancellation({ id: appointment.id, tenantId: appointment.tenantId })) ?? 0;
    const rows = ((appointment.services ?? []) as any[]).filter((r) => r.status !== "cancelled");
    const test = isTestBooking(appointment);
    return {
      appointmentId: appointment.id,
      status: appointment.status,
      client: {
        id: appointment.clientId ?? null,
        firstName: appointment.client?.firstName ?? "",
        lastName: appointment.client?.lastName ?? "",
      },
      professional: { id: appointment.professionalId ?? null, firstName: appointment.professional?.firstName ?? "" },
      services: rows.length
        ? rows.map((r) => bookedServiceName(r, "Servicio"))
        : [bookedServiceName(appointment, "Servicio")],
      day,
      time,
      past,
      awaitingOnlinePayment: !!appointment.paymentHoldUntil && !appointment.depositPaid,
      onlinePaidCents,
      refundCents: opts.keepOnlinePayment ? 0 : onlinePaidCents,
      otherPaidCents: Math.max(0, Math.round(Number(appointment.amountPaid ?? 0)) - onlinePaidCents),
      notices: test
        ? { email: false, sms: false, whatsapp: false }
        : await this.clientNoticeChannels(appointment, "appointment_cancelled"),
      offeredToWaitList: 
        !test && !past && takesBookings(appointment.tenant) && !!appointment.serviceId && !!appointment.professionalId,
    };
  }

  /**
   * The channels a notice to the appointment's client would use: the same
   * conditions the senders check (her details and preferences, the salon's
   * plan for SMS, its own WhatsApp number connected).
   */
  private async clientNoticeChannels(
    appointment: { tenantId: string; clientId?: string | null; client?: { email?: string | null; phone?: string | null } | null },
    type: "appointment_confirmed" | "appointment_cancelled",
  ): Promise<ClientNoticeChannels> {
    const clientId = appointment.clientId;
    if (!clientId) return { email: false, sms: false, whatsapp: false };
    const email = !!appointment.client?.email && (await this.notificationsService.shouldSendNotification(clientId, type, "email"));
    const sms =
      !!appointment.client?.phone &&
      (await this.notificationsService.shouldSendNotification(clientId, type, "sms")) &&
      (await salonHasSmsNotices(this.featureFlags, appointment.tenantId, this.logger));
    let whatsapp = false;
    if (appointment.client?.phone && (await this.notificationsService.shouldSendNotification(clientId, type, "whatsapp"))) {
      const conn = await (this.prisma as any).whatsAppConnection
        ?.findUnique?.({ where: { tenantId: appointment.tenantId }, select: { isActive: true, phoneNumberId: true, authErrorAt: true, notRegisteredAt: true } })
        .catch(() => null);
      whatsapp = !!conn?.isActive && !!conn.phoneNumberId && !conn.authErrorAt && !conn.notRegisteredAt;
    }
    return { email, sms, whatsapp };
  }

  async findAll(user: any, filters?: AppointmentFiltersDto) {
    // This salon's only: the tenant filter adds it too, and a tenantId in
    // the filters is not the caller's to choose.
    const where: any = { tenantId: user.tenantId };

    // A professional (staff) sees their own agenda: their appointments and
    // the colleagues' visits where they do a service (staffAgendaWhere).
    let own: string | null = null;
    if (user.role === "staff") {
      own = await this.ownProfessionalId(user);

      // A staff account not linked to a professional sees no appointment.
      // Without this it saw every appointment of the salon: the filter was
      // only added when the record was found.
      if (!own) return [];
      Object.assign(where, staffAgendaWhere(own));
      // Ignorar cualquier professionalId enviado por el cliente para evitar bypass
      if (filters) filters.professionalId = own;
    }

    if (filters) {
      // Para STAFF, el professionalId ya fue forzado arriba, ignorar el del cliente
      if (filters.professionalId && user.role !== "staff")
        where.professionalId = filters.professionalId;
      if (filters.clientId) where.clientId = filters.clientId;
      if (filters.serviceId) where.serviceId = filters.serviceId;
      if (filters.status) where.status = filters.status;
      if (filters.unpaid === true || filters.unpaid === "true") {
        where.paymentStatus = { not: PaymentStatus.paid };
        if (!filters.status) where.status = { notIn: [AppointmentStatus.cancelled, AppointmentStatus.no_show] };
      }
      // Neither completed, cancelled nor a no-show. With endDate = yesterday:
      // Inicio's "citas pasadas sin cerrar".
      if ((filters.unclosed === true || filters.unclosed === "true") && !filters.status) {
        where.status = { in: [...UNCLOSED_STATUSES] };
        where.isTest = false;
      }
      if (filters.startDate || filters.endDate) {
        where.scheduledDate = {};
        if (filters.startDate)
          where.scheduledDate.gte = realDate(filters.startDate);
        if (filters.endDate)
          where.scheduledDate.lte = realDate(filters.endDate);
      }

      // Handle clientEmail filter by finding the client first
      if (filters.clientEmail && !filters.clientId) {
        const client = await this.prisma.client.findFirst({
          where: { email: clientEmailFilter(filters.clientEmail), tenantId: user.tenantId },
        });
        if (client) {
          where.clientId = client.id;
        } else {
          // No client found with this email, return empty result
          return [];
        }
      }

      // Handle searchQuery by finding clients whose names match
      if (filters.searchQuery && filters.searchQuery.trim()) {
        const searchTerm = filters.searchQuery.trim();
        // The Clientas list's search: name and surname together, accents
        // or not, email or phone. Or the name the visit was booked in.
        const clientIds = await clientIdsMatching(this.prisma as any, user.tenantId, searchTerm);
        where.AND = [
          ...(where.AND ?? []),
          {
            OR: [
              { clientId: { in: clientIds } },
              { bookedForName: { contains: searchTerm, mode: "insensitive" } },
            ],
          },
        ];
      }
    }

    // Bounded. The list asked for every appointment the salon ever had, with
    // its client, services and salon, on every load. Without a date range or
    // a client, it covers a year back and a year ahead (the list page pages
    // months within that); a client's history is whole. Never more than
    // FIND_ALL_MAX rows: the latest-dated ones, returned oldest first.
    if (!where.scheduledDate && !where.clientId) {
      const today = new Date();
      const yearMs = 366 * 24 * 60 * 60 * 1000;
      where.scheduledDate = {
        gte: new Date(today.getTime() - yearMs),
        lte: new Date(today.getTime() + yearMs),
      };
    }

    const newestFirst = await (this.prisma.appointment.findMany as any)({
      where,
      take: AppointmentsService.FIND_ALL_MAX,
      include: {
        client: true,
        professional: true,
        service: true,
        tenant: true,
        services: {
          include: {
            service: true,
            professional: VISIT_LINE_PROFESSIONAL,
          },
          orderBy: {
            order: "asc",
          },
        },
      },
      orderBy: [{ scheduledDate: "desc" }, { scheduledTime: "desc" }],
    });
    const appointments = (newestFirst as any[]).reverse();
    const basis = await this.chargeBasisOf(user.tenantId);

    return appointments.map((apt: any) => this.enrichAppointment(asSeenBy(apt, own), basis));
  }

  /** The most appointments GET /appointments returns. */
  static readonly FIND_ALL_MAX = 5000;

  /**
   * One appointment, for the caller.
   *
   * A professional (staff) reads their own appointments and the colleagues'
   * visits where they do a service (`access: "read"`, GET /appointments/:id
   * and its activity), but acts only on their own: every other caller of
   * this method (edit, status, move, delete) asks for `"write"`, the
   * default, and a colleague's visit answers 404 as before.
   */
  async findOne(user: any, id: string, access: "read" | "write" = "write") {
    const appointment = await (this.prisma.appointment.findUnique as any)({
      where: { id, tenantId: user.tenantId },
      include: {
        client: true,
        professional: true,
        service: true,
        tenant: true,
        services: {
          include: {
            service: true,
            professional: VISIT_LINE_PROFESSIONAL,
          },
          orderBy: {
            order: "asc",
          },
        },
      },
    });

    if (!appointment) {
      throw new NotFoundException(t("appointment.error.appointmentNotFound"));
    }

    // Validar que STAFF solo pueda ver sus propias citas
    let own: string | null = null;
    if (user.role === "staff") {
      own = await this.ownProfessionalId(user);
      const theirs = !!own && appointment.professionalId === own;
      const servesIn =
        !!own && (appointment.services ?? []).some((s: any) => s.professionalId === own);
      if (!theirs && !(access === "read" && servesIn)) {
        throw new NotFoundException(t("appointment.error.noPermissionView"));
      }
    }

    const enriched = this.enrichAppointment(
      asSeenBy(appointment, own),
      appointment.tenant?.fiscalSettings !== undefined ? salonTaxBasis(appointment.tenant.fiscalSettings) : null,
    );
    // What was paid online and given back: after a cancellation amountPaid
    // is 0 and the file said nothing about the señal or its refund.
    const onlinePayment = appointment.onlinePaymentKind
      ? onlinePaymentSummary(
          await this.prisma.payment.findMany({
            where: { tenantId: user.tenantId, appointmentId: appointment.id, stripePaymentId: { not: null } },
            select: {
              amount: true,
              status: true,
              metadata: true,
              refunds: { select: { amount: true, status: true, createdAt: true } },
            },
          }),
        )
      : null;
    return onlinePayment ? Object.assign(enriched, { onlinePayment }) : enriched;
  }

  async update(
    user: any,
    id: string,
    updateAppointmentDto: UpdateAppointmentDto,
    /**
     * The client's own move, from her link (moveFromLink): `check` runs under
     * the booking lock with the panel's checks, and it is written only over
     * the status it was read with and if she had not moved it before.
     */
    clientMove?: { at: Date; check: (db: any) => Promise<void> },
  ) {
    const appointment = await this.findOne(user, id);

    // Track old date/time for reschedule notifications
    const oldDate = appointment.scheduledDate;
    const oldTime = appointment.scheduledTime;
    const oldStatus = appointment.status as AppointmentStatus;

    // Built field by field from what an edit may change. The body used to be
    // spread in whole, so a request could set any column (price, payment,
    // commission, tenantId) or write the salon and its users through nested
    // relation updates.
    const dto = updateAppointmentDto;
    const updateData: any = { updatedAt: new Date() };
    if (dto.scheduledDate) {
      const date = new Date(dto.scheduledDate);
      if (isNaN(date.getTime())) {
        throw new BadRequestException("Invalid scheduledDate provided");
      }
      updateData.scheduledDate = date;
    }
    for (const key of [
      "serviceId",
      "professionalId",
      "clientId",
      "scheduledTime",
      "notes",
      "status",
      "cancellationReason",
    ] as const) {
      if (dto[key] !== undefined) updateData[key] = dto[key];
    }
    // Commission and deposit are the salon's terms, not the professional's.
    if (user.role === "owner" || user.role === "admin") {
      for (const key of ["commissionRate", "depositRequired", "depositAmount"] as const) {
        if (dto[key] !== undefined) updateData[key] = dto[key];
      }
    }
    await this.assertSalonRecords(user.tenantId, {
      serviceIds: [
        dto.serviceId,
        ...(dto.services ?? []).map((s) => s.serviceId),
        ...(dto.addons ?? []).map((a) => a.addonId),
      ],
      professionalIds: [dto.professionalId, ...(dto.services ?? []).map((s) => s.professionalId)],
      clientIds: [dto.clientId],
    });

    // Restricciones para usuarios STAFF
    if (user.role === "staff") {
      // STAFF no puede cambiar el profesional asignado
      delete updateData.professionalId;
      // Nor the client: moving one of their appointments to another client
      // made that client "theirs" and opened her whole file to them.
      delete updateData.clientId;

      // STAFF solo puede actualizar citas que le pertenecen
      const professional = await this.prisma.professional.findFirst({
        where: { userId: user.id, tenantId: user.tenantId },
        select: { id: true },
      });

      if (!professional || appointment.professionalId !== professional.id) {
        throw new NotFoundException(
          t("appointment.error.noPermissionEdit"),
        );
      }
    }

    // Remove undefined fields to avoid Prisma errors
    Object.keys(updateData).forEach((key) => {
      if (updateData[key] === undefined) {
        delete updateData[key];
      }
    });

    // A new status takes the same path as the cancel / complete / no-show
    // endpoints: checked here, before anything is written (services
    // included), and followed by the same notices and jobs after the write.
    // The form resends the status it shows, which is not a change.
    const statusTo =
      dto.status !== undefined && dto.status !== oldStatus ? dto.status : undefined;
    delete updateData.status;
    if (statusTo) {
      Object.assign(
        updateData,
        await this.prepareStatusChange(appointment, statusTo, {
          reason: dto.cancellationReason,
        }),
      );
    }

    // A move (new day, time or professional) must land on a free slot of the
    // professional's hours. Only when something actually changes: a form that
    // resends the same day and time to save a note is not a move.
    const timeZone = ((appointment as any).tenant?.timezone as string | undefined) || "Europe/Madrid";
    const dayOf = (d: Date | string) => (typeof d === "string" ? d.slice(0, 10) : d.toISOString().slice(0, 10));
    const oldClock = clockOf(appointment.scheduledTime, timeZone) ?? appointment.scheduledTime;
    const target = {
      day: dayOf(updateData.scheduledDate ?? appointment.scheduledDate),
      time: (updateData.scheduledTime as string | undefined) ?? oldClock,
      professionalId: (updateData.professionalId as string | undefined) ?? appointment.professionalId,
    };
    const moved =
      target.day !== dayOf(appointment.scheduledDate) ||
      target.time !== oldClock ||
      target.professionalId !== appointment.professionalId;
    // Another professional: the appointment stays at its location when they
    // work there too (multi-local), else it goes to theirs.
    if (target.professionalId !== appointment.professionalId) {
      // One booked before the salon had locations has none recorded: it is
      // where its professional works, and the client was told that one.
      const at =
        ((appointment as any).locationId as string | null | undefined) ??
        (appointment.professionalId
          ? await appointmentLocationId(this.prisma as any, user.tenantId, appointment.professionalId).catch(() => null)
          : null);
      const stays = at
        ? await professionalsAt(this.prisma as any, user.tenantId, at)
            .then((here) => here.has(target.professionalId))
            .catch(() => false)
        : false;
      if (stays) {
        if (at !== (appointment as any).locationId) updateData.locationId = at;
      } else {
        updateData.locationId = await appointmentLocationId(this.prisma as any, user.tenantId, target.professionalId);
      }
    }
    // A location picked in the panel (multi-local): every professional of
    // the visit must work there. Empty: back to the professional's own.
    if (dto.locationId !== undefined) {
      if (dto.locationId) {
        const rowProfessionals = dto.services
          ? dto.services.map((s) => s.professionalId)
          : (((appointment as any).services ?? []) as Array<{ professionalId?: string | null }>).map(
              (r) => r.professionalId,
            );
        await assertProfessionalsAt(this.prisma as any, user.tenantId, dto.locationId, [
          target.professionalId,
          ...rowProfessionals,
        ]);
        updateData.locationId = dto.locationId;
      } else {
        updateData.locationId = await appointmentLocationId(this.prisma as any, user.tenantId, target.professionalId);
      }
    }
    // A cancelled appointment holds no slot, so moving one checks none.
    const holdsSlot = (statusTo ?? oldStatus) !== AppointmentStatus.cancelled;

    // The visit after this edit: its service rows (diffed, never recreated:
    // visit-edit.ts), its add-ons, and what they add up to (visit-totals.ts).
    const rowsBefore = (((appointment as any).services ?? []) as any[]).map((r) => ({
      ...r,
      isParallel: !!r.isParallel,
    }));
    const rowEdit =
      dto.services && dto.services.length > 0 ? planRowEdit(rowsBefore, dto.services) : null;
    const rowsChanged = !!rowEdit && editChangesRows(rowEdit);
    const done = rowEdit?.remove.find((r) => r.status === "completed");
    if (done) {
      throw new ConflictException(
        t("appointment.error.serviceDoneNamed", { service: done.service?.name ?? t("appointment.error.aService") }),
      );
    }
    // A plain list. It was written as {"set": [...]}, which the panel
    // could not read back. Each line gets its snapshot below, with the catalog.
    const addonsTo = dto.addons !== undefined ? normalizeAddons(dto.addons) : undefined;
    const serviceChanged = !!dto.serviceId && dto.serviceId !== appointment.serviceId;
    const priceChanges = rowsChanged || dto.addons !== undefined || serviceChanged;
    // A visit with services is always added up again: one saved before this
    // was fixed holds its first service's length and price only.
    const needsTotals = priceChanges || rowsBefore.some(isLiveRow);

    // Services the edit brings in (a new main service, new rows, add-ons):
    // their duration and price, from the salon's catalog.
    const catalogIds = [
      ...(serviceChanged ? [dto.serviceId!] : []),
      ...(rowEdit?.add ?? []).map((a) => a.serviceId),
      ...(addonsTo ?? normalizeAddons((appointment as any).addons)).map((a) => a.addonId),
    ];
    const catalog: Array<{ id: string; name?: string; duration: number; price: unknown; bufferTime?: number }> =
      needsTotals && catalogIds.length > 0
        ? await this.prisma.service.findMany({
            where: { tenantId: user.tenantId, id: { in: [...new Set(catalogIds)] } },
            select: { id: true, name: true, duration: true, price: true, bufferTime: true },
          })
        : [];
    const fromCatalog = (serviceId: string) => catalog.find((s) => s.id === serviceId) ?? null;
    // What the visit was booked at stays (appointment-snapshot.ts): an add-on
    // already on it keeps its price, a new one takes today's; a new main
    // service is taken as it is now.
    if (addonsTo !== undefined) {
      updateData.addons = snapshotAddons(addonsTo, normalizeAddons((appointment as any).addons), catalog);
    }
    if (serviceChanged && fromCatalog(dto.serviceId!)) {
      Object.assign(updateData, snapshotOf(fromCatalog(dto.serviceId!) as any));
    }

    const oldStart = salonInstant(appointment.scheduledDate, oldClock, timeZone);
    const newStart = salonInstant(target.day, target.time, timeZone);
    const shift = (d: Date | null | undefined) =>
      d ? new Date(new Date(d).getTime() + (newStart.getTime() - oldStart.getTime())) : null;

    // The rows as they will be: kept ones moved with the visit (or laid out
    // again when their place or mode changed), new ones after them.
    let rowsAfter: Array<VisitRow & { order: number }> = rowsBefore.map((r, order) => ({
      ...r,
      order: r.order ?? order,
      scheduledStart: shift(r.scheduledStart),
      scheduledEnd: shift(r.scheduledEnd),
    }));
    if (rowEdit) {
      rowsAfter = [
        ...rowEdit.keep.map((k) => ({
          ...k.row,
          order: k.order,
          professionalId: k.professionalId,
          isParallel: k.isParallel,
          scheduledStart: k.retime ? null : shift(k.row.scheduledStart),
          scheduledEnd: k.retime ? null : shift(k.row.scheduledEnd),
        })),
        ...rowEdit.add.map((a) => ({
          id: `new:${a.order}`,
          serviceId: a.serviceId,
          professionalId: a.professionalId,
          isParallel: a.isParallel,
          order: a.order,
          scheduledStart: null,
          scheduledEnd: null,
          type: "active",
          status: "pending",
          service: fromCatalog(a.serviceId),
        })),
      ].sort((a, b) => a.order - b.order);
    }
    const liveAfter = rowsAfter.filter(isLiveRow);
    const rowsMove = liveAfter.length > 0 && (moved || rowsChanged);

    // A professional changes a visit only when every service in it is
    // theirs (as for a drag: staffVisitCheck).
    if (user.role === "staff" && (rowsMove || rowsChanged)) {
      const mine = appointment.professionalId;
      const others = [...rowsBefore, ...rowsAfter].some((r) => (r.professionalId ?? mine) !== mine);
      if (others) {
        throw new ForbiddenException(
          t("appointment.error.sharedChange"),
        );
      }
    }

    const addons = needsTotals
      ? normalizeAddons(updateData.addons ?? (appointment as any).addons).map((a) => ({
          quantity: a.quantity,
          service: bookedAddon(a, fromCatalog(a.addonId)),
        }))
      : [];
    const totals =
      needsTotals || liveAfter.length > 0
        ? visitTotals({
            start: newStart,
            professionalId: target.professionalId,
            mainService: serviceChanged ? fromCatalog(dto.serviceId!) : bookedService(appointment as any),
            rows: rowsAfter,
            addons,
          })
        : null;
    // Without a change to what a single-service appointment holds, its length
    // stays what it is (an imported appointment may have its own).
    const duration = totals ? totals.durationMinutes : appointment.duration;

    // The slot checks run with the write, under the same per-salon, per-day
    // lock as online and panel bookings (lockBookingDays): checked first and
    // written after, a drag to 10:00 and an online booking for 10:00 could
    // both pass and overlap.
    const allowOutsideHours = mayForceHours(user, dto.allowOutsideHours);
    const slotChecks: Array<(db: any) => Promise<void>> = [];
    const lockDays = new Set<string>();
    if (holdsSlot) {
      if (liveAfter.length > 0) {
        if (rowsMove) {
          const before = visitSchedule(oldStart, appointment.professionalId, rowsBefore);
          const after = totals!.schedule;
          const clash = clientDoubleBooked(after);
          if (clash && !clientDoubleBooked(before)) {
            const name = (rowId: string) =>
              (rowsAfter.find((r) => r.id === rowId)?.service as { name?: string } | null)?.name ?? t("appointment.error.otherService");
            throw new ConflictException(
              t("appointment.error.clientDoubleBooked", { first: name(clash[0].id), second: name(clash[1].id) }),
            );
          }
          // The cleanup after the visit, on the service it now ends with.
          const cleanup = plannedCleanup(after, liveAfter);
          for (const [i, s] of after.entries()) {
            const row = liveAfter.find((r) => r.id === s.id);
            if (row && freesProfessional(row)) continue;
            const b = before.find((x) => x.id === s.id);
            if (b && b.start.getTime() === s.start.getTime() && b.end.getTime() === s.end.getTime() && b.professionalId === s.professionalId) {
              continue;
            }
            const at = salonDayAndTime(s.start, timeZone);
            const check = {
              tenantId: user.tenantId,
              appointmentId: appointment.id,
              professionalId: s.professionalId,
              day: at.day,
              time: at.time,
              durationMinutes: Math.round((s.end.getTime() - s.start.getTime()) / 60_000),
              cleanupMinutes: i === cleanup.index ? cleanup.minutes : 0,
            };
            lockDays.add(at.day);
            slotChecks.push((db) => assertCanReschedule(db, check, undefined, { allowOutsideHours }));
          }
        }
      } else {
        const cleanupBefore = cleanupMinutesOf((appointment as any).service);
        const cleanupAfter = serviceChanged ? cleanupMinutesOf(fromCatalog(dto.serviceId!)) : cleanupBefore;
        if (moved || duration > appointment.duration || cleanupAfter > cleanupBefore) {
          const check = {
            tenantId: user.tenantId,
            appointmentId: appointment.id,
            professionalId: target.professionalId,
            day: target.day,
            time: target.time,
            durationMinutes: duration,
            cleanupMinutes: cleanupAfter,
          };
          lockDays.add(target.day);
          slotChecks.push((db) => assertCanReschedule(db, check, undefined, { allowOutsideHours }));
        }
      }
    }
    if (clientMove) {
      updateData.clientMovedAt = clientMove.at;
      lockDays.add(target.day);
      slotChecks.unshift(clientMove.check);
    }

    // The appointment's own time: the visit's first service, its length,
    // its end, its price (unless it is history: visit-sync.ts).
    if (totals && liveAfter.length > 0 && totals.start.getTime() !== newStart.getTime()) {
      const at = salonDayAndTime(totals.start, timeZone);
      updateData.scheduledDate = new Date(`${at.day}T00:00:00.000Z`);
      updateData.scheduledTime = at.time;
    }
    if (duration !== appointment.duration) updateData.duration = duration;
    if (updateData.scheduledTime || updateData.duration !== undefined) {
      updateData.endTime = endClock((updateData.scheduledTime as string | undefined) ?? target.time, duration);
    }
    if (totals && !priceIsFrozen(appointment)) {
      updateData.price = totals.price;
      updateData.totalAmount = totals.totalCents;
    }

    // A reschedule moves the instant the reminder jobs select on, and the
    // reminders already sent were for the old time.
    if (updateData.scheduledDate || updateData.scheduledTime) {
      const start = salonInstant(
        updateData.scheduledDate ?? appointment.scheduledDate,
        (updateData.scheduledTime as string | undefined) ?? oldClock,
        timeZone,
      );
      const before = (appointment as any).startTime as Date | null | undefined;
      // The drawer sends date and time on every full edit, so only a real move
      // re-arms the reminders: resetting on any edit re-sent ones already sent.
      if (!before || new Date(before).getTime() !== start.getTime()) {
        updateData.startTime = start;
        updateData.reminder24hSent = false;
        updateData.reminder1hSent = false;
        updateData.reminder24hAttempts = 0;
        updateData.reminder1hAttempts = 0;
      }
    }

    // The rows to write, in the same transaction as the appointment.
    const rowWrites: Array<(db: any) => Promise<unknown>> = [];
    if (rowEdit && rowsChanged) {
      const removeIds = rowEdit.remove.map((r) => r.id);
      if (removeIds.length > 0) {
        rowWrites.push((db) => db.appointmentService.deleteMany({
          where: { id: { in: removeIds }, appointmentId: id, appointment: { tenantId: user.tenantId } },
        }));
      }
      for (const a of rowEdit.add) {
        rowWrites.push((db) =>
          db.appointmentService.create({
            data: {
              appointmentId: id,
              serviceId: a.serviceId,
              professionalId: a.professionalId,
              isParallel: a.isParallel,
              order: a.order,
              ...(fromCatalog(a.serviceId) ? snapshotOf(fromCatalog(a.serviceId) as any) : {}),
            },
          }),
        );
      }
    }
    for (const r of rowsAfter) {
      if (r.id.startsWith("new:")) continue;
      const was = rowsBefore.find((x) => x.id === r.id)!;
      const data: Record<string, unknown> = {};
      const sameTime = (x: Date | null | undefined, y: Date | null | undefined) =>
        (x ? new Date(x).getTime() : null) === (y ? new Date(y).getTime() : null);
      if (!sameTime(was.scheduledStart, r.scheduledStart)) data.scheduledStart = r.scheduledStart;
      if (!sameTime(was.scheduledEnd, r.scheduledEnd)) data.scheduledEnd = r.scheduledEnd;
      if ((was.professionalId ?? null) !== (r.professionalId ?? null)) data.professionalId = r.professionalId;
      if (!!was.isParallel !== !!r.isParallel) data.isParallel = r.isParallel;
      if (rowEdit && (was.order ?? null) !== r.order) data.order = r.order;
      if (Object.keys(data).length > 0) {
        rowWrites.push((db) => db.appointmentService.update({
          where: { id: r.id, appointmentId: id, appointment: { tenantId: user.tenantId } },
          data,
        }));
      }
    }


    try {
      // Get current appointment for activity logging
      const currentAppointment = await this.prisma.appointment.findUnique({
        where: { id, tenantId: user.tenantId },
        include: {
          client: true,
          professional: true,
          service: true,
          tenant: true,
        },
      });

      let updatedAppointment: any;
      const write = async (db: any) => {
        for (const w of rowWrites) await w(db);
        return db.appointment.update({
          // A status change is written only over the status it was checked
          // against (see changeStatus).
          where: (clientMove
            ? { id, tenantId: user.tenantId, status: oldStatus, clientMovedAt: null }
            : statusTo
              ? { id, tenantId: user.tenantId, status: oldStatus }
              : { id, tenantId: user.tenantId }) as any,
          data: updateData,
          include: {
            client: true,
            professional: true,
            service: true,
            tenant: true,
            services: {
              include: {
                service: true,
                professional: VISIT_LINE_PROFESSIONAL,
              },
              orderBy: { order: "asc" },
            },
          },
        });
      };
      try {
        // Rows and appointment together, or neither. A move: checked and
        // written under the booking lock of the days it leaves and lands on.
        if (slotChecks.length > 0) {
          lockDays.add(dayOf(appointment.scheduledDate));
          updatedAppointment = await this.prisma.$transaction(
            async (tx: any) => {
              await this.lockBookingDays(tx, user.tenantId, [...lockDays]);
              for (const check of slotChecks) await check(tx);
              return write(tx);
            },
            { timeout: 15_000 },
          );
        } else {
          updatedAppointment =
            rowWrites.length > 0 ? await this.prisma.$transaction(write) : await write(this.prisma);
        }
      } catch (err) {
        if ((statusTo || clientMove) && isStaleWrite(err)) throw concurrentChange();
        throw err;
      }

      // Log activity for this update
      await this.logAppointmentActivity(id, clientMove ? "appointment_moved_by_client" : "appointment_updated", user, {
        changes: updateData,
      });

      // Check if appointment was rescheduled (date or time changed). A
      // cancellation is told as a cancellation, not as a move.
      const isRescheduled =
        statusTo !== AppointmentStatus.cancelled &&
        ((updateAppointmentDto.scheduledDate &&
          new Date(updateAppointmentDto.scheduledDate).getTime() !==
            new Date(oldDate).getTime()) ||
          (updateAppointmentDto.scheduledTime &&
            updateAppointmentDto.scheduledTime !== oldTime));

      if (isRescheduled) {
        await this.sendAppointmentRescheduledNotifications(
          updatedAppointment,
          oldDate,
          oldTime,
        );
        this.pushTeam("rescheduled", updatedAppointment, user?.id, { oldDate, oldTime });
      }

      if (statusTo) {
        // Cancelled from here is cancelled like anywhere else: what she paid
        // online goes back too (it stayed with the salon, and nobody had chosen that).
        const refund =
          statusTo === AppointmentStatus.cancelled
            ? await this.refundOnline(updatedAppointment, cancelledRefundReason(dto.cancellationReason), user)
            : null;
        await this.afterStatusChange(
          user,
          updatedAppointment,
          oldStatus,
          statusTo,
          { reason: dto.cancellationReason },
          refund?.refundedCents ?? 0,
        );
      } else {
        // Its total or its rate may have changed: an unpaid commission follows.
        await this.commissionAfterChange(user.tenantId, id);
      }

      // Passed to somebody else at the same day and time: the salon chose
      // whether to tell her. A move already tells her, with the new name.
      const clientNotice =
        dto.notifyClient === true && !isRescheduled && !statusTo
          ? await this.tellClientOfNewProfessional(user.tenantId, id, appointment)
          : null;

      const answer = this.enrichAppointment(updatedAppointment, await this.chargeBasisOf(updatedAppointment.tenantId));
      return clientNotice ? Object.assign(answer, { clientNotice }) : answer;
    } catch (error) {
      console.error("Error updating appointment:", error);
      // A refusal (consent missing, forbidden) keeps its status and message.
      if (error instanceof HttpException) throw error;
      throw new Error("Failed to update appointment");
    }
  }

  private async logAppointmentActivity(
    appointmentId: string,
    action: string,
    user: any,
    details: any,
  ): Promise<void> {
    try {
      await this.prisma.appointmentActivity.create({
        data: {
          appointmentId,
          action,
          details: {
            ...details,
            userId: user?.id,
            userRole: user?.role,
            userEmail: user?.email,
          },
        },
      });
    } catch (error) {
      console.error("Error logging appointment activity:", error);
      // Don't throw to avoid breaking the main operation
    }
  }


  async cancel(user: any, id: string, reason?: string, opts: { keepOnlinePayment?: boolean } = {}) {
    return this.changeStatus(user, id, AppointmentStatus.cancelled, { reason, ...opts });
  }

  /**
   * Cancels an appointment that time off or a closure caught, and tells the
   * client (the usual cancellation notices, each channel only as she allows)
   * with a link to book again. Its slot is not offered to the wait list: the
   * time off blocks it. Only when the salon asks for it: nothing is
   * cancelled on its own.
   */
  async cancelForTimeOff(user: any, id: string, reason?: string) {
    return this.changeStatus(user, id, AppointmentStatus.cancelled, {
      reason: reason?.trim() || TIME_OFF_CANCEL_REASON,
      blockedSlot: true,
    });
  }

  // ------------------------------------------- "Cancelar mi cita" link

  /**
   * What the client's "Cancelar mi cita" page shows (public-cancel-link.ts).
   * Never changes anything: mail scanners and link previews open links.
   * Null for a token that is not ours. No client data: the salon, the
   * service, the day and time, and whether she may still cancel online.
   */
  async describeCancelLink(token: string, now: Date = new Date()): Promise<CancelLinkInfo | null> {
    const found = await this.appointmentForCancelLink(token);
    if (!found) return null;
    const info = this.cancelLinkInfo(found, now);
    const ahead = info.state === "cancellable" || info.state === "too_late";
    return {
      ...info,
      move: await this.moveDaysOf(found, info.move, now),
      calendar: ahead ? await this.calendarFor(found) : null,
    };
  }

  /** The days "Cambiar de día" offers: from today to the last the service can be booked online. */
  private async moveDaysOf(appointment: any, move: CancelLinkInfo["move"], now: Date): Promise<CancelLinkInfo["move"]> {
    if (move.state !== "open") return move;
    const window = await this.onlineBookingWindow(appointment.tenantId, appointment.serviceId);
    if (!window) return { ...move, state: "call" };
    return {
      state: "open",
      firstDay: salonDayAndTime(new Date(now.getTime() + window.minHours * 3_600_000), window.timeZone).day,
      lastDay: this.lastBookableDay(window, now.getTime()),
    };
  }

  /**
   * The times she may move her appointment to on a day: with her
   * professional, and with somebody else of the team when hers is not free
   * (`other`). The booking pages' own availability, leaving out the
   * appointment itself. `cancellable`: she could still cancel it online there.
   */
  async moveSlotsFromLink(token: string, day: string, now: Date = new Date()): Promise<{ slots: ClientMoveSlot[] } | null> {
    const found = await this.appointmentForCancelLink(token);
    if (!found) return null;
    const info = this.cancelLinkInfo(found, now);
    if (info.move.state !== "open") return { slots: [] };
    const date = new Date(`${day}T00:00:00.000Z`);
    const opts = {
      onlineWindow: true,
      locationId: found.locationId ?? undefined,
      moving: { appointmentId: found.id, durationMinutes: Number(found.duration) },
    };
    const free = async (professionalId?: string): Promise<string[]> =>
      (
        await this.getAvailableSlots(found.tenantId, date, professionalId, found.serviceId, undefined, undefined, {
          ...opts,
          ...(professionalId ? {} : { widgetInstanceId: found.widgetInstanceId ?? undefined }),
        })
      ).map((slot: { time: string }) => slot.time);
    const hers = new Set(await free(found.professionalId));
    const others = anyoneMayTakeIt(found) ? (await free()).filter((time) => !hers.has(time)) : [];
    const cancellable = (time: string) =>
      onlineCancelTimes({ scheduledDate: day, scheduledTime: time, tenant: found.tenant }, now.getTime()).open;
    return {
      slots: [...[...hers].map((time) => ({ time, other: false })), ...others.map((time) => ({ time, other: true }))]
        // Where it already is.
        .filter((slot) => !(day === info.date && slot.time === info.time))
        .sort((a, b) => a.time.localeCompare(b.time))
        .map((slot) => ({ ...slot, cancellable: cancellable(slot.time) })),
    };
  }

  /**
   * She moves her appointment from the link (client-move.ts): the panel's own
   * move (update), so the notices, reminders and services follow, after
   * checking under the booking lock that the time is still offered online.
   * The salon is told, and the time she leaves goes to the wait list.
   */
  async moveFromLink(token: string, to: ClientMoveDto, now: Date = new Date()): Promise<CancelLinkInfo | null> {
    const found = await this.appointmentForCancelLink(token);
    if (!found) return null;
    const info = this.cancelLinkInfo(found, now);
    // Moved, cancelled or too late meanwhile: the page shows how it stands.
    if (info.move.state !== "open" || (to.date === info.date && to.time === info.time)) {
      return this.describeCancelLink(token, now);
    }
    const { tenantId, serviceId } = found;
    const window = await this.onlineBookingWindow(tenantId, serviceId);
    if (!window) throw new ConflictException(t("appointment.error.slotTaken"));
    const fit = this.fitsOnlineWindow(to.date, to.time, window, now.getTime());
    if (fit === "too-soon") throw new ConflictException(t("appointment.error.tooSoonOnline"));
    if (fit === "too-far") {
      throw new BadRequestException(t("appointment.error.tooFarOnline", { days: window.maxHours / 24 }));
    }

    const date = new Date(`${to.date}T00:00:00.000Z`);
    const locationId: string | undefined = found.locationId ?? undefined;
    const moving = { appointmentId: found.id as string, durationMinutes: Number(found.duration) };
    const freeFor = async (professionalId: string, db?: any) =>
      (
        await this.getAvailableSlots(tenantId, date, professionalId, serviceId, undefined, undefined, {
          db,
          locationId,
          moving,
          onlineWindow: true,
        })
      ).some((slot: { time: string }) => slot.time === to.time);
    let professionalId: string = found.professionalId;
    // Somebody else only when she saw that it would be.
    if (to.otherProfessional && anyoneMayTakeIt(found) && !(await freeFor(professionalId))) {
      const widget = found.widgetInstanceId
        ? await this.prisma.widgetInstance.findFirst({
            where: { id: found.widgetInstanceId, tenantId },
            select: { professionals: true },
          })
        : null;
      professionalId = await this.findFreeProfessional(
        tenantId, date, serviceId, to.time, widget?.professionals ?? [], locationId, undefined, moving,
      );
    }
    const actor = { role: "system", tenantId, via: "client_cancel_link" };
    await this.update(
      actor,
      found.id,
      {
        scheduledDate: date.toISOString(),
        scheduledTime: to.time,
        ...(professionalId !== found.professionalId ? { professionalId } : {}),
      } as unknown as UpdateAppointmentDto,
      {
        at: now,
        check: async (db) => {
          if (!(await freeFor(professionalId, db))) throw new ConflictException(t("appointment.error.slotTaken"));
        },
      },
    );
    this.offerFreedSlot(found);
    void this.salonAlerts?.notify("moved", found.id, { date: info.date, time: info.time });
    return this.describeCancelLink(token, now);
  }

  /**
   * "Añadir a mi calendario" (appointment-calendar.ts), for a confirmed
   * appointment: a request the salon has not answered is not one yet. Never
   * fails a booking or an email.
   */
  private async calendarFor(appointment: any): Promise<CalendarLinks | null> {
    if (appointment?.status !== AppointmentStatus.confirmed) return null;
    try {
      const at = await this.emailPlace(appointment);
      return calendarLinks(appointment, { address: at.salonAddress, phone: at.salonPhone });
    } catch (err) {
      this.logger.warn(`Calendar links of appointment ${appointment?.id} not made: ${(err as Error).message}`);
      return null;
    }
  }

  /** The calendar file of the appointment a signed link names; null when it no longer goes ahead. */
  async calendarFileFromLink(token: string): Promise<string | null> {
    // The team's bookings too: their confirmation email carries the link.
    const found = await this.appointmentForCancelLink(token, { anySource: true });
    if (!found || !["confirmed", "in_progress", "completed"].includes(found.status)) return null;
    const at = await this.emailPlace(found);
    return calendarFile(found, { address: at.salonAddress, phone: at.salonPhone });
  }

  /**
   * The client cancels her appointment from the link: only while it is live,
   * still ahead, and outside the salon's minCancelHours or in the first
   * minutes after booking it (onlineCancelTimes). The usual
   * cancellation path follows (the salon's notices, the freed slot for the
   * wait list, the audit trail). Otherwise nothing changes: the page tells
   * her to call the salon.
   */
  async cancelFromLink(token: string, now: Date = new Date()): Promise<CancelLinkInfo | null> {
    const found = await this.appointmentForCancelLink(token);
    if (!found) return null;
    const info = this.cancelLinkInfo(found, now);
    if (!info.canCancel) return info;
    // Still held for payment: letting go is not a cancellation (nothing was
    // ever announced); the page is closed, the slot freed, nobody is told.
    if (info.state === "awaiting_payment") {
      const released = (await this.onlinePayments?.releaseByClient(found)) ?? false;
      return released
        ? { ...info, state: "cancelled", canCancel: false, status: AppointmentStatus.cancelled, payment: { ...info.payment, state: "none", holdUntil: null } }
        : ((await this.describeCancelLink(token, now)) ?? info);
    }
    const actor = { role: "system", tenantId: found.tenantId, via: "client_cancel_link" };
    try {
      await this.changeStatus(actor, found.id, AppointmentStatus.cancelled, {
        reason: CLIENT_LINK_CANCEL_REASON,
      });
      // She cancelled herself: the salon's owner and admins hear of it.
      void this.salonAlerts?.notify("cancelled", found.id);
    } catch (err) {
      // Changed meanwhile (the salon cancelled or confirmed it, a second
      // click): say how it stands now.
      this.logger.warn(`Cancel from link for appointment ${found.id} not applied: ${(err as Error).message}`);
    }
    const after = await this.appointmentForCancelLink(token);
    return after ? this.cancelLinkInfo(after, now) : info;
  }

  /**
   * The payment page of a booking still held for its payment, to open it
   * again. Null when it can no longer be paid (the time ran out, or it was
   * paid), or the token is not ours.
   */
  async payAgainFromLink(token: string): Promise<{ checkoutUrl: string } | null> {
    const found = await this.appointmentForCancelLink(token);
    if (!found || !found.paymentHoldUntil || found.depositPaid || !this.onlinePayments) return null;
    const checkoutUrl = await this.onlinePayments.reopenCheckoutUrl(found);
    return checkoutUrl ? { checkoutUrl } : null;
  }

  private async slugOf(tenantId: string): Promise<string | null> {
    const salon = await this.prisma.tenant?.findUnique({ where: { id: tenantId }, select: { slug: true } }).catch(() => null);
    return salon?.slug ?? null;
  }

  private async appointmentForCancelLink(token: string, opts: { anySource?: boolean } = {}): Promise<any | null> {
    const secret = process.env.JWT_SECRET;
    const id = secret ? parseAppointmentCancelToken(token, secret) : null;
    if (!id) return null;
    const appointment: any = await (this.prisma.appointment.findUnique as any)({
      where: { id },
      include: {
        service: { select: { name: true, isActive: true, isOnlineBookable: true } },
        services: VISIT_NOTICE_ROWS as any,
        professional: { select: { firstName: true, lastName: true, webNameDisplay: true } },
        tenant: {
          select: {
            name: true,
            slug: true,
            // With the phone, or salonContact takes the row as it is and
            // the calendar file goes without the address.
            street: true,
            city: true,
            state: true,
            postalCode: true,
            phone: true,
            timezone: true,
            minCancelHours: true,
            deletedAt: true,
            // Whether "book another" is any use: a read-only salon takes none.
            subscriptionStatus: true,
            blockedAt: true,
            country: true,
            language: true,
            currency: true,
          },
        },
      },
    });
    if (!appointment || appointment.tenant?.deletedAt) return null;
    if (!opts.anySource && !bookedOnline(appointment)) return null;
    // At one of several locations: the page names it and gives its phone.
    const place = await bookingPlace(this.prisma as any, appointment.tenantId, appointment.locationId).catch(() => null);
    return Object.assign(appointment, { place });
  }

  private cancelLinkInfo(appointment: any, now: Date): CancelLinkInfo {
    const tz = appointment.tenant?.timezone || "Europe/Madrid";
    const day = new Date(appointment.scheduledDate).toISOString().slice(0, 10);
    const time = clockOf(appointment.scheduledTime ?? "", tz) ?? appointment.scheduledTime;
    const startsAt = salonInstant(day, time || "00:00", tz);
    const minCancelHours = Math.max(0, Number(appointment.tenant?.minCancelHours) || 0);
    const live = LIVE_APPOINTMENT_STATUSES.includes(appointment.status);
    // Held while she pays online: not a booking yet, so she can pay or let go.
    const held = !!appointment.paymentHoldUntil && !appointment.depositPaid && !!appointment.checkoutSessionId;
    const payKind: "deposit" | "full" | null =
      appointment.onlinePaymentKind === "full" ? "full" : appointment.onlinePaymentKind === "deposit" ? "deposit" : null;
    const payment: CancelLinkInfo["payment"] = {
      state: held ? "awaiting" : payKind ? "paid" : "none",
      kind: payKind,
      amountCents:
        payKind === "deposit"
          ? Math.round(Number(appointment.depositAmount ?? 0))
          : payKind === "full"
            ? Math.round(Number(appointment.totalAmount ?? 0))
            : null,
      holdUntil: held ? new Date(appointment.paymentHoldUntil).toISOString() : null,
    };
    const times = onlineCancelTimes(appointment, now.getTime());
    // Just booked, but already under way at the salon: not hers to undo.
    const graceUntil = appointment.status === AppointmentStatus.in_progress ? null : times.graceUntil;
    const open = times.graceUntil ? !!graceUntil : times.open;
    const state: CancelLinkInfo["state"] = held
      ? "awaiting_payment"
      : appointment.status === AppointmentStatus.cancelled
        ? "cancelled"
        : !live || startsAt.getTime() <= now.getTime()
          ? "closed"
          : open
            ? "cancellable"
            : "too_late";

    return {
      state,
      canCancel: state === "cancellable" || state === "awaiting_payment",
      status: appointment.status,
      salonName: appointment.tenant?.name || "el salón",
      salonPhone: (appointment.place?.phone ?? "").trim() || (appointment.tenant?.phone ?? "").trim() || null,
      place: appointment.place ? { name: appointment.place.name, address: appointment.place.address || null } : null,
      timezone: tz,
      serviceName: visitServiceName(appointment, "") || null,
      // Her first name as the salon's page shows it (hidden: "Profesional").
      professionalName: appointment.professional ? publicNameOf(appointment.professional).firstName || null : null,
      date: day,
      time,
      minCancelHours,
      acceptsBookings: takesBookings(appointment.tenant),
      bookingUrl:
        state === "cancelled" && appointment.tenant?.slug && takesBookings(appointment.tenant)
          ? rebookUrl(appointment.tenant.slug, appointment.serviceId)
          : null,
      graceUntil: state === "cancellable" ? (graceUntil?.toISOString() ?? null) : null,
      move: {
        state: state === "cancellable" ? clientMoveState(appointment, now.getTime()) : "off",
        firstDay: null,
        lastDay: null,
      },
      calendar: null,
      payment,
      country: appointment.tenant?.country ?? null,
      language: appointment.tenant?.language ?? null,
      currency: appointment.tenant?.currency ?? null,
    };
  }

  // ------------------------------------- pending bookings left unattended

  /**
   * Online bookings (salon page, widget) still pending `hours` after they
   * were made, and still ahead: cancelled, and the client is told the salon
   * could not confirm them (pending-booking-expiry.scheduler.ts). Each one
   * through the usual cancellation path, so the salon sees it, the slot goes
   * to the wait list and the audit trail says why. Returns how many.
   */
  async expireUnconfirmedOnlineBookings(
    now: Date = new Date(),
    hours: number = PENDING_BOOKING_MAX_HOURS,
    batch = 100,
  ): Promise<number> {
    const rows: Array<{
      id: string;
      tenantId: string;
      scheduledDate: Date;
      scheduledTime: string;
      tenant: { name: string; timezone: string | null } | null;
    }> = await (
      this.prisma.appointment.findMany as any
    )({
      where: {
        status: AppointmentStatus.pending,
        source: { in: ["online", "widget"] },
        createdAt: { lte: new Date(now.getTime() - hours * 3_600_000) },
        // Ahead only; a booking already past is the salon's to sort out.
        scheduledDate: { gte: new Date(now.toISOString().slice(0, 10)) },
        // Not a deleted or blocked salon: it sends nothing (audit 8 D5).
        tenant: { deletedAt: null, blockedAt: null },
      },
      select: {
        id: true,
        tenantId: true,
        scheduledDate: true,
        scheduledTime: true,
        tenant: { select: { name: true, timezone: true } },
      },
      orderBy: { createdAt: "asc" },
      take: batch,
    });
    let expired = 0;
    for (const row of rows) {
      const tz = row.tenant?.timezone || "Europe/Madrid";
      const day = new Date(row.scheduledDate).toISOString().slice(0, 10);
      const time = clockOf(row.scheduledTime ?? "", tz) ?? row.scheduledTime;
      if (salonInstant(day, time || "00:00", tz).getTime() <= now.getTime()) continue;
      try {
        await this.changeStatus(
          { role: "system", tenantId: row.tenantId, via: "pending_booking_expiry" },
          row.id,
          AppointmentStatus.cancelled,
          {
            reason: `${row.tenant?.name || "El salón"} no ha podido confirmar tu cita a tiempo.`,
            notConfirmed: true,
          },
        );
        expired += 1;
      } catch (err) {
        // Confirmed or cancelled meanwhile: nothing to do.
        this.logger.warn(`Pending booking ${row.id} not expired: ${(err as Error).message}`);
      }
    }
    return expired;
  }

  /**
   * Who else could take the appointment as it stands -- the same day, time
   * and length: active professionals who do its services, work at its
   * location (multi-local) and pass the same check a move does (their
   * hours, their time off, the salon's closures, their agenda). For the
   * "pass it to a free colleague" action on a time off clash; the move
   * itself is PATCH /appointments/:id with the professionalId, checked again.
   *
   * A visit with services on their own professionals is moved from the
   * agenda instead (reassignable false): one name cannot move them all.
   */
  async freeProfessionalsFor(
    user: any,
    id: string,
  ): Promise<{ reassignable: boolean; reason?: string; professionals: Array<{ id: string; name: string }> }> {
    const appointment: any = await (this.prisma.appointment.findFirst as any)({
      where: { id, tenantId: user.tenantId },
      include: {
        tenant: { select: { timezone: true } },
        service: { select: { bufferTime: true } },
        services: { select: { professionalId: true, serviceId: true, status: true } },
      },
    });
    if (!appointment) throw new NotFoundException(t("appointment.error.appointmentNotFound"));
    if (!LIVE_APPOINTMENT_STATUSES.includes(appointment.status)) {
      return { reassignable: false, reason: t("appointment.reason.notLive"), professionals: [] };
    }
    const rows = ((appointment.services ?? []) as any[]).filter((r) => r.status !== "cancelled");
    if (rows.some((r) => r.professionalId)) {
      return {
        reassignable: false,
        reason: t("appointment.reason.rowsHaveProfessionals"),
        professionals: [],
      };
    }
    const serviceIds = [...new Set(rows.length ? rows.map((r) => r.serviceId) : [appointment.serviceId])].filter(
      Boolean,
    ) as string[];
    const team: any[] = await (this.prisma.professional.findMany as any)({
      where: { tenantId: user.tenantId, isActive: true },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        hireDate: true,
        terminationDate: true,
        services: { select: { serviceId: true } },
      },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    });
    // As findFreeProfessional: a service nobody is linked to is everyone's.
    const doesAll = (p: any) =>
      serviceIds.every(
        (sid) =>
          !team.some((x) => (x.services ?? []).some((s: any) => s.serviceId === sid)) ||
          (p.services ?? []).some((s: any) => s.serviceId === sid),
      );
    const here: Set<string> | null = appointment.locationId
      ? await professionalsAt(this.prisma as any, user.tenantId, appointment.locationId).catch(() => null)
      : null;
    const timeZone = appointment.tenant?.timezone || "Europe/Madrid";
    const day = new Date(appointment.scheduledDate).toISOString().slice(0, 10);
    const time = clockOf(appointment.scheduledTime, timeZone) ?? appointment.scheduledTime;
    const free: Array<{ id: string; name: string }> = [];
    for (const p of team) {
      if (p.id === appointment.professionalId || !doesAll(p) || notInTeam(p, day)) continue;
      if (here && here.size > 0 && !here.has(p.id)) continue;
      try {
        await assertCanReschedule(this.prisma as any, {
          tenantId: user.tenantId,
          appointmentId: appointment.id,
          professionalId: p.id,
          locationId: appointment.locationId ?? null,
          day,
          time,
          durationMinutes: appointment.duration,
          cleanupMinutes: cleanupMinutesOf(appointment.service),
        });
        free.push({ id: p.id, name: `${p.firstName ?? ""} ${p.lastName ?? ""}`.trim() });
      } catch (err) {
        if (!(err instanceof ConflictException)) throw err;
      }
    }
    return { reassignable: true, professionals: free };
  }

  async complete(user: any, id: string, notes?: string) {
    return this.changeStatus(user, id, AppointmentStatus.completed, { notes });
  }

  async markNoShow(user: any, id: string, opts: { refundOnlinePayment?: boolean } = {}) {
    return this.changeStatus(user, id, AppointmentStatus.no_show, opts);
  }

  /**
   * The one path a status change takes, whichever route asked for it: the
   * cancel / complete / no-show endpoints, PATCH with a `status`, the
   * copilot, a multi-service visit whose services are all done. Checked
   * first (prepareStatusChange), written only if the status is still the one
   * we read, then followed by what the new status sets off
   * (afterStatusChange): the notices, the wait-list, the invoice, the
   * rebooking cadence, the points.
   *
   * `user` is whoever asks: a member of the team or, for the visit that
   * completes on its own, the system.
   */
  async changeStatus(
    user: any,
    id: string,
    to: AppointmentStatus,
    opts: StatusChangeOptions = {},
  ) {
    const appointment = await this.findOne(user, id);
    const from = appointment.status as AppointmentStatus;
    const data = await this.prepareStatusChange(appointment, to, opts);

    let updated: any;
    try {
      updated = await this.prisma.appointment.update({
        // Only if nobody changed it since we read it: two "complete" clicks
        // at once used to both go through and issue two invoices.
        where: { id, tenantId: user.tenantId, status: from } as any,
        data: { ...data, updatedAt: new Date() },
        include: {
          client: true,
          professional: true,
          service: true,
          tenant: true,
        },
      });
    } catch (err) {
      if (isStaleWrite(err)) throw concurrentChange();
      throw err;
    }

    // Before the notices: the client's says what was given back.
    const onlineRefund =
      to === AppointmentStatus.cancelled && !opts.keepOnlinePayment
        ? await this.refundOnline(updated, cancelledRefundReason(opts.reason), user)
        : to === AppointmentStatus.no_show && opts.refundOnlinePayment
          ? await this.refundOnline(updated, "No se presentó", user)
          : null;
    await this.afterStatusChange(user, updated, from, to, opts, onlineRefund?.refundedCents ?? 0);
    const enriched = this.enrichAppointment(updated, await this.chargeBasisOf(updated.tenantId));
    return onlineRefund ? Object.assign(enriched, { onlineRefund }) : enriched;
  }

  /**
   * A cancelled booking that was paid online gives the money back (unless
   * the salon keeps it), and a no-show when the salon chooses to. A refund
   * that fails never fails the change: the managers are told
   * (refundForCancellation).
   */
  private async refundOnline(appointment: { id: string; tenantId: string }, reason: string, user: any) {
    if (!this.onlinePayments) return null;
    return this.onlinePayments
      .refundForCancellation(
        { id: appointment.id, tenantId: appointment.tenantId },
        reason,
        typeof user?.id === "string" ? user.id : null,
      )
      .catch((err) => {
        this.logger.error(`Online refund of booking ${appointment.id} failed: ${(err as Error).message}`);
        return null;
      });
  }

  /**
   * Everything that may refuse a status change, before anything is written:
   * the transition table and the service's consent forms. Returns the
   * columns to write along with the status.
   */
  private async prepareStatusChange(
    appointment: any,
    to: AppointmentStatus,
    opts: StatusChangeOptions,
  ): Promise<Record<string, unknown>> {
    const from = appointment.status as AppointmentStatus;
    assertTransition(from, to);

    // Held while the client pays online: it is not a booking yet. It confirms
    // itself when Stripe says it is paid; until then the team can only let it go.
    if (appointment.paymentHoldUntil && !appointment.depositPaid && to !== AppointmentStatus.cancelled) {
      throw new ConflictException({
        code: "AWAITING_ONLINE_PAYMENT",
        message:
          t("appointment.error.awaitingOnlinePayment"),
        appointmentId: appointment.id,
      });
    }

    // Nobody fails to turn up before the time: a no-show two days ahead
    // closed the appointment and its reminder never went out.
    if (
      to === AppointmentStatus.no_show &&
      startsLater(appointment, appointment.tenant?.timezone || "Europe/Madrid")
    ) {
      throw new ConflictException({
        code: "NO_SHOW_BEFORE_START",
        message: NO_SHOW_BEFORE_START_MESSAGE,
        appointmentId: appointment.id,
      });
    }

    // Checked before the write: it used to run after it, so the client got
    // the 409 while the appointment had already changed.
    if (needsConsent(from, to)) {
      await this.assertConsent(appointment);
    }

    const data: Record<string, unknown> = { status: to };
    if (to === AppointmentStatus.cancelled) {
      data.cancellationReason = opts.reason || null;
    }
    if (to === AppointmentStatus.completed) {
      // The review request is timed from this.
      data.completionTime = new Date();
      if (opts.notes) data.notes = opts.notes;
    }
    return { ...data, ...opts.data };
  }

  /** Whether the client has signed every consent form the service needs. */
  private async consentAllowsConfirming(
    tenantId: string,
    clientId: string,
    serviceId: string,
    db?: any,
  ): Promise<boolean> {
    if (!this.consentService) return true;
    return this.consentService.hasValidConsent(tenantId, clientId, serviceId, db);
  }

  /**
   * A service may require signed consent forms before the visit goes ahead
   * (confirmed, started or completed).
   */
  private async assertConsent(appointment: any): Promise<void> {
    if (!this.consentService) return;
    const ok = await this.consentService.hasValidConsent(
      appointment.tenantId,
      appointment.clientId,
      appointment.serviceId,
    );
    if (ok) return;
    const required = await this.consentService.getRequiredForms(
      appointment.tenantId,
      appointment.serviceId,
    );
    throw new ConflictException({
      code: "CONSENT_REQUIRED",
      message:
        t("appointment.error.consentRequired"),
      appointmentId: appointment.id,
      requiredConsents: required.map((f) => ({
        id: f.id,
        name: f.name,
        version: f.version,
      })),
    });
  }

  /**
   * What a new status sets off. Notices and side jobs never fail the change
   * itself: each catches its own errors.
   */
  private async afterStatusChange(
    user: any,
    updated: any,
    from: AppointmentStatus,
    to: AppointmentStatus,
    opts: StatusChangeOptions,
    /** What a cancellation gave back of what she paid online. */
    refundedCents = 0,
  ): Promise<void> {
    const id = updated.id as string;
    switch (to) {
      case AppointmentStatus.cancelled:
        await this.logAppointmentActivity(id, "appointment_cancelled", user, {
          reason: opts.reason,
        });
        await (opts.blockedSlot
          ? this.sendAppointmentCancelledNotifications(updated, opts.reason, { rebook: true, refundedCents })
          : opts.notConfirmed
            ? this.sendAppointmentCancelledNotifications(updated, opts.reason, { notConfirmed: true, refundedCents })
            : this.sendAppointmentCancelledNotifications(updated, opts.reason, {
                refundedCents,
                ...requestDeclined(from, updated, user),
              }));
        // The team's phones: the client's own cancel link, the copilot, the
        // panel, a booking the salon never confirmed (not whoever cancelled it).
        this.pushTeam("cancelled", updated, user?.id);
        // A slot time off blocks is nobody's to take.
        if (!opts.blockedSlot) this.offerFreedSlot(updated);
        break;

      case AppointmentStatus.completed:
        await this.logAppointmentActivity(id, "appointment_completed", user, {
          notes: opts.notes,
        });
        await this.sendAppointmentCompletedNotifications(updated);

        // P1.4 — Recompute cadence for this client after the visit completes.
        if (this.clientCadenceService) {
          this.clientCadenceService
            .computeForClient(updated.clientId)
            .catch((err) => {
              this.logger.warn(
                `computeForClient failed for client ${updated.clientId}: ${(err as Error).message}`,
              );
            });
        }

        // P2A — Auto-invoice the appointment if the tenant has opted in.
        // Once: the transition table refuses a second completion.
        if (this.invoiceService) {
          this.invoiceService.fromAppointment(id).catch((err) => {
            this.logger.warn(
              `auto-invoice from appointment failed for ${id}: ${(err as Error).message}`,
            );
          });
        }
        break;

      case AppointmentStatus.no_show:
        await this.logAppointmentActivity(id, "appointment_no_show", user, {});
        await this.sendAppointmentNoShowNotifications(updated);
        break;

      case AppointmentStatus.confirmed:
        await this.logAppointmentActivity(id, "appointment_status_changed", user, { from, to });
        // Put right after its time ("No vino" marked by mistake): she is not
        // told "¡Te esperamos!" for an hour that has passed (round 5, 24).
        if (startsLater(updated, updated.tenant?.timezone || DEFAULT_SALON_TIMEZONE)) {
          await this.sendAppointmentConfirmedNotifications(updated);
        }
        break;

      default:
        await this.logAppointmentActivity(id, "appointment_status_changed", user, { from, to });
    }

    // Points: completed and paid earns, cancelled gives them back.
    await this.loyaltyAfterStatus(updated.tenantId, id);
    // Completed and paid: its commission is worked out and kept (commissions/appointment-commission.ts).
    await this.commissionAfterChange(updated.tenantId, id);

    // Her visits (count, first, last, average) follow her completed
    // appointments (client-stats.ts).
    if (to === AppointmentStatus.completed || from === AppointmentStatus.completed) {
      await refreshClientStats(this.prisma, updated.tenantId, [updated.clientId]);
    }
  }

  /**
   * The freed slot goes to the wait-list -- on any cancellation, and only
   * while the slot is still ahead: nobody can take one that has passed.
   * This used to mark every matching client "notified" without sending
   * anything; now they are really told (when the salon switched automatic
   * notices on), or the team is told who is waiting. Fire-and-forget: a
   * slow email or SMS provider must not hold up the cancellation.
   */
  private offerFreedSlot(cancelled: any): void {
    if (!this.waitListService || !cancelled.serviceId || !cancelled.professionalId) {
      return;
    }
    // A test booking never held a client's slot: no wait-list offer (O5).
    if (isTestBooking(cancelled)) return;
    // Read-only or blocked: whoever took the offer could not book.
    if (!takesBookings(cancelled.tenant)) return;
    const startsAt = salonInstant(
      cancelled.scheduledDate,
      cancelled.scheduledTime || "23:59",
      cancelled.tenant?.timezone || "Europe/Madrid",
    );
    if (startsAt.getTime() <= Date.now()) return;
    const time = clockOf(cancelled.scheduledTime ?? "", cancelled.tenant?.timezone || "Europe/Madrid");
    this.waitListService
      .onAppointmentCancelled({
        tenantId: cancelled.tenantId,
        serviceId: cancelled.serviceId,
        professionalId: cancelled.professionalId,
        date: cancelled.scheduledDate,
        time: cancelled.scheduledTime,
        locationId: cancelled.locationId ?? null,
        // Time off or a closure may be why it was cancelled: then the slot is
        // not free, and nobody on the wait list is offered it.
        slotBookable: (professionalId, locationId) =>
          this.freedSlotBookable(
            cancelled.tenantId,
            cancelled.scheduledDate,
            professionalId,
            cancelled.serviceId,
            time,
            Number(cancelled.duration) || 0,
            locationId,
          ),
      })
      .catch((err) =>
        this.logger.warn(
          `wait-list notification failed for cancelled appointment ${cancelled.id}: ${err.message}`,
        ),
      );
  }

  /**
   * Whether a freed slot can be booked again -- by `professionalId`, or with
   * null by anybody who offers the service -- with the booking pages' own
   * availability (getAvailableSlots: shifts, the salon's hours, time off,
   * closures, the rest of the agenda). An appointment that started off the
   * slot grid (10:10) counts as bookable when a free start falls inside the
   * time it held. The answer is then that start ("10:30"): it is the time to
   * offer, the booking page has no 10:10. True when the time itself (or, with
   * no time, some start of the day) is free.
   */
  async freedSlotBookable(
    tenantId: string,
    date: Date,
    professionalId: string | null,
    serviceId: string,
    time: string | null,
    heldMinutes: number,
    /** One of the salon's locations (multi-local): bookable there. */
    locationId?: string,
  ): Promise<boolean | string> {
    const who = professionalId ?? undefined;
    const slots: Array<{ time: string; isAvailable: boolean }> = locationId
      ? await this.getAvailableSlots(tenantId, date, who, serviceId, undefined, undefined, { locationId })
      : await this.getAvailableSlots(tenantId, date, who, serviceId);
    const start = time ? minutesOf(time) : null;
    if (start === null) return slots.some((s) => s.isAvailable);
    const exact = slots.find((s) => s.time === time);
    if (exact) return exact.isAvailable;
    const end = start + Math.max(heldMinutes, 1);
    const inside = slots.find((s) => {
      const m = minutesOf(s.time);
      return s.isAvailable && m !== null && m >= start && m < end;
    });
    return inside ? inside.time : false;
  }

  /**
   * Appointments the salon has not been paid for yet: payment pending or
   * failed, and a visit that is owed (not cancelled, not a no-show), from
   * today back unless a range is asked for. It used to return every
   * appointment, paid and future ones included, under "pending payment".
   */
  async findPendingPayment(
    user: any,
    filters: PendingPaymentFiltersDto,
  ) {
    const where: any = {
      tenantId: user.tenantId,
      // The wizard's test booking is nothing to collect (D27).
      isTest: false,
      paymentStatus: { in: [PaymentStatus.pending, PaymentStatus.failed] },
      status: { notIn: [AppointmentStatus.cancelled, AppointmentStatus.no_show] },
    };

    // Apply user role filtering
    if (user.role === "staff") {
      const own = await this.ownProfessionalId(user);

      // Unlinked staff account: nothing, not the whole salon (see findAll).
      if (!own) return [];
      // Their appointments and the visits where they do a service (findAll).
      Object.assign(where, staffAgendaWhere(own));
    }

    // Apply search query (client, the name booked in, or appointment ID).
    // It took the first client that matched, and with none it did not filter.
    const search = filters.searchQuery?.trim();
    if (search) {
      const clientIds = await clientIdsMatching(this.prisma as any, user.tenantId, search);
      where.AND = [
        ...(where.AND ?? []),
        {
          OR: [
            { clientId: { in: clientIds } },
            { bookedForName: { contains: search, mode: "insensitive" } },
            { id: search },
          ],
        },
      ];
    }

    // Apply date range filter. Without one: up to the end of today, the
    // visits that have already happened.
    where.scheduledDate = {
      lte: filters.dateTo
        ? new Date(filters.dateTo)
        : new Date(`${new Date().toISOString().slice(0, 10)}T23:59:59.999Z`),
    };
    if (filters.dateFrom) {
      where.scheduledDate.gte = new Date(filters.dateFrom);
    }

    // Apply status filter: one of the owed ones.
    if (filters.status) {
      if (
        !(Object.values(AppointmentStatus) as string[]).includes(filters.status) ||
        filters.status === AppointmentStatus.cancelled ||
        filters.status === AppointmentStatus.no_show
      ) {
        return [];
      }
      where.status = filters.status;
    }

    // Get appointments with payment info
    const appointments = await this.prisma.appointment.findMany({
      where,
      include: {
        client: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
          },
        },
        professional: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
          },
        },
        service: {
          select: {
            id: true,
            name: true,
            price: true,
            duration: true,
          },
        },
        payments: {
          select: {
            id: true,
            amount: true,
            status: true,
            type: true,
            isDeposit: true,
            createdAt: true,
          },
          orderBy: { createdAt: "desc" },
        },
      },
      orderBy: { scheduledDate: "asc" },
      take: AppointmentsService.FIND_ALL_MAX,
    });

    // Nothing left to pay (a free service, or paid in full without the
    // status being updated) is not pending.
    const basis = await this.chargeBasisOf(user.tenantId);
    return appointments
      .map((apt: any) => this.enrichAppointment(apt, basis))
      .filter((apt: any) => apt.amountDue > 0);
  }

  /**
   * `PATCH /appointments/:id/payment`: the owner or a manager correcting how
   * an appointment stands. The till records real payments itself (POST
   * /pos/checkout); this writes no payment, so it earns no points either --
   * LoyaltyService.settleAppointment counts payments, not this flag.
   */
  async updatePaymentStatus(
    user: any,
    id: string,
    data: UpdateAppointmentPaymentDto,
  ) {
    // The controller already says so; checked here too, since a staff
    // member used this to mark their own appointments paid for any amount.
    if (user?.role !== "owner" && user?.role !== "admin") {
      throw new ForbiddenException(t("appointment.error.paymentManagersOnly"));
    }
    const appointment = await this.findOne(user, id);

    // amountPaid is in cents of money (tax included), the unit of the
    // column. There is no tip field: nothing above what the visit costs
    // (its money total, appointment-charge.ts) is accepted.
    const total = appointment.chargeTotal ?? appointmentTotalCents(appointment);
    if (data.amountPaid > total) {
      const euros = (c: number) => `${(c / 100).toFixed(2).replace(".", ",")} €`;
      throw new BadRequestException(
        t("appointment.error.paidOverTotal", { paid: euros(data.amountPaid), total: euros(total) }),
      );
    }
    if (data.status === PaymentStatus.paid) assertVisitChargeable(appointment);

    const updatedAppointment = await this.prisma.appointment.update({
      where: { id, tenantId: user.tenantId },
      data: {
        paymentStatus: data.status,
        amountPaid: data.amountPaid,
        ...(data.paymentMethod ? { paymentMethod: data.paymentMethod } : {}),
        updatedAt: new Date(),
      },
      include: {
        client: true,
        professional: true,
        service: true,
        tenant: true,
      },
    });

    // Refunded: the points go back. Paid: points only from recorded
    // payments, once the visit is also completed.
    await this.loyaltyAfterStatus(updatedAppointment.tenantId, id);
    await this.commissionAfterChange(updatedAppointment.tenantId, id);

    return this.enrichAppointment(updatedAppointment, await this.chargeBasisOf(updatedAppointment.tenantId));
  }

  /**
   * Drag one service of a multi-service appointment in the calendar. See
   * visit-move.ts: by default the whole visit moves; owners and managers may
   * move just this service (a wait agreed with the client). Every service
   * that moves must fit its professional's agenda and hours, the client is
   * never in two services at once, and the appointment's own time,
   * reminders and notice to the client follow.
   */
  async moveVisitService(
    user: any,
    serviceRowId: string,
    input: {
      scope: MoveScope;
      minutesDelta: number;
      professionalId?: string;
      notifyClient?: boolean;
      allowOutsideHours?: boolean;
    },
  ) {
    const visit = await this.loadVisit(user, serviceRowId);
    const staffOwn = await this.staffVisitCheck(user, visit);
    if (staffOwn) {
      if (input.scope !== "visit") {
        throw new ForbiddenException(t("appointment.error.moveOneManagersOnly"));
      }
      if (input.professionalId && input.professionalId !== staffOwn) {
        throw new ForbiddenException(t("appointment.error.ownAgendaOnly"));
      }
    }
    // A professional of this salon: a row that only waits (a colour setting) is
    // not checked against anyone's agenda, so nothing else would notice another
    // salon's id here.
    if (input.professionalId) {
      const target = await this.prisma.professional.findFirst({
        where: { id: input.professionalId, tenantId: user.tenantId },
        select: { id: true },
      });
      if (!target) throw new NotFoundException(t("appointment.error.professionalNotFound"));
    }
    const dragged = visit.services.find((s) => s.id === serviceRowId);
    if (!dragged) throw new NotFoundException(t("appointment.error.serviceNotInVisit"));
    const newStart = new Date(dragged.start.getTime() + input.minutesDelta * 60_000);
    const after = planVisitMove(visit.services, serviceRowId, newStart, input.scope, input.professionalId);
    return this.applyVisit(
      user,
      visit,
      after,
      new Map(),
      input.notifyClient === true,
      mayForceHours(user, input.allowOutsideHours),
    );
  }

  /**
   * The timing editor in the appointment card: one service gets a new start
   * and end, the serial ones after it follow. Same checks as a move. It used
   * to save the appointment's time as an ISO date ("2026-11-02T09:00:00Z")
   * instead of the salon's clock, and checked nothing.
   */
  async retimeVisitService(user: any, serviceRowId: string, start: Date, end: Date) {
    if (!(end > start)) throw new BadRequestException(t("appointment.error.endAfterStart"));
    const visit = await this.loadVisit(user, serviceRowId);
    await this.staffVisitCheck(user, visit);
    return this.applyVisit(user, visit, planRetime(visit.services, serviceRowId, start, end));
  }

  private async loadVisit(user: any, serviceRowId: string) {
    const row = await this.prisma.appointmentService.findUnique({
      where: { id: serviceRowId, appointment: { tenantId: user.tenantId } },
      select: { appointmentId: true },
    });
    if (!row) throw new NotFoundException(t("appointment.error.serviceNotFound"));
    return this.loadVisitOf(user, row.appointmentId);
  }

  /**
   * A visit as visit-move.ts models it: where each of its live services sits
   * (cancelled ones are no longer part of it). `rows` are all its rows, in
   * order; `processing` the ones during which nobody is busy.
   */
  private async loadVisitOf(user: any, appointmentId: string) {
    const appointment = await this.prisma.appointment.findFirst({
      where: { id: appointmentId, tenantId: user.tenantId },
      include: {
        tenant: { select: { timezone: true } },
        services: {
          orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
          include: { service: { select: { name: true, duration: true, price: true, bufferTime: true } } },
        },
      },
    });
    if (!appointment) throw new NotFoundException(t("appointment.error.appointmentNotFound"));
    const timeZone = (appointment as any).tenant?.timezone || "Europe/Madrid";
    const rows = (appointment as any).services as any[];
    // Each service's cleanup time, for the one the visit ends with (applyVisit).
    const cleanup = new Map<string, number>(rows.map((r) => [r.id, cleanupMinutesOf(r.service)]));
    const start = salonInstant(
      appointment.scheduledDate,
      clockOf(appointment.scheduledTime, timeZone) ?? appointment.scheduledTime,
      timeZone,
    );
    const services = visitSchedule(start, appointment.professionalId, rows);
    const names = new Map<string, string>(rows.map((r) => [r.id, r.service?.name ?? t("appointment.error.otherService")]));
    const processing = new Set<string>(rows.filter((r) => freesProfessional(r)).map((r) => r.id));
    return { appointment, timeZone, start, services, rows, names, processing, cleanup };
  }

  /**
   * A professional changes a visit only when every service in it is theirs:
   * otherwise they would move colleagues' agendas. Returns their professional
   * id (null for owners and managers, who may).
   */
  private async staffVisitCheck(user: any, visit: { services: VisitService[] }): Promise<string | null> {
    if (user.role !== "staff") return null;
    const own = await this.prisma.professional.findFirst({
      where: { userId: user.id, tenantId: user.tenantId },
      select: { id: true },
    });
    if (!own) throw new NotFoundException(t("appointment.error.noPermissionEdit"));
    if (!visit.services.every((s) => s.professionalId === own.id)) {
      throw new ForbiddenException(
        t("appointment.error.sharedMove"),
      );
    }
    return own.id;
  }

  /**
   * Reorder the services of a visit (the drawer's drag-and-drop). The visit
   * is laid out again from its start in the new order (layoutVisit) and goes
   * through the same checks and writes as a move. It used to write the
   * first row's ISO instant into the appointment's "HH:MM" time, and checked
   * nothing.
   *
   * Each item names a row by its id or, as the drawer sends it, by its
   * service; rows of the same service are taken in their current order.
   */
  async reorderVisitServices(
    user: any,
    appointmentId: string,
    serviceOrders: Array<{ serviceId: string; order: number }>,
  ) {
    if (!Array.isArray(serviceOrders)) throw new BadRequestException(t("appointment.error.serviceListInvalid"));
    const visit = await this.loadVisitOf(user, appointmentId);
    await this.staffVisitCheck(user, visit);
    if (visit.rows.length === 0) throw new BadRequestException(t("appointment.error.noServicesToOrder"));

    const taken = new Set<string>();
    const ordered: any[] = [];
    for (const item of [...serviceOrders].sort((a, b) => Number(a?.order) - Number(b?.order))) {
      const row =
        visit.rows.find((r) => !taken.has(r.id) && r.id === item?.serviceId) ??
        visit.rows.find((r) => !taken.has(r.id) && r.serviceId === item?.serviceId);
      if (!row) throw new BadRequestException(t("appointment.error.serviceNotInAppointment", { service: String(item?.serviceId) }));
      taken.add(row.id);
      ordered.push(row);
    }
    if (ordered.length !== visit.rows.length) {
      throw new BadRequestException(t("appointment.error.servicesMissingInOrder"));
    }

    const byId = new Map(visit.services.map((s) => [s.id, s]));
    const live = ordered.map((r) => byId.get(r.id)).filter((s): s is VisitService => !!s);
    const after = layoutVisit(visitSpan(visit.services).start, live);
    const rowData = new Map<string, Record<string, unknown>>();
    ordered.forEach((r, order) => {
      if (r.order !== order) rowData.set(r.id, { order });
    });
    return this.applyVisit(user, visit, after, rowData);
  }

  /**
   * Switch one service of a visit between serial and parallel. The visit is
   * laid out again from its start (serial services one after another,
   * parallel ones alongside), through the same checks as a move. It used to
   * write an ISO instant into the appointment's "HH:MM" time.
   */
  async setVisitServiceMode(user: any, serviceRowId: string, isParallel: boolean) {
    if (typeof isParallel !== "boolean") throw new BadRequestException(t("appointment.error.isParallelBoolean"));
    const visit = await this.loadVisit(user, serviceRowId);
    await this.staffVisitCheck(user, visit);
    const row = visit.rows.find((r) => r.id === serviceRowId);
    if (!row) throw new NotFoundException(t("appointment.error.serviceNotInVisit"));
    if (!!row.isParallel === isParallel) return { appointmentId: visit.appointment.id, moved: 0 };
    const toggled = visit.services.map((s) => (s.id === serviceRowId ? { ...s, isParallel } : s));
    const after = layoutVisit(visitSpan(visit.services).start, toggled);
    return this.applyVisit(user, visit, after, new Map([[serviceRowId, { isParallel }]]));
  }

  /**
   * Move a whole appointment to a new day and time on the salon's clock,
   * through the panel's own checks: who may (findOne, staffVisitCheck),
   * whether its status allows it, and the reschedule check for every
   * professional in it. For callers that are not the drag or the form (the
   * copilot's reschedule_appointment, which wrote the date and time
   * straight into the row and checked nothing).
   */
  async rescheduleVisit(user: any, appointmentId: string, day: string, time: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || minutesOf(time) === null) {
      throw new BadRequestException(t("appointment.error.dateTimeInvalid"));
    }
    const appointment = await this.findOne(user, appointmentId);
    this.assertMovable(appointment.status, false);
    const visit = await this.loadVisitOf(user, appointmentId);
    if (visit.services.length === 0) {
      return this.update(user, appointmentId, { scheduledDate: day, scheduledTime: time } as UpdateAppointmentDto);
    }
    await this.staffVisitCheck(user, visit);
    const delta = salonInstant(day, time, visit.timeZone).getTime() - visitSpan(visit.services).start.getTime();
    const after = visit.services.map((s) => ({
      ...s,
      start: new Date(s.start.getTime() + delta),
      end: new Date(s.end.getTime() + delta),
    }));
    return this.applyVisit(user, visit, after);
  }

  /**
   * Only a visit still to happen is moved: not one done, cancelled or
   * missed. One under way may have its services adjusted (the timing
   * editor), but is not moved to another time as a whole.
   */
  private assertMovable(status: string, startedMayChange = true) {
    if (
      status === AppointmentStatus.completed ||
      status === AppointmentStatus.cancelled ||
      status === AppointmentStatus.no_show ||
      (!startedMayChange && status === AppointmentStatus.in_progress)
    ) {
      const word: Record<string, string> = {
        completed: t("appointment.status.completed"),
        cancelled: t("appointment.status.cancelled"),
        no_show: t("appointment.status.no_show"),
        in_progress: t("appointment.status.in_progress"),
      };
      throw new ConflictException(t("appointment.error.notMovable", { status: String(word[status]) }));
    }
  }

  private async applyVisit(
    user: any,
    visit: {
      appointment: any;
      timeZone: string;
      services: VisitService[];
      names: Map<string, string>;
      processing?: Set<string>;
      /** Each row's cleanup time (loadVisitOf). */
      cleanup?: Map<string, number>;
    },
    after: VisitService[],
    /** Further columns per row (order, mode), written with the times. */
    rowData: Map<string, Record<string, unknown>> = new Map(),
    /** Passed to somebody else at the same time: tell her. */
    notifyClient = false,
    /** An owner or manager confirmed it outside the hours (mayForceHours). */
    allowOutsideHours = false,
  ) {
    const { appointment, timeZone } = visit;
    const changed = changedServices(visit.services, after);
    if (changed.length === 0 && rowData.size === 0) return { appointmentId: appointment.id, moved: 0 };
    this.assertMovable(appointment.status);

    // She may wait between services if the salon chose to; she cannot be in two.
    const clash = clientDoubleBooked(after);
    if (clash && !clientDoubleBooked(visit.services)) {
      throw new ConflictException(
        t("appointment.error.clientDoubleBooked", {
          first: String(visit.names.get(clash[0].id)),
          second: String(visit.names.get(clash[1].id)),
        }),
      );
    }
    // The cleanup after the visit, on the service it now ends with.
    const cleanup = plannedCleanup(
      after,
      after.map((s) => ({
        type: visit.processing?.has(s.id) ? "processing" : null,
        service: { bufferTime: visit.cleanup?.get(s.id) ?? 0 },
      })),
    );
    const cleanupId = cleanup.index === -1 ? null : after[cleanup.index].id;
    // Checked inside the write's transaction, under the booking lock of each
    // day involved (lockBookingDays), as online bookings are: checked first
    // and written after, a drag and an online booking could both pass.
    const checks = changed
      // While a colour sets, its professional is free: nothing to check.
      .filter((s) => !visit.processing?.has(s.id))
      .map((s) => {
        const { day, time } = salonDayAndTime(s.start, timeZone);
        return {
          tenantId: user.tenantId,
          appointmentId: appointment.id,
          professionalId: s.professionalId,
          day,
          time,
          durationMinutes: Math.round((s.end.getTime() - s.start.getTime()) / 60_000),
          cleanupMinutes: s.id === cleanupId ? cleanup.minutes : 0,
        };
      });

    // The appointment's own time and length: from its first to its last
    // service, plus what it held beyond them (add-ons).
    const span = visitSpan(after);
    const before = visitSpan(visit.services);
    const beyond = Math.max(
      0,
      (Number(appointment.duration) || 0) - Math.round((before.end.getTime() - before.start.getTime()) / 60_000),
    );
    const { day, time } = salonDayAndTime(span.start, timeZone);
    const duration = Math.round((span.end.getTime() - span.start.getTime()) / 60_000) + beyond;
    const oldDate = appointment.scheduledDate;
    const oldTime = appointment.scheduledTime;
    const startChanged = !appointment.startTime || new Date(appointment.startTime).getTime() !== span.start.getTime();

    const updated = await this.prisma.$transaction(async (tx: any) => {
      if (checks.length > 0) {
        await this.lockBookingDays(tx, user.tenantId, [
          new Date(oldDate).toISOString().slice(0, 10),
          ...checks.map((c) => c.day),
        ]);
        for (const check of checks) await assertCanReschedule(tx, check, undefined, { allowOutsideHours });
      }
      const changedIds = new Set(changed.map((s) => s.id));
      for (const s of after) {
        const extra = rowData.get(s.id);
        if (!changedIds.has(s.id) && !extra) continue;
        await tx.appointmentService.update({
          where: { id: s.id, appointmentId: appointment.id, appointment: { tenantId: user.tenantId } },
          data: {
            ...(changedIds.has(s.id)
              ? { scheduledStart: s.start, scheduledEnd: s.end, professionalId: s.professionalId }
              : {}),
            ...(extra ?? {}),
          },
        });
      }
      // Rows outside the schedule (cancelled ones) may still take a new order.
      for (const [id, extra] of rowData) {
        if (after.some((s) => s.id === id)) continue;
        await tx.appointmentService.update({
          where: { id, appointmentId: appointment.id, appointment: { tenantId: user.tenantId } },
          data: extra,
        });
      }
      return tx.appointment.update({
        where: { id: appointment.id, tenantId: user.tenantId },
        data: {
          scheduledDate: new Date(`${day}T00:00:00.000Z`),
          scheduledTime: time,
          duration,
          endTime: this.calculateEndTime(time, duration),
          ...(startChanged
            ? { startTime: span.start, reminder24hSent: false, reminder1hSent: false, reminder24hAttempts: 0, reminder1hAttempts: 0 }
            : {}),
        },
        include: { client: true, professional: true, service: true, tenant: true },
      });
    });

    const dayOf = (d: Date | string) => (typeof d === "string" ? d.slice(0, 10) : new Date(d).toISOString().slice(0, 10));
    if (dayOf(oldDate) !== day || oldTime !== time) {
      await this.sendAppointmentRescheduledNotifications(updated, oldDate, oldTime);
      this.pushTeam("rescheduled", updated, user?.id, { oldDate, oldTime });
    } else if (notifyClient) {
      const clientNotice = await this.tellClientOfNewProfessional(user.tenantId, appointment.id, appointment);
      if (clientNotice) {
        return { appointmentId: appointment.id, moved: changed.length, scheduledDate: day, scheduledTime: time, duration, clientNotice };
      }
    }
    return { appointmentId: appointment.id, moved: changed.length, scheduledDate: day, scheduledTime: time, duration };
  }

  /**
   * Hard delete, only for an appointment that is not history yet: completed,
   * paid or invoiced ones are refused with a 409 that says to cancel instead.
   * See appointment-delete.ts.
   */
  async remove(user: any, id: string) {
    const appointment = await this.findOne(user, id);
    const blocker = await appointmentDeleteBlocker(this.prisma, appointment);
    if (blocker) throw new ConflictException(blocker);
    try {
      await deleteAppointmentRow(this.prisma, id);
    } catch (error) {
      // A payment recorded between the check and the delete.
      if (isForeignKeyViolation(error)) {
        throw new ConflictException(
          t("appointment.reason.deleteHasPayments"),
        );
      }
      throw error;
    }
  }

  async getAppointmentActivity(user: any, appointmentId: string) {
    // Validar que el usuario tenga acceso a esta cita
    await this.findOne(user, appointmentId);

    return this.prisma.appointmentActivity.findMany({
      where: { appointmentId, appointment: { tenantId: user.tenantId } },
      orderBy: { createdAt: "desc" },
    });
  }

  /**
   * Every service, professional and client an edit points at is this
   * salon's. The tenant filter guards queries, not the ids written into a
   * row, so an id from another salon would link its record to this
   * appointment (and return it in the response).
   */
  async assertSalonRecords(
    tenantId: string,
    refs: {
      serviceIds?: Array<string | null | undefined>;
      professionalIds?: Array<string | null | undefined>;
      clientIds?: Array<string | null | undefined>;
    },
  ): Promise<void> {
    const unique = (ids?: Array<string | null | undefined>) =>
      [...new Set((ids ?? []).filter((id): id is string => !!id))];
    const checks: Array<[string[], (ids: string[]) => Promise<number>]> = [
      [unique(refs.serviceIds), (ids) => this.prisma.service.count({ where: { tenantId, id: { in: ids } } })],
      [unique(refs.professionalIds), (ids) => this.prisma.professional.count({ where: { tenantId, id: { in: ids } } })],
      [unique(refs.clientIds), (ids) => this.prisma.client.count({ where: { tenantId, id: { in: ids } } })],
    ];
    for (const [ids, count] of checks) {
      if (ids.length > 0 && (await count(ids)) !== ids.length) {
        throw new NotFoundException(t("appointment.error.notOfSalon"));
      }
    }
  }

  /**
   * "HH:MM" plus minutes, saturating at 23:59 (see endClock). It used to go
   * through the server's local clock and wrap: 23:30 + 60 min gave 00:30.
   */
  private calculateEndTime(startTime: string, durationMinutes: number): string {
    return endClock(startTime, durationMinutes);
  }

  async getAvailableSlots(
    tenantId: string,
    date: Date,
    professionalId?: string,
    serviceId?: string,
    duration: number = 60,
    professionalIds?: string[],
    /**
     * onlineWindow: keep only slots a client may book online -- inside the
     * service's minAdvanceBooking/maxAdvanceBooking and not in the past.
     * Applied here, with the tenant and service rows this method already
     * loads, rather than by a second pass that read them again.
     */
    opts: {
      onlineWindow?: boolean;
      /**
       * One of the salon's locations (multi-local): only the professionals
       * who work there. A named professional who does not has no slots there.
       * Their agenda is still checked across every location: one person is
       * never booked twice at once.
       */
      locationId?: string;
      /**
       * The booking widget's "any professional" (no professional named): only
       * the professionals the widget offers, the same candidates the booking
       * then picks from (findFreeProfessional). Without it a colleague who is
       * not on the widget made a time look free, and the booking refused it.
       */
      widgetInstanceId?: string;
      /** The booking's transaction, when it holds the day's lock (inBookingTransaction). */
      db?: any;
      /**
       * An appointment being moved: its own time does not count as taken, and
       * it needs the length it was booked with, not the service's of today.
       */
      moving?: { appointmentId: string; durationMinutes: number };
    } = {},
  ) {
    const db = opts.db ?? this.prisma;
    // Get the tenant's working hours and timezone
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
    });

    if (!tenant) {
      throw new NotFoundException("Tenant not found");
    }

    // Determine which professionals to check
    const professionalsToCheck =
      professionalIds && professionalIds.length > 0
        ? professionalIds
        : professionalId
          ? [professionalId]
          : [];

    // Validate all professionals exist, and keep their rows: their
    // workingHours decide which slots are real. This used to count them and
    // throw the rows away, which is why availability ignored the one place
    // the schedule is actually stored.
    const professionalRows =
      professionalsToCheck.length > 0
        ? await db.professional.findMany({
            where: {
              id: { in: professionalsToCheck },
              tenantId,
            },
          })
        : [];

    if (professionalRows.length !== professionalsToCheck.length) {
      throw new NotFoundException("One or more professionals not found");
    }

    const here = opts.locationId ? await professionalsAt(db, tenantId, opts.locationId) : null;
    if (here && professionalsToCheck.some((id) => !here.has(id))) return [];
    // The widget's professionals (none listed: the whole team), only for
    // "any professional". Never another salon's widget.
    let widgetOnly: Set<string> | null = null;
    if (opts.widgetInstanceId && professionalsToCheck.length === 0) {
      const widget = await db.widgetInstance.findFirst({
        where: { id: opts.widgetInstanceId, tenantId },
        select: { professionals: true },
      });
      if (!widget) throw new NotFoundException(t("appointment.error.widgetNotFound"));
      if ((widget.professionals ?? []).length > 0) widgetOnly = new Set(widget.professionals);
    }

    // "Any professional" still has to obey somebody's shift.
    //
    // The first version of this check only ran when a professional was named,
    // which is what the public booking page always does. The virtual
    // receptionist's check_availability tool does not name one, so it fell
    // through to a window of 09:00-20:00 and offered a Tuesday at 19:30 on a
    // salon whose only professional leaves at 19:00.
    // Only professionals who offer the service count -- the same rule
    // findFreeProfessional applies when it assigns one. Counting everyone
    // offered 16:30 for a massage because a hairdresser was free, and the
    // booking then found nobody to give it to. As there, a service no
    // professional is linked to falls back to everyone active.
    const activeRows =
      professionalsToCheck.length === 0
        ? await db.professional.findMany({
            where: { tenantId, isActive: true },
            include: { services: { select: { serviceId: true } } },
          })
        : [];
    const offeringRows = serviceId
      ? activeRows.filter((p: any) => (p.services ?? []).some((s: any) => s.serviceId === serviceId))
      : [];
    // Who offers the service is decided salon-wide; a location then narrows
    // it to who works there -- and nobody there means nothing to offer, not
    // "no professionals recorded".
    // The widget's list narrows it the same way.
    const anyProfessionalRows = (offeringRows.length > 0 ? offeringRows : activeRows).filter(
      (p: { id: string }) => (!here || here.has(p.id)) && (!widgetOnly || widgetOnly.has(p.id)),
    );
    // Nobody active (a new salon between its first service and its first
    // professional, or a team all switched off), or nobody at that location
    // or on that widget: no slot, rather than a day of free times every
    // booking then refuses (audit 7 N11).
    if (professionalsToCheck.length === 0 && anyProfessionalRows.length === 0) return [];

    // Get the service duration if specified
    let serviceDuration = duration;
    // The cleanup after it ("tiempo de limpieza", Service.bufferTime): the
    // professional stays busy that long after the service, so it may not run
    // into their next appointment. Not part of the hours: the service has to
    // end by closing time, the cleanup may run past it.
    let serviceCleanup = 0;
    let serviceRow: {
      isActive: boolean;
      isOnlineBookable: boolean;
      minAdvanceBooking: number | null;
      maxAdvanceBooking: number | null;
    } | null = null;
    if (serviceId) {
      const service = await db.service.findFirst({
        where: { id: serviceId, tenantId },
      });

      if (!service) {
        throw new NotFoundException("Service not found");
      }

      serviceDuration = opts.moving?.durationMinutes || service.duration;
      serviceCleanup = cleanupMinutesOf(service);
      serviceRow = service as any;
    }

    const dateString = date.toISOString().split('T')[0];

    // Time off and closures (time-off-rules.ts). A day the whole salon is
    // closed has nothing to offer, whoever is asked for; otherwise each
    // professional's shifts lose their own blocks and the salon's partial
    // closures, and a professional away all day has no shifts left.
    // At a location: its own closures and the general ones (multi-local).
    const timeOff = await timeOffBetween(db, tenantId, dateString, dateString, {
      locationId: opts.locationId,
    });
    if (salonClosedOn(timeOff, dateString)) return [];
    // The salon's own hours that weekday (working-hours.ts salonWindowsFor):
    // none recorded imposes nothing, a weekday without hours is closed --
    // whoever has a shift then -- and otherwise a professional is bookable
    // only where their shifts and the salon's hours meet (bookableWindows).
    // An owner can still book outside them from the panel (assertCanBook).
    const salonHours = salonWindowsFor(tenant.openingHours, date);
    if (salonHours && salonHours.length === 0) return [];
    const salonBlocked = dayBlocks(timeOff, dateString, null);
    // Before their start date or after their last day they have no windows.
    type TeamRow = { id: string; workingHours?: unknown; hireDate?: Date | null; terminationDate?: Date | null };
    const windowsOf = (p: TeamRow) =>
      notInTeam(p, dateString)
        ? []
        : availableWindows(
            bookableWindows(workingWindowsFor(p.workingHours, date), salonHours),
            dayBlocks(timeOff, dateString, p.id),
          );
    const relevantRows: TeamRow[] =
      professionalsToCheck.length > 0 ? professionalRows : anyProfessionalRows;
    const windowsById = new Map(relevantRows.map((p) => [p.id, windowsOf(p)]));

    // Candidate slots: the salon's hours that day, from its first opening to
    // its last closing (09:00–20:00 when it set none) every
    // Tenant.bookingSlotMinutes (half an hour unless the salon chose another
    // step in its general settings) --
    // previously hardcoded 9:00–18:00, which made the suggestion engine miss
    // every appointment past 17:30 -- plus every stretch the professionals
    // asked about can be booked in: a shift from 20:00 to 22:00, or the 10:15
    // start of one, is a candidate too (candidateStarts).
    const base: ShiftWindow = salonHours
      ? { startMinutes: salonHours[0].startMinutes, endMinutes: salonHours[salonHours.length - 1].endMinutes }
      : DEFAULT_SLOT_GRID;
    const salonOpen = salonHours ?? [base];
    const stretches: ShiftWindow[] = relevantRows.length
      ? relevantRows.flatMap((p) => {
          if (notInTeam(p, dateString)) return [];
          // No schedule recorded at all (neither theirs nor the salon's):
          // the default hours bound the grid, and a block ending inside them
          // starts a slot.
          if (bookableWindows(workingWindowsFor(p.workingHours, date), salonHours) === undefined) {
            return subtractWindows([base], dayBlocks(timeOff, dateString, p.id).windows);
          }
          return windowsById.get(p.id) ?? [];
        })
      : subtractWindows(salonOpen, salonBlocked.windows);
    const timeSlots = candidateStarts(base, stretches, bookingSlotStep(tenant.bookingSlotMinutes)).map(
      (m) => ({ time: clockOfMinutes(m) }),
    );

    // Get existing appointments for the date and professionals
    // Use date range to avoid timezone issues with date comparison
    const startOfDay = new Date(dateString + 'T00:00:00.000Z');
    const endOfDay = new Date(dateString + 'T23:59:59.999Z');

    // With their service rows: a multi-service visit keeps each of its
    // professionals busy during their own services, not its main one for
    // its first service (visit-totals.ts).
    const existingAppointments = await db.appointment.findMany({
      where: {
        tenantId,
        ...(opts.moving ? { id: { not: opts.moving.appointmentId } } : {}),
        scheduledDate: {
          gte: startOfDay,
          lte: endOfDay,
        },
        ...(professionalsToCheck.length > 0
          ? {
              OR: [
                { professionalId: { in: professionalsToCheck } },
                { services: { some: { professionalId: { in: professionalsToCheck } } } },
              ],
            }
          : {}),
        status: { not: AppointmentStatus.cancelled },
      },
      // The service's cleanup time too: the agenda is busy for it after each
      // visit (appointmentBusyBlocks).
      include: {
        service: { select: { bufferTime: true } },
        services: { select: VISIT_ROW_SELECT, orderBy: VISIT_ROW_ORDER },
      },
    });
    const salonTimeZone = (tenant as any).timezone || "Europe/Madrid";
    const busy: BusyBlock[] = (existingAppointments as any[]).flatMap((apt) =>
      appointmentBusyBlocks(apt, salonTimeZone, dateString),
    );

    // Filter out unavailable slots
    const availableSlots = timeSlots.map((slot) => {
      // For multi-professional, check if ALL professionals are available at this slot
      let isAvailable = true;

      if (professionalsToCheck.length > 0) {
        // Check each professional's availability
        for (const profId of professionalsToCheck) {
          // Outside this professional's shift the slot is not bookable, no
          // matter how empty the calendar looks. A missing schedule imposes no
          // limit, so salons that never filled it in keep working.
          // With a split day the service has to fit inside one shift: 13:30
          // for an hour runs into the lunch gap of a 10:00–14:00 morning.
          // Time off is already out of these windows (windowsOf).
          const shifts = windowsById.get(profId);
          const slotMinutes = minutesOf(slot.time);

          if (shifts && shifts.length === 0) {
            // Has a schedule and does not work this weekday, or is away all day.
            isAvailable = false;
            break;
          }
          if (
            shifts &&
            slotMinutes !== null &&
            !fitsInShifts(slotMinutes, serviceDuration, shifts)
          ) {
            isAvailable = false;
            break;
          }

          const hasConflict =
            slotMinutes !== null &&
            busy.some(
              (block) =>
                block.professionalId === profId &&
                clashesWithBlock(block, slotMinutes, serviceDuration, serviceCleanup),
            );

          if (hasConflict) {
            isAvailable = false;
            break;
          }
        }
      } else {
        // No professional named: the slot is bookable when AT LEAST ONE of
        // the tenant's professionals is both on shift and free for it. Asking
        // only "is anybody busy" answered a different question, and answered
        // it wrongly — it offered hours nobody works.
        const slotMinutes = minutesOf(slot.time);
        const overlaps = (block: BusyBlock) =>
          slotMinutes !== null && clashesWithBlock(block, slotMinutes, serviceDuration, serviceCleanup);

        if (anyProfessionalRows.length === 0) {
          // No professionals recorded at all: impose no shift limit, and the
          // salon is free when nothing overlaps -- inside its hours when it
          // set them, and not while it is closed.
          const open = availableWindows(salonHours, salonBlocked);
          isAvailable =
            (!open || (slotMinutes !== null && fitsInShifts(slotMinutes, serviceDuration, open))) &&
            !busy.some(overlaps);
        } else {
          // Somebody who is on shift for the whole slot AND has nothing of
          // their own overlapping it. This used to ask "is anyone on shift"
          // and then "does ANY appointment overlap" -- so one stylist's 11:00
          // took 10:30 away from the four who were free.
          isAvailable = anyProfessionalRows.some((p) => {
            const shifts = windowsById.get(p.id);
            if (
              shifts &&
              !(slotMinutes !== null && fitsInShifts(slotMinutes, serviceDuration, shifts))
            ) {
              return false;
            }
            return !busy.some((block) => block.professionalId === p.id && overlaps(block));
          });
        }
      }

      return {
        time: slot.time,
        isAvailable,
        professionalId:
          professionalsToCheck.length === 1
            ? professionalsToCheck[0]
            : undefined,
        professionalIds:
          professionalsToCheck.length > 1 ? professionalsToCheck : undefined,
        serviceId,
      };
    });

    const free = availableSlots.filter((slot) => slot.isAvailable);
    if (!opts.onlineWindow) return free;

    // Nothing a booking from outside the salon would refuse
    // (assertBookableOnline): a service it does not offer online, or a named
    // professional who no longer works there.
    if (serviceRow && (serviceRow.isActive === false || serviceRow.isOnlineBookable === false)) return [];
    if (professionalRows.some((p: any) => p.isActive === false)) return [];
    // Nor a named professional who does not perform the service: the
    // booking would be refused (assertBookableOnline).
    if (professionalId && serviceId && !(await this.offersService(tenantId, professionalId, serviceId, db))) {
      return [];
    }
    const window = {
      timeZone: (tenant as any).timezone || "Europe/Madrid",
      minHours: serviceRow?.minAdvanceBooking ?? 0,
      maxHours: serviceRow ? (serviceRow.maxAdvanceBooking ?? 30) * 24 : Infinity,
    };
    const now = Date.now();
    return free.filter((slot) => this.fitsOnlineWindow(dateString, slot.time, window, now) === "ok");
  }

  /**
   * The locations the panel books at and filters the agenda by
   * (multi-local; client-locations.ts): none unless the salon has two or
   * more with someone to book, and where each active professional works.
   */
  async bookingLocations(tenantId: string): Promise<{
    locations: Array<{ id: string; name: string; slug: string; address: string; phone: string | null }>;
    professionals: Array<{ id: string; locationIds: string[]; primaryLocationId: string | null }>;
  }> {
    const { locations, links } = await clientLocations(this.prisma as any, tenantId, this.featureFlags);
    if (locations.length === 0) return { locations: [], professionals: [] };
    const ids = [...new Set(links.map((l) => l.professionalId))];
    return {
      locations: locations.map((l) => ({
        id: l.id,
        name: l.name,
        slug: l.slug,
        address: formatLocationAddress(l),
        phone: l.phone,
      })),
      professionals: ids.map((id) => ({ id, ...professionalLocationsOf(id, locations, links) })),
    };
  }

  /**
   * Where the appointment is, for the client's emails: its location's name
   * and address (and phone) when the salon has two or more open locations
   * (client-locations.ts, bookingPlace). Otherwise -- almost every salon --
   * the salon's own address and phone: the email used to give neither, and
   * told her "avísanos cuanto antes" with no number to call. A location
   * without them falls back to the salon's too. Never fails an email.
   */
  private async emailPlace(
    appointment: any,
  ): Promise<{ locationName?: string; salonAddress?: string; salonPhone?: string; salonEmail?: string }> {
    // Replies to the email go to the salon (email.service salonSender).
    const salonEmail = (await this.salonEmailSettings(appointment)).email;
    const withEmail = <T extends object>(o: T) => (salonEmail ? { ...o, salonEmail } : o);
    try {
      const place = await bookingPlace(this.prisma as any, appointment?.tenantId, appointment?.locationId);
      // Only what the location lacks is asked of the salon.
      const salon =
        place?.address && place?.phone ? { address: "", phone: "" } : await this.salonContactOrNone(appointment);
      const address = place?.address || salon.address;
      const phone = place?.phone || salon.phone;
      return withEmail({
        ...(place ? { locationName: place.name } : {}),
        ...(address ? { salonAddress: address } : {}),
        ...(phone ? { salonPhone: phone } : {}),
      });
    } catch (err) {
      this.logger.warn(`Location for the email not read: ${(err as Error).message}`);
      return withEmail({});
    }
  }

  /**
   * The salon's contact email and its online cancellation rule, from the
   * appointment's tenant row or the database. Never fails an email.
   */
  private async salonEmailSettings(
    appointment: any,
  ): Promise<{ email: string; minCancelHours: number | null; cancellationPolicy: string }> {
    const none = { email: "", minCancelHours: null, cancellationPolicy: "" };
    try {
      const t = appointment?.tenant;
      const tenant =
        t && "email" in t && "minCancelHours" in t
          ? t
          : appointment?.tenantId
            ? await this.prisma.tenant.findUnique({
                where: { id: appointment.tenantId },
                select: { email: true, minCancelHours: true, cancellationPolicy: true },
              })
            : null;
      if (!tenant) return none;
      return {
        email: (tenant.email ?? "").trim(),
        minCancelHours: typeof tenant.minCancelHours === "number" ? tenant.minCancelHours : null,
        cancellationPolicy: (tenant.cancellationPolicy ?? "").trim(),
      };
    } catch (err) {
      this.logger.warn(`Salon email settings not read: ${(err as Error).message}`);
      return none;
    }
  }

  /**
   * The confirmation tells a client who can cancel online until when, if the
   * salon wrote no policy of its own (audit 7 N15). Booked too near for that,
   * the link only works for some minutes: it says until what time, always.
   */
  private async cancelDeadlineForEmail(appointment: any): Promise<{ minCancelHours?: number; cancelUntil?: string }> {
    const until = onlineCancelTimes(appointment).graceUntil;
    if (until) return { cancelUntil: clockOf(until.toISOString(), appointment.tenant?.timezone || DEFAULT_SALON_TIMEZONE) ?? undefined };
    const settings = await this.salonEmailSettings(appointment);
    return !settings.cancellationPolicy && settings.minCancelHours !== null
      ? { minCancelHours: settings.minCancelHours }
      : {};
  }

  /** The calendar links of the confirmation and change emails. */
  private async calendarForEmail(appointment: any): Promise<{ calendar?: CalendarLinks }> {
    const calendar = await this.calendarFor(appointment);
    return calendar ? { calendar } : {};
  }

  /** The salon's own address ("Calle Mayor 1, 28013 Madrid") and phone, from the appointment's tenant row or the database. */
  private async salonContact(appointment: any): Promise<{ address: string; phone: string }> {
    const has = (t: any) => t && ("street" in t || "phone" in t);
    const tenant = has(appointment?.tenant)
      ? appointment.tenant
      : appointment?.tenantId
        ? await this.prisma.tenant.findUnique({
            where: { id: appointment.tenantId },
            select: { street: true, city: true, state: true, postalCode: true, phone: true },
          })
        : null;
    if (!tenant) return { address: "", phone: "" };
    return { address: formatLocationAddress(tenant), phone: (tenant.phone ?? "").trim() };
  }

  /** salonContact, or nothing when it cannot be read: never fails an email. */
  private async salonContactOrNone(appointment: any): Promise<{ address: string; phone: string }> {
    try {
      return await this.salonContact(appointment);
    } catch (err) {
      this.logger.warn(`Salon address for the email not read: ${(err as Error).message}`);
      return { address: "", phone: "" };
    }
  }

  /**
   * Send notifications when an appointment is created
   * Notifies: Client, Professional, Admin
   */
  private async sendAppointmentCreatedNotifications(
    appointment: any,
    opts: { publicBooking?: boolean } = {},
  ): Promise<{ emailSent: boolean; smsSent: boolean }> {
    // The services as booked, not as the catalog has them today.
    appointment = await this.forNotice(appointment);
    // The onboarding test booking tells nobody anything (O5, D27).
    if (isTestBooking(appointment)) return { emailSent: false, smsSent: false };
    // Whether the client's confirmation email and SMS actually went out. The
    // chat receptionist said "te hemos enviado la confirmación" either way.
    let emailSent = false;
    let smsSent = false;
    try {
      this.logger.log(
        `Sending appointment created notifications for appointment ${appointment.id}`,
      );
      // Ids only. This dumped the whole client row -- email, phone, notes,
      // allergies and, for clients with an account, the password hash.
      this.logger.debug(
        `Appointment details: clientId=${appointment.clientId}, tenantId=${appointment.tenantId}`,
      );

      // Get tenant language for translations
      const tenantLanguage = appointment.tenant?.language || "es";

      const dateStr = new Date(appointment.scheduledDate).toLocaleDateString(
        tenantLanguage === "es" ? "es-ES" : "en-US",
        {
          weekday: "long",
          year: "numeric",
          month: "long",
          day: "numeric",
        },
      );

      const clientName = appointment.client
        ? `${appointment.client.firstName} ${appointment.client.lastName}`.trim()
        : "Cliente";
      const professionalName = appointment.professional
        ? `${appointment.professional.firstName} ${appointment.professional.lastName}`.trim()
        : "Profesional";
      const serviceName = appointment.service?.name || "Servicio";
      const salonName = appointment.tenant?.name || "KiraRoom";
      // Waiting for the salon: the email and SMS say the request was
      // received and the salon will confirm it; "confirmada" goes when it
      // does (sendAppointmentConfirmedNotifications), and only then.
      const pending = appointment.status === AppointmentStatus.pending;
      // Booked online by the client: her notices carry "Cancelar mi cita".
      const cancelUrl = liveCancelUrl(appointment);
      const extra = { ...(pending ? { pending: true } : {}), ...this.linkForEmail(appointment, cancelUrl) };

      // Check client notification preferences before sending
      const canSendEmail =
        appointment.clientId &&
        (await this.notificationsService.shouldSendNotification(
          appointment.clientId,
          "appointment_confirmed",
          "email",
        ));
      const canSendSms =
        appointment.clientId &&
        (await this.notificationsService.shouldSendNotification(
          appointment.clientId,
          "appointment_confirmed",
          "sms",
        )) &&
        // Only on a plan with SMS notices (audit 7 N8); the email still goes.
        (await salonHasSmsNotices(this.featureFlags, appointment.tenantId, this.logger));
      const canSendWhatsapp =
        appointment.clientId &&
        (await this.notificationsService.shouldSendNotification(
          appointment.clientId,
          "appointment_confirmed",
          "whatsapp",
        ));

      // Send confirmation email to client
      if (appointment.client?.email && canSendEmail) {
        try {
          // sendEmail reports failure in its result rather than throwing;
          // this logged "Sent" for emails the provider had refused.
          const sent: any = await this.emailService.sendAppointmentConfirmation({
            clientName,
            ...visitorForEmail(appointment),
            clientEmail: appointment.client.email,
            serviceName,
            professionalName,
            date: dateStr,
            time: appointment.scheduledTime,
            salonName,
            ...extra,
            ...this.paidMoneyForEmail(appointment),
            // Which location and its address, when the salon has several.
            ...(await this.emailPlace(appointment)),
            // No policy text: "Puedes cancelar online hasta N h antes".
            ...(await this.cancelDeadlineForEmail(appointment)),
            ...(await this.calendarForEmail(appointment)),
          });
          if (sent?.success === false) {
            this.logger.warn(
              `Confirmation email to client ${appointment.clientId} was not sent: ${sent.error}`,
            );
          } else {
            emailSent = true;
            this.logger.log(
              `Sent confirmation email to client ${appointment.clientId}`,
            );
          }
        } catch (error) {
          this.logger.error(
            `Failed to send confirmation email: ${error.message}`,
          );
        }
      } else if (appointment.client?.email && !canSendEmail) {
        this.logger.log(
          `Skipping confirmation email to client ${appointment.clientId} due to preferences`,
        );
      }

      // A booking from outside the salon: within the daily caps per salon
      // and per number, or the SMS is held back (and logged without the
      // number); the booking stands either way.
      const smsHeld =
        !!(appointment.client?.phone && canSendSms && opts.publicBooking && this.smsService.isConfigured?.() !== false) &&
        !(
          await reservePublicBookingSms(this.prisma as any, {
            tenantId: appointment.tenantId,
            appointmentId: appointment.id,
            phone: appointment.client.phone,
          })
        ).allowed;
      if (smsHeld) {
        this.logger.warn(
          `Confirmation SMS for public booking ${appointment.id} (salon ${appointment.tenantId}) held back: daily SMS cap or country`,
        );
      }

      // Send confirmation SMS to client
      if (appointment.client?.phone && canSendSms && !smsHeld) {
        try {
          // Like the email: failure comes back in the result, not as a throw.
          const sent: any = await this.smsService.sendAppointmentConfirmation({
            clientName,
            clientPhone: appointment.client.phone,
            serviceName,
            professionalName,
            date: dateStr,
            time: appointment.scheduledTime,
            salonName,
            ...extra,
          });
          if (sent?.success === false) {
            this.logger.warn(
              `Confirmation SMS to client ${appointment.clientId} was not sent: ${sent.error}`,
            );
          } else {
            smsSent = true;
            this.logger.log(`Sent confirmation SMS to client ${appointment.clientId}`);
          }
        } catch (error) {
          this.logger.error(
            `Failed to send confirmation SMS: ${error.message}`,
          );
        }
      } else if (appointment.client?.phone && !canSendSms) {
        this.logger.log(
          `Skipping confirmation SMS to client ${appointment.clientId} due to preferences`,
        );
      }

      // Send confirmation WhatsApp to client: the salon's template first.
      // Its texts say "confirmada": a pending booking gets it when the salon
      // confirms it (sendAppointmentConfirmedNotifications).
      if (appointment.client?.phone && canSendWhatsapp && pending) {
        this.logger.log(`Confirmation WhatsApp for appointment ${appointment.id} waits for the salon to confirm it`);
      } else if (appointment.client?.phone && canSendWhatsapp) {
        try {
          // Only from the salon's own number with its approved template: the
          // platform's Twilio WhatsApp sender is gone (channels audit M7).
          if (await this.sendWhatsAppViaSalon("confirmed", appointment)) {
            this.logger.log(`Sent confirmation WhatsApp to client ${appointment.clientId}`);
          } else {
            this.logger.log(
              `No confirmation WhatsApp for client ${appointment.clientId}: the salon has no WhatsApp connected or the template is not approved`,
            );
          }
        } catch (error) {
          this.logger.error(
            `Failed to send confirmation WhatsApp: ${error.message}`,
          );
        }
      } else if (appointment.client?.phone && !canSendWhatsapp) {
        this.logger.log(
          `Skipping confirmation WhatsApp to client ${appointment.clientId} due to preferences`,
        );
      }

      // 1. Notify the client (in-app)
      if (appointment.client) {
        this.logger.log(
          `Creating notification for client ${appointment.clientId}`,
        );
        await this.notificationsService.create({
          tenantId: appointment.tenantId,
          clientId: appointment.clientId,
          type: NotificationType.APPOINTMENT_CREATED,
          title: this.translationsService.translate(
            tenantLanguage as any,
            "notifications.appointment.created.title",
          ),
          message: this.translationsService.translate(
            tenantLanguage as any,
            "notifications.appointment.created.client_message",
            {
              date: dateStr,
              time: appointment.scheduledTime,
            },
          ),
          data: {
            appointmentId: appointment.id,
            serviceId: appointment.serviceId,
            serviceName,
            professionalId: appointment.professionalId,
            professionalName,
            date: appointment.scheduledDate,
            time: appointment.scheduledTime,
          },
        });
        this.logger.log(`Client notification created successfully`);
      } else {
        this.logger.warn(
          `No client found for appointment ${appointment.id}, skipping client notification`,
        );
      }

      // An online booking the salon has to confirm says so.
      const notice = pending && bookedOnline(appointment) ? "to_confirm" : "created";

      // 2. Notify the professional (in-app)
      if (appointment.professional && appointment.professional.userId) {
        await this.notificationsService.create({
          tenantId: appointment.tenantId,
          userId: appointment.professional.userId,
          type: NotificationType.NEW_APPOINTMENT_ASSIGNED,
          title: this.translationsService.translate(
            tenantLanguage as any,
            `notifications.appointment.${notice}.title`,
          ),
          message: this.translationsService.translate(
            tenantLanguage as any,
            `notifications.appointment.${notice}.message`,
            {
              client: visitorLabel(appointment),
              service: serviceName,
              date: dateStr,
              time: appointment.scheduledTime,
            },
          ),
          data: {
            appointmentId: appointment.id,
            clientId: appointment.clientId,
            clientName,
            serviceId: appointment.serviceId,
            serviceName,
            date: appointment.scheduledDate,
            time: appointment.scheduledTime,
          },
        });
      }

      // 3. Notify the owner and the admins (not the professional again;
      // per-user in-app preferences respected): salon-team-recipients.ts
      const admins = await salonTeamRecipients(
        this.prisma as any,
        this.notificationsService,
        appointment.tenantId,
        NotificationType.APPOINTMENT_CREATED,
        appointment.professional?.userId,
      );

      for (const admin of admins) {
        await this.notificationsService.create({
          tenantId: appointment.tenantId,
          userId: admin.id,
          type: NotificationType.APPOINTMENT_CREATED,
          title: this.translationsService.translate(
            tenantLanguage as any,
            `notifications.appointment.${notice}.title`,
          ),
          message: this.translationsService.translate(
            tenantLanguage as any,
            `notifications.appointment.${notice}.team_message`,
            {
              client: visitorLabel(appointment),
              professional: professionalName,
              service: serviceName,
              date: dateStr,
              time: appointment.scheduledTime,
            },
          ),
          data: {
            appointmentId: appointment.id,
            clientId: appointment.clientId,
            clientName,
            professionalId: appointment.professionalId,
            professionalName,
            serviceId: appointment.serviceId,
            serviceName,
            date: appointment.scheduledDate,
            time: appointment.scheduledTime,
          },
        });
      }

      this.logger.log(
        `Sent appointment created notifications for appointment ${appointment.id}`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to send appointment created notifications: ${error.message}`,
      );
      // Don't throw - notifications are not critical to the appointment creation
    }
    return { emailSent, smsSent };
  }

  /**
   * Send notifications when an appointment is completed
   * Notifies: Client, Professional, Admin
   */
  private async sendAppointmentCompletedNotifications(appointment: any) {
    // The services as booked, not as the catalog has them today.
    appointment = await this.forNotice(appointment);
    // The onboarding test booking tells nobody anything (O5, D27).
    if (isTestBooking(appointment)) return;
    try {
      const dateStr = new Date(appointment.scheduledDate).toLocaleDateString(
        "es-ES",
        {
          weekday: "long",
          year: "numeric",
          month: "long",
          day: "numeric",
        },
      );

      // 1. Notify the client
      if (appointment.client) {
        await this.notificationsService.create({
          tenantId: appointment.tenantId,
          clientId: appointment.clientId,
          type: NotificationType.APPOINTMENT_COMPLETED,
          title: t("notice.appointment.completedTitle"),
          message: t("notice.appointment.completedClient", { service: appointment.service?.name || "servicio" }),
          data: {
            appointmentId: appointment.id,
            serviceId: appointment.serviceId,
            serviceName: appointment.service?.name,
            professionalId: appointment.professionalId,
            professionalName: appointment.professional
              ? `${appointment.professional.firstName} ${appointment.professional.lastName}`
              : null,
          },
        });
      }

      // 2. Notify the professional
      if (appointment.professional && appointment.professional.userId) {
        await this.notificationsService.create({
          tenantId: appointment.tenantId,
          userId: appointment.professional.userId,
          type: NotificationType.APPOINTMENT_COMPLETED,
          title: t("notice.appointment.completedTitle"),
          message: t("notice.appointment.completedProfessional", { service: appointment.service?.name || "servicio", date: dateStr, client: visitorLabel(appointment) }),
          data: {
            appointmentId: appointment.id,
            clientId: appointment.clientId,
            clientName: appointment.client
              ? `${appointment.client.firstName} ${appointment.client.lastName}`
              : null,
            serviceId: appointment.serviceId,
            serviceName: appointment.service?.name,
          },
        });
      }

      // 3. Notify the owner and the admins (not the professional again;
      // per-user in-app preferences respected): salon-team-recipients.ts
      const admins = await salonTeamRecipients(
        this.prisma as any,
        this.notificationsService,
        appointment.tenantId,
        NotificationType.APPOINTMENT_COMPLETED,
        appointment.professional?.userId,
      );

      for (const admin of admins) {
        await this.notificationsService.create({
          tenantId: appointment.tenantId,
          userId: admin.id,
          type: NotificationType.APPOINTMENT_COMPLETED,
          title: t("notice.appointment.completedTitle"),
          message: t("notice.appointment.completedTeam", { service: appointment.service?.name || "servicio", date: dateStr, client: visitorLabel(appointment), professionalFirstName: appointment.professional?.firstName || "", professionalLastName: appointment.professional?.lastName || "" }),
          data: {
            appointmentId: appointment.id,
            clientId: appointment.clientId,
            clientName: appointment.client
              ? `${appointment.client.firstName} ${appointment.client.lastName}`
              : null,
            professionalId: appointment.professionalId,
            professionalName: appointment.professional
              ? `${appointment.professional.firstName} ${appointment.professional.lastName}`
              : null,
            serviceId: appointment.serviceId,
            serviceName: appointment.service?.name,
          },
        });
      }

      this.logger.log(
        `Sent appointment completed notifications for appointment ${appointment.id}`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to send appointment completed notifications: ${error.message}`,
      );
      // Don't throw - notifications are not critical to the appointment completion
    }
  }

  /**
   * For the confirmation email: the price, tax included, and when something
   * was paid online, what she paid and what is left. A service without a
   * price ("a consultar") says nothing.
   */
  private paidMoneyForEmail(appointment: any): { total?: string; paid?: string; due?: string } {
    const paidCents = Math.round(Number(appointment.amountPaid ?? 0));
    const totalCents = moneyOfCatalogueCents(
      appointmentTotalCents(appointment),
      salonTaxBasis(appointment.tenant?.fiscalSettings),
    );
    const format = moneyFormatOf(appointment.tenant);
    if (!(paidCents > 0)) return totalCents > 0 ? { total: formatMoneyCents(totalCents, format) } : {};
    return {
      total: formatMoneyCents(totalCents, format),
      paid: formatMoneyCents(paidCents, format),
      due: formatMoneyCents(Math.max(0, totalCents - paidCents), format),
    };
  }

  /**
   * For the cancellation email of a booking paid online: what went back to
   * her card, or that the salon still has it (it chose to keep it, or the
   * refund failed and the team was told).
   */
  private async cancelledMoneyForEmail(
    appointment: any,
    refundedCents: number,
  ): Promise<{ refunded?: string; notRefunded?: string }> {
    const format = moneyFormatOf(appointment.tenant);
    const left =
      (await this.onlinePayments
        ?.refundableOnCancellation({ id: appointment.id, tenantId: appointment.tenantId })
        .catch(() => 0)) ?? 0;
    return {
      ...(refundedCents > 0 ? { refunded: formatMoneyCents(refundedCents, format) } : {}),
      ...(left > 0 ? { notRefunded: formatMoneyCents(left, format) } : {}),
    };
  }

  /**
   * Send notifications when an appointment is cancelled
   * Notifies: Client, Professional, Admin
   */
  private async sendAppointmentCancelledNotifications(
    appointment: any,
    reason?: string,
    extra: { rebook?: boolean; notConfirmed?: boolean; declined?: boolean; refundedCents?: number } = {},
  ) {
    // The services as booked, not as the catalog has them today.
    appointment = await this.forNotice(appointment);
    // The onboarding test booking tells nobody anything (O5, D27).
    if (isTestBooking(appointment)) return;
    // The salon's booking page, to book again (cancelForTimeOff, and a
    // booking the salon did not confirm in time).
    // None from a salon that takes no bookings now: it would refuse her.
    const slug = takesBookings(appointment.tenant) ? appointment.tenant?.slug : null;
    const bookingUrl =
      (extra.rebook || extra.notConfirmed || extra.declined) && slug
        ? rebookUrl(slug, appointment.serviceId)
        : undefined;
    // SMS and WhatsApp carry the link in the text.
    // She cancelled it herself from the link: her own notices do not tell
    // her so as the "Motivo". The salon's keep it.
    const ownCancel = reason === CLIENT_LINK_CANCEL_REASON;
    const clientReason = ownCancel ? undefined : reason;
    const reasonWithLink = bookingUrl
      ? `${clientReason ? `${clientReason} ` : ""}Reserva otra cita: ${bookingUrl}`
      : clientReason;
    // The email invites to book again: with the link, for who booked online.
    const emailBookingUrl =
      bookingUrl ??
      (slug && bookedOnline(appointment)
        ? rebookUrl(slug, appointment.serviceId)
        : undefined);
    try {
      this.logger.log(
        `Sending appointment cancelled notifications for appointment ${appointment.id}`,
      );

      const dateStr = new Date(appointment.scheduledDate).toLocaleDateString(
        "es-ES",
        {
          weekday: "long",
          year: "numeric",
          month: "long",
          day: "numeric",
        },
      );

      const clientName = appointment.client
        ? `${appointment.client.firstName} ${appointment.client.lastName}`.trim()
        : "Cliente";
      const professionalName = appointment.professional
        ? `${appointment.professional.firstName} ${appointment.professional.lastName}`.trim()
        : "Profesional";
      const serviceName = appointment.service?.name || "Servicio";
      const salonName = appointment.tenant?.name || "KiraRoom";

      // Check client notification preferences before sending
      const canSendEmail =
        appointment.clientId &&
        (await this.notificationsService.shouldSendNotification(
          appointment.clientId,
          "appointment_cancelled",
          "email",
        ));
      const canSendSms =
        appointment.clientId &&
        (await this.notificationsService.shouldSendNotification(
          appointment.clientId,
          "appointment_cancelled",
          "sms",
        )) &&
        // Only on a plan with SMS notices (audit 7 N8); the email still goes.
        (await salonHasSmsNotices(this.featureFlags, appointment.tenantId, this.logger));
      const canSendWhatsapp =
        appointment.clientId &&
        (await this.notificationsService.shouldSendNotification(
          appointment.clientId,
          "appointment_cancelled",
          "whatsapp",
        ));

      // An online booking whose SMS were held back is not texted now either.
      const smsHeld =
        !!(appointment.client?.phone && canSendSms && bookedOnline(appointment)) &&
        (await publicBookingSmsHeld(this.prisma as any, appointment.id));

      // Send cancellation email to client
      if (appointment.client?.email && canSendEmail) {
        try {
          const data = {
            clientName,
            ...visitorForEmail(appointment),
            clientEmail: appointment.client.email,
            serviceName,
            professionalName,
            date: dateStr,
            time: appointment.scheduledTime,
            salonName,
            ...(await this.emailPlace(appointment)),
            ...(await this.cancelledMoneyForEmail(appointment, extra.refundedCents ?? 0)),
            ...(emailBookingUrl ? { bookingUrl: emailBookingUrl } : {}),
            ...(ownCancel ? { cancelledByClient: true } : {}),
          };
          await (extra.notConfirmed || extra.declined
            ? this.emailService.sendBookingNotConfirmed(data, extra.declined ? { declined: true, reason } : {})
            : this.emailService.sendAppointmentCancellation(data, clientReason));
          this.logger.log(
            `Sent cancellation email to client ${appointment.clientId}`,
          );
        } catch (error) {
          this.logger.error(
            `Failed to send cancellation email: ${error.message}`,
          );
        }
      } else if (appointment.client?.email && !canSendEmail) {
        this.logger.log(
          `Skipping cancellation email to client ${appointment.clientId} due to preferences`,
        );
      }

      // Send cancellation SMS to client
      if (smsHeld) {
        this.logger.warn(`Cancellation SMS for appointment ${appointment.id} held back at booking: not sent`);
      } else if (appointment.client?.phone && canSendSms) {
        try {
          const smsData = {
            clientName,
            clientPhone: appointment.client.phone,
            serviceName,
            professionalName,
            date: dateStr,
            time: appointment.scheduledTime,
            salonName,
          };
          const sent: any = await (extra.notConfirmed || extra.declined
            ? this.smsService.sendBookingNotConfirmed(smsData)
            : this.smsService.sendAppointmentCancellation(smsData, reasonWithLink));
          // Failure comes back in the result, not as a throw.
          if (sent?.success === false) {
            this.logger.warn(`Cancellation SMS to client ${appointment.clientId} was not sent: ${sent.error}`);
          } else {
            this.logger.log(`Sent cancellation SMS to client ${appointment.clientId}`);
          }
        } catch (error) {
          this.logger.error(
            `Failed to send cancellation SMS: ${error.message}`,
          );
        }
      } else if (appointment.client?.phone && !canSendSms) {
        this.logger.log(
          `Skipping cancellation SMS to client ${appointment.clientId} due to preferences`,
        );
      }

      // Send cancellation WhatsApp to client
      if (appointment.client?.phone && canSendWhatsapp) {
        try {
          // The salon's template first (the free text is refused outside
          // WhatsApp's 24-hour window).
          // Only from the salon's own number with its approved template: the
          // platform's Twilio WhatsApp sender is gone (channels audit M7).
          if (await this.sendWhatsAppViaSalon("cancelled", appointment)) {
            this.logger.log(`Sent cancellation WhatsApp to client ${appointment.clientId}`);
          } else {
            this.logger.log(
              `No cancellation WhatsApp for client ${appointment.clientId}: the salon has no WhatsApp connected or the template is not approved`,
            );
          }
        } catch (error) {
          this.logger.error(
            `Failed to send cancellation WhatsApp: ${error.message}`,
          );
        }
      } else if (appointment.client?.phone && !canSendWhatsapp) {
        this.logger.log(
          `Skipping cancellation WhatsApp to client ${appointment.clientId} due to preferences`,
        );
      }

      // 1. Notify the client (in-app)
      if (appointment.client) {
        const message = clientReason
          ? t("notice.appointment.cancelledClientWithReason", { service: serviceName, date: dateStr, reason: clientReason })
          : t("notice.appointment.cancelledClient", { service: serviceName, date: dateStr });

        await this.notificationsService.create({
          tenantId: appointment.tenantId,
          clientId: appointment.clientId,
          type: NotificationType.APPOINTMENT_CANCELLED,
          title: t("notice.appointment.cancelledTitle"),
          message,
          data: {
            appointmentId: appointment.id,
            serviceId: appointment.serviceId,
            serviceName,
            professionalId: appointment.professionalId,
            professionalName,
            reason,
          },
        });
      }

      // 2. Notify the professional (in-app)
      if (appointment.professional && appointment.professional.userId) {
        const message = reason
          ? t("notice.appointment.cancelledProfessionalWithReason", { client: visitorLabel(appointment), service: serviceName, date: dateStr, time: appointment.scheduledTime, reason })
          : t("notice.appointment.cancelledProfessional", { client: visitorLabel(appointment), service: serviceName, date: dateStr, time: appointment.scheduledTime });

        await this.notificationsService.create({
          tenantId: appointment.tenantId,
          userId: appointment.professional.userId,
          type: NotificationType.APPOINTMENT_CANCELLED,
          title: t("notice.appointment.cancelledTitle"),
          message,
          data: {
            appointmentId: appointment.id,
            clientId: appointment.clientId,
            clientName,
            serviceId: appointment.serviceId,
            serviceName,
            reason,
          },
        });
      }

      // 3. Notify the owner and the admins (not the professional again;
      // per-user in-app preferences respected): salon-team-recipients.ts
      const admins = await salonTeamRecipients(
        this.prisma as any,
        this.notificationsService,
        appointment.tenantId,
        NotificationType.APPOINTMENT_CANCELLED,
        appointment.professional?.userId,
      );

      for (const admin of admins) {
        const message = reason
          ? t("notice.appointment.cancelledTeamWithReason", { client: visitorLabel(appointment), professional: professionalName, service: serviceName, date: dateStr, time: appointment.scheduledTime, reason })
          : t("notice.appointment.cancelledTeam", { client: visitorLabel(appointment), professional: professionalName, service: serviceName, date: dateStr, time: appointment.scheduledTime });

        await this.notificationsService.create({
          tenantId: appointment.tenantId,
          userId: admin.id,
          type: NotificationType.APPOINTMENT_CANCELLED,
          title: t("notice.appointment.cancelledTitle"),
          message,
          data: {
            appointmentId: appointment.id,
            clientId: appointment.clientId,
            clientName,
            professionalId: appointment.professionalId,
            professionalName,
            serviceId: appointment.serviceId,
            serviceName,
            reason,
          },
        });
      }

      this.logger.log(
        `Sent appointment cancelled notifications for appointment ${appointment.id}`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to send appointment cancelled notifications: ${error.message}`,
      );
    }
  }

  /** Her link in an email, and whether it also lets her change the day (client-move.ts). */
  private linkForEmail(appointment: any, cancelUrl?: string): { cancelUrl?: string; canMove?: boolean } {
    if (!cancelUrl) return {};
    return { cancelUrl, ...(clientMoveState(appointment) === "open" ? { canMove: true } : {}) };
  }

  /**
   * Send notifications when an appointment is rescheduled
   * Notifies: Client, Professional, Admin
   */
  private async sendAppointmentRescheduledNotifications(
    appointment: any,
    oldDate: Date,
    oldTime: string,
  ) {
    // The services as booked, not as the catalog has them today.
    appointment = await this.forNotice(appointment);
    // The onboarding test booking tells nobody anything (O5, D27).
    if (isTestBooking(appointment)) return;
    try {
      this.logger.log(
        `Sending appointment rescheduled notifications for appointment ${appointment.id}`,
      );

      const newDateStr = new Date(appointment.scheduledDate).toLocaleDateString(
        "es-ES",
        {
          weekday: "long",
          year: "numeric",
          month: "long",
          day: "numeric",
        },
      );

      const oldDateStr = new Date(oldDate).toLocaleDateString("es-ES", {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
      });

      const clientName = appointment.client
        ? `${appointment.client.firstName} ${appointment.client.lastName}`.trim()
        : "Cliente";
      const professionalName = appointment.professional
        ? `${appointment.professional.firstName} ${appointment.professional.lastName}`.trim()
        : "Profesional";
      const serviceName = appointment.service?.name || "Servicio";
      const salonName = appointment.tenant?.name || "KiraRoom";

      // Check client notification preferences before sending
      const canSendEmail =
        appointment.clientId &&
        (await this.notificationsService.shouldSendNotification(
          appointment.clientId,
          "appointment_confirmed",
          "email",
        ));
      const canSendSms =
        appointment.clientId &&
        (await this.notificationsService.shouldSendNotification(
          appointment.clientId,
          "appointment_confirmed",
          "sms",
        )) &&
        // Only on a plan with SMS notices (audit 7 N8); the email still goes.
        (await salonHasSmsNotices(this.featureFlags, appointment.tenantId, this.logger));

      // Send rescheduled email to client
      if (appointment.client?.email && canSendEmail) {
        try {
          const cancelUrl = liveCancelUrl(appointment);
          await this.emailService.sendAppointmentRescheduled(
            {
              clientName,
              ...visitorForEmail(appointment),
              clientEmail: appointment.client.email,
              serviceName,
              professionalName,
              date: newDateStr,
              time: appointment.scheduledTime,
              salonName,
              // The price and her cancel link, as in the confirmation this one replaces.
              ...this.linkForEmail(appointment, cancelUrl),
              ...(appointment.status === AppointmentStatus.pending ? { pending: true } : {}),
              ...this.paidMoneyForEmail(appointment),
              ...(await this.emailPlace(appointment)),
              ...(await this.cancelDeadlineForEmail(appointment)),
              ...(await this.calendarForEmail(appointment)),
            },
            oldDateStr,
            oldTime,
          );
          this.logger.log(
            `Sent rescheduled email to client ${appointment.clientId}`,
          );
        } catch (error) {
          this.logger.error(
            `Failed to send rescheduled email: ${error.message}`,
          );
        }
      } else if (appointment.client?.email && !canSendEmail) {
        this.logger.log(
          `Skipping rescheduled email to client ${appointment.clientId} due to preferences`,
        );
      }

      // Send rescheduled SMS to client
      if (appointment.client?.phone && canSendSms) {
        try {
          const sent: any = await this.smsService.sendAppointmentRescheduled(
            {
              clientName,
              clientPhone: appointment.client.phone,
              serviceName,
              professionalName,
              date: newDateStr,
              time: appointment.scheduledTime,
              salonName,
            },
            oldDateStr,
            oldTime,
          );
          // Failure comes back in the result, not as a throw.
          if (sent?.success === false) {
            this.logger.warn(`Rescheduled SMS to client ${appointment.clientId} was not sent: ${sent.error}`);
          } else {
            this.logger.log(`Sent rescheduled SMS to client ${appointment.clientId}`);
          }
        } catch (error) {
          this.logger.error(`Failed to send rescheduled SMS: ${error.message}`);
        }
      } else if (appointment.client?.phone && !canSendSms) {
        this.logger.log(
          `Skipping rescheduled SMS to client ${appointment.clientId} due to preferences`,
        );
      }

      // Send rescheduled WhatsApp to client
      const canSendWhatsapp =
        appointment.clientId &&
        (await this.notificationsService.shouldSendNotification(
          appointment.clientId,
          "appointment_confirmed",
          "whatsapp",
        ));
      if (appointment.client?.phone && canSendWhatsapp) {
        try {
          // The salon's template first (the free text is refused outside
          // WhatsApp's 24-hour window).
          // Only from the salon's own number with its approved template: the
          // platform's Twilio WhatsApp sender is gone (channels audit M7).
          if (await this.sendWhatsAppViaSalon("rescheduled", appointment)) {
            this.logger.log(`Sent rescheduled WhatsApp to client ${appointment.clientId}`);
          } else {
            this.logger.log(
              `No rescheduled WhatsApp for client ${appointment.clientId}: the salon has no WhatsApp connected or the template is not approved`,
            );
          }
        } catch (error) {
          this.logger.error(
            `Failed to send rescheduled WhatsApp: ${error.message}`,
          );
        }
      } else if (appointment.client?.phone && !canSendWhatsapp) {
        this.logger.log(
          `Skipping rescheduled WhatsApp to client ${appointment.clientId} due to preferences`,
        );
      }

      // 1. Notify the client (in-app)
      if (appointment.client) {
        await this.notificationsService.create({
          tenantId: appointment.tenantId,
          clientId: appointment.clientId,
          type: NotificationType.APPOINTMENT_RESCHEDULED,
          title: t("notice.appointment.rescheduledTitle"),
          message: t("notice.appointment.rescheduledClient", { oldDate: oldDateStr, oldTime, newDate: newDateStr, newTime: appointment.scheduledTime, service: serviceName }),
          data: {
            appointmentId: appointment.id,
            serviceId: appointment.serviceId,
            serviceName,
            professionalId: appointment.professionalId,
            professionalName,
            oldDate: oldDate,
            oldTime: oldTime,
            newDate: appointment.scheduledDate,
            newTime: appointment.scheduledTime,
          },
        });
      }

      // 2. Notify the professional (in-app)
      if (appointment.professional && appointment.professional.userId) {
        await this.notificationsService.create({
          tenantId: appointment.tenantId,
          userId: appointment.professional.userId,
          type: NotificationType.APPOINTMENT_RESCHEDULED,
          title: t("notice.appointment.rescheduledTitle"),
          message: t("notice.appointment.rescheduledProfessional", { oldDate: oldDateStr, oldTime, newDate: newDateStr, newTime: appointment.scheduledTime, client: visitorLabel(appointment), service: serviceName }),
          data: {
            appointmentId: appointment.id,
            clientId: appointment.clientId,
            clientName,
            serviceId: appointment.serviceId,
            serviceName,
            oldDate: oldDate,
            oldTime: oldTime,
            newDate: appointment.scheduledDate,
            newTime: appointment.scheduledTime,
          },
        });
      }

      // 3. Notify the owner and the admins (not the professional again;
      // per-user in-app preferences respected): salon-team-recipients.ts
      const admins = await salonTeamRecipients(
        this.prisma as any,
        this.notificationsService,
        appointment.tenantId,
        NotificationType.APPOINTMENT_RESCHEDULED,
        appointment.professional?.userId,
      );

      for (const admin of admins) {
        await this.notificationsService.create({
          tenantId: appointment.tenantId,
          userId: admin.id,
          type: NotificationType.APPOINTMENT_RESCHEDULED,
          title: t("notice.appointment.rescheduledTitle"),
          message: t("notice.appointment.rescheduledTeam", { oldDate: oldDateStr, oldTime, newDate: newDateStr, newTime: appointment.scheduledTime, client: visitorLabel(appointment), professional: professionalName, service: serviceName }),
          data: {
            appointmentId: appointment.id,
            clientId: appointment.clientId,
            clientName,
            professionalId: appointment.professionalId,
            professionalName,
            serviceId: appointment.serviceId,
            serviceName,
            oldDate: oldDate,
            oldTime: oldTime,
            newDate: appointment.scheduledDate,
            newTime: appointment.scheduledTime,
          },
        });
      }

      this.logger.log(
        `Sent appointment rescheduled notifications for appointment ${appointment.id}`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to send appointment rescheduled notifications: ${error.message}`,
      );
    }
  }

  /**
   * Tells the client that somebody else will see her: same day, same time.
   * By email; by SMS (on a plan with SMS notices) when no email reached her.
   * Null when nothing changed for her or there is nothing left to tell (the
   * visit has passed, is over, or is the onboarding's test); otherwise
   * whether a notice went out, so the panel can say when it did not.
   * WhatsApp needs a template of its own approved by Meta: not sent there.
   */
  private async tellClientOfNewProfessional(
    tenantId: string,
    appointmentId: string,
    before: VisitTeam,
  ): Promise<{ sent: boolean; channel: "email" | "sms" | null } | null> {
    try {
      const stored: any = await this.prisma.appointment.findFirst({
        where: { id: appointmentId, tenantId },
        include: {
          client: true,
          professional: true,
          service: true,
          tenant: true,
          services: {
            include: { service: { select: { name: true } }, professional: VISIT_LINE_PROFESSIONAL },
            orderBy: { order: "asc" },
          },
        },
      });
      if (!stored || isTestBooking(stored) || !professionalChanged(before, stored)) return null;
      if (stored.status !== AppointmentStatus.pending && stored.status !== AppointmentStatus.confirmed) return null;
      const startsAt = salonInstant(
        stored.scheduledDate,
        stored.scheduledTime || "23:59",
        stored.tenant.timezone,
      );
      if (startsAt.getTime() <= Date.now()) return null;

      const appointment = withVisitName(stored as any) as any;
      const professionalName = visitTeamText(stored) ?? "Profesional";
      const clientName = appointment.client
        ? `${appointment.client.firstName} ${appointment.client.lastName}`.trim()
        : "Cliente";
      const date = new Date(appointment.scheduledDate).toLocaleDateString(countryPackOf(stored.tenant.country).locale, {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
      });
      const said = {
        clientName,
        serviceName: appointment.service?.name || "Servicio",
        professionalName,
        date,
        time: appointment.scheduledTime,
        salonName: appointment.tenant?.name || "KiraRoom",
      };
      const allowed = (channel: "email" | "sms") =>
        this.notificationsService.shouldSendNotification(appointment.clientId, "appointment_confirmed", channel);

      const email = realEmail(appointment.client?.email);
      if (email && (await allowed("email"))) {
        const cancelUrl = liveCancelUrl(appointment);
        const res: any = await this.emailService.sendAppointmentProfessionalChanged({
          ...said,
          ...visitorForEmail(appointment),
          clientEmail: email,
          ...this.linkForEmail(appointment, cancelUrl),
          ...this.paidMoneyForEmail(appointment),
          ...(await this.emailPlace(appointment)),
          ...(await this.cancelDeadlineForEmail(appointment)),
        });
        if (res?.success !== false) return { sent: true, channel: "email" };
        this.logger.warn(`New professional email for appointment ${appointmentId} was not sent: ${res.error}`);
      }
      if (
        appointment.client?.phone &&
        (await allowed("sms")) &&
        (await salonHasSmsNotices(this.featureFlags, tenantId, this.logger))
      ) {
        const res: any = await this.smsService.sendAppointmentProfessionalChanged({
          ...said,
          clientPhone: appointment.client.phone,
        });
        if (res?.success !== false) return { sent: true, channel: "sms" };
        this.logger.warn(`New professional SMS for appointment ${appointmentId} was not sent: ${res.error}`);
      }
      return { sent: false, channel: null };
    } catch (error) {
      // The change is saved: the salon is told the notice did not go.
      this.logger.error(`Failed to tell the client of the new professional: ${(error as Error).message}`);
      return { sent: false, channel: null };
    }
  }

  /**
   * Send notifications when an appointment is marked as no-show
   * Notifies: Professional, Admin
   */
  private async sendAppointmentNoShowNotifications(appointment: any) {
    // The services as booked, not as the catalog has them today.
    appointment = await this.forNotice(appointment);
    // The onboarding test booking tells nobody anything (O5, D27).
    if (isTestBooking(appointment)) return;
    try {
      this.logger.log(
        `Sending appointment no-show notifications for appointment ${appointment.id}`,
      );

      const dateStr = new Date(appointment.scheduledDate).toLocaleDateString(
        "es-ES",
        {
          weekday: "long",
          year: "numeric",
          month: "long",
          day: "numeric",
        },
      );

      const clientName = appointment.client
        ? `${appointment.client.firstName} ${appointment.client.lastName}`.trim()
        : "Cliente";
      const professionalName = appointment.professional
        ? `${appointment.professional.firstName} ${appointment.professional.lastName}`.trim()
        : "Profesional";
      const serviceName = appointment.service?.name || "Servicio";

      // 1. Notify the professional (in-app)
      if (appointment.professional && appointment.professional.userId) {
        await this.notificationsService.create({
          tenantId: appointment.tenantId,
          userId: appointment.professional.userId,
          type: NotificationType.APPOINTMENT_NO_SHOW,
          title: t("notice.appointment.noShowTitle"),
          message: t("notice.appointment.noShowProfessional", { client: visitorLabel(appointment), service: serviceName, date: dateStr, time: appointment.scheduledTime }),
          data: {
            appointmentId: appointment.id,
            clientId: appointment.clientId,
            clientName,
            serviceId: appointment.serviceId,
            serviceName,
            date: appointment.scheduledDate,
            time: appointment.scheduledTime,
          },
        });
      }

      // 2. Notify the owner and the admins (not the professional again;
      // per-user in-app preferences respected): salon-team-recipients.ts
      const admins = await salonTeamRecipients(
        this.prisma as any,
        this.notificationsService,
        appointment.tenantId,
        NotificationType.APPOINTMENT_NO_SHOW,
        appointment.professional?.userId,
      );

      for (const admin of admins) {
        await this.notificationsService.create({
          tenantId: appointment.tenantId,
          userId: admin.id,
          type: NotificationType.APPOINTMENT_NO_SHOW,
          title: t("notice.appointment.noShowTitle"),
          message: t("notice.appointment.noShowTeam", { client: visitorLabel(appointment), service: serviceName, professional: professionalName, date: dateStr, time: appointment.scheduledTime }),
          data: {
            appointmentId: appointment.id,
            clientId: appointment.clientId,
            clientName,
            professionalId: appointment.professionalId,
            professionalName,
            serviceId: appointment.serviceId,
            serviceName,
            date: appointment.scheduledDate,
            time: appointment.scheduledTime,
          },
        });
      }

      this.logger.log(
        `Sent appointment no-show notifications for appointment ${appointment.id}`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to send appointment no-show notifications: ${error.message}`,
      );
    }
  }

  /**
   * Send notifications when an appointment is confirmed
   * Notifies: Client, Professional, Admin
   */
  private async sendAppointmentConfirmedNotifications(appointment: any) {
    // The services as booked, not as the catalog has them today.
    appointment = await this.forNotice(appointment);
    // The onboarding test booking tells nobody anything (O5, D27).
    if (isTestBooking(appointment)) return;
    try {
      this.logger.log(
        `Sending appointment confirmed notifications for appointment ${appointment.id}`,
      );

      const dateStr = new Date(appointment.scheduledDate).toLocaleDateString(
        "es-ES",
        {
          weekday: "long",
          year: "numeric",
          month: "long",
          day: "numeric",
        },
      );

      const clientName = appointment.client
        ? `${appointment.client.firstName} ${appointment.client.lastName}`.trim()
        : "Cliente";
      const professionalName = appointment.professional
        ? `${appointment.professional.firstName} ${appointment.professional.lastName}`.trim()
        : "Profesional";
      const serviceName = appointment.service?.name || "Servicio";
      const salonName = appointment.tenant?.name || "KiraRoom";
      // Booked online by the client: "Cancelar mi cita" again.
      const cancelUrl = liveCancelUrl(appointment);

      // Check client notification preferences before sending
      const canSendEmail =
        appointment.clientId &&
        (await this.notificationsService.shouldSendNotification(
          appointment.clientId,
          "appointment_confirmed",
          "email",
        ));
      const canSendSms =
        appointment.clientId &&
        (await this.notificationsService.shouldSendNotification(
          appointment.clientId,
          "appointment_confirmed",
          "sms",
        )) &&
        // Only on a plan with SMS notices (audit 7 N8); the email still goes.
        (await salonHasSmsNotices(this.featureFlags, appointment.tenantId, this.logger));
      // An online booking whose SMS were held back (daily caps, a number
      // outside the EU/EEA) is not texted now either.
      const smsHeld =
        !!(appointment.client?.phone && canSendSms && bookedOnline(appointment)) &&
        (await publicBookingSmsHeld(this.prisma as any, appointment.id));

      // Send confirmation email to client
      if (appointment.client?.email && canSendEmail) {
        try {
          await this.emailService.sendAppointmentConfirmation({
            clientName,
            ...visitorForEmail(appointment),
            clientEmail: appointment.client.email,
            serviceName,
            professionalName,
            date: dateStr,
            time: appointment.scheduledTime,
            salonName,
            ...this.linkForEmail(appointment, cancelUrl),
            ...this.paidMoneyForEmail(appointment),
            // Which location and its address, when the salon has several.
            ...(await this.emailPlace(appointment)),
            // No policy text: "Puedes cancelar online hasta N h antes".
            ...(await this.cancelDeadlineForEmail(appointment)),
            ...(await this.calendarForEmail(appointment)),
          });
          this.logger.log(
            `Sent confirmation email to client ${appointment.clientId}`,
          );
        } catch (error) {
          this.logger.error(
            `Failed to send confirmation email: ${error.message}`,
          );
        }
      } else if (appointment.client?.email && !canSendEmail) {
        this.logger.log(
          `Skipping confirmation email to client ${appointment.clientId} due to preferences`,
        );
      }

      // Send confirmation SMS to client
      if (smsHeld) {
        this.logger.warn(`Confirmation SMS for appointment ${appointment.id} held back at booking: not sent`);
      } else if (appointment.client?.phone && canSendSms) {
        try {
          // Like the email: failure comes back in the result, not as a throw.
          const sent: any = await this.smsService.sendAppointmentConfirmation({
            clientName,
            clientPhone: appointment.client.phone,
            serviceName,
            professionalName,
            date: dateStr,
            time: appointment.scheduledTime,
            salonName,
            ...(cancelUrl ? { cancelUrl } : {}),
          });
          if (sent?.success === false) {
            this.logger.warn(
              `Confirmation SMS to client ${appointment.clientId} was not sent: ${sent.error}`,
            );
          } else {
            this.logger.log(`Sent confirmation SMS to client ${appointment.clientId}`);
          }
        } catch (error) {
          this.logger.error(
            `Failed to send confirmation SMS: ${error.message}`,
          );
        }
      } else if (appointment.client?.phone && !canSendSms) {
        this.logger.log(
          `Skipping confirmation SMS to client ${appointment.clientId} due to preferences`,
        );
      }

      // Send confirmation WhatsApp to client
      const canSendWhatsapp =
        appointment.clientId &&
        (await this.notificationsService.shouldSendNotification(
          appointment.clientId,
          "appointment_confirmed",
          "whatsapp",
        ));
      if (appointment.client?.phone && canSendWhatsapp) {
        try {
          // The salon's template first (the free text is refused outside
          // WhatsApp's 24-hour window).
          // Only from the salon's own number with its approved template: the
          // platform's Twilio WhatsApp sender is gone (channels audit M7).
          if (await this.sendWhatsAppViaSalon("confirmed", appointment)) {
            this.logger.log(`Sent confirmation WhatsApp to client ${appointment.clientId}`);
          } else {
            this.logger.log(
              `No confirmation WhatsApp for client ${appointment.clientId}: the salon has no WhatsApp connected or the template is not approved`,
            );
          }
        } catch (error) {
          this.logger.error(
            `Failed to send confirmation WhatsApp: ${error.message}`,
          );
        }
      } else if (appointment.client?.phone && !canSendWhatsapp) {
        this.logger.log(
          `Skipping confirmation WhatsApp to client ${appointment.clientId} due to preferences`,
        );
      }

      // 1. Notify the client (in-app)
      if (appointment.client) {
        await this.notificationsService.create({
          tenantId: appointment.tenantId,
          clientId: appointment.clientId,
          type: NotificationType.APPOINTMENT_CONFIRMED,
          title: t("notice.appointment.confirmedTitle"),
          message: t("notice.appointment.confirmedClient", { service: serviceName, date: dateStr, time: appointment.scheduledTime }),
          data: {
            appointmentId: appointment.id,
            serviceId: appointment.serviceId,
            serviceName,
            professionalId: appointment.professionalId,
            professionalName,
            date: appointment.scheduledDate,
            time: appointment.scheduledTime,
          },
        });
      }

      // 2. Notify the professional (in-app)
      if (appointment.professional && appointment.professional.userId) {
        await this.notificationsService.create({
          tenantId: appointment.tenantId,
          userId: appointment.professional.userId,
          type: NotificationType.APPOINTMENT_CONFIRMED,
          title: t("notice.appointment.confirmedTitle"),
          message: t("notice.appointment.confirmedProfessional", { client: visitorLabel(appointment), service: serviceName, date: dateStr, time: appointment.scheduledTime }),
          data: {
            appointmentId: appointment.id,
            clientId: appointment.clientId,
            clientName,
            serviceId: appointment.serviceId,
            serviceName,
            date: appointment.scheduledDate,
            time: appointment.scheduledTime,
          },
        });
      }

      // 3. Notify the owner and the admins (not the professional again;
      // per-user in-app preferences respected): salon-team-recipients.ts
      const admins = await salonTeamRecipients(
        this.prisma as any,
        this.notificationsService,
        appointment.tenantId,
        NotificationType.APPOINTMENT_CONFIRMED,
        appointment.professional?.userId,
      );

      for (const admin of admins) {
        await this.notificationsService.create({
          tenantId: appointment.tenantId,
          userId: admin.id,
          type: NotificationType.APPOINTMENT_CONFIRMED,
          title: t("notice.appointment.confirmedTitle"),
          message: t("notice.appointment.confirmedTeam", { client: visitorLabel(appointment), service: serviceName, professional: professionalName, date: dateStr, time: appointment.scheduledTime }),
          data: {
            appointmentId: appointment.id,
            clientId: appointment.clientId,
            clientName,
            professionalId: appointment.professionalId,
            professionalName,
            serviceId: appointment.serviceId,
            serviceName,
            date: appointment.scheduledDate,
            time: appointment.scheduledTime,
          },
        });
      }

      this.logger.log(
        `Sent appointment confirmed notifications for appointment ${appointment.id}`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to send appointment confirmed notifications: ${error.message}`,
      );
    }
  }
}
