/**
 * Shared types for the appointment drawer.
 *
 * Verbatim move of `Appointment`, `AvailableTimeSlot`, `Professional`,
 * `PopulatedAppointment`, `AppointmentStatus`, and `AppointmentDrawerProps`
 * from `appointment-drawer.tsx:59-227`. Centralised so the new
 * hooks / section components can share a single source of truth.
 *
 * No behaviour change — every field is identical to the original
 * inline definitions.
 */

export type AppointmentStatus =
  | "confirmed"
  | "pending"
  | "in_progress"
  | "completed"
  | "cancelled"
  | "no_show";

export interface PopulatedAppointment {
  client: {
    id: string;
    firstName: string;
    lastName: string;
    email?: string;
    phone?: string;
  };
  professional: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    phone?: string;
    specialties: string[];
  };
  service: {
    id: string;
    name: string;
    description?: string;
    duration: number;
    price: number;
  };
  // Multi-service support
  services?: Array<{
    id: string;
    service: {
      id: string;
      name: string;
      description?: string;
      duration: number;
      price: number;
    };
    professional?: {
      id: string;
      firstName: string;
      lastName: string;
      email: string;
      phone?: string;
      specialties: string[];
    };
    isParallel: boolean;
    scheduledStart?: string;
    scheduledEnd?: string;
  }>;
}

export interface Professional {
  id: string;
  tenantId: string;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  specialties: string[];
  profileImage?: string;
  services?: {
    serviceId: string;
    service: {
      id: string;
      name: string;
      category: string;
    };
  }[];
}

export interface AvailableTimeSlot {
  time: string;
  available: boolean;
}

export interface Appointment {
  id: string;
  client: {
    id: string;
    name: string;
    email: string;
    phone: string;
  };
  professional: {
    id: string;
    name: string;
    email: string;
    phone: string;
    specialty: string;
  };
  service: {
    id: string;
    name: string;
    description: string;
    duration: number;
    price: number;
  };
  // Multi-service support
  services?: Array<{
    id: string;
    service: {
      id: string;
      name: string;
      description?: string;
      duration: number;
      price: number;
    };
    professional?: {
      id: string;
      firstName: string;
      lastName: string;
      email: string;
      phone?: string;
      specialties: string[];
    };
    isParallel: boolean;
    scheduledStart?: string;
    scheduledEnd?: string;
  }>;
  addons: Array<{
    id: string;
    name: string;
    quantity: number;
    price: number;
    duration: number;
  }>;
  rawAddons?: any; // Raw backend data for transformation
  date: string;
  time: string;
  status: AppointmentStatus;
  /** Euros. */
  price: number;
  notes: string;
  /** Who is coming, when an online booking was made for somebody else than the client. */
  bookedForName?: string | null;
  /** The salon's location it is at (multi-local); null for most salons. */
  locationId?: string | null;
  /** This appointment's own rate; null when it takes the professional's. 0 is a rate. */
  commissionRate?: number | null;
  /** The professional's usual rate (null: the salon's default). */
  professionalCommissionRate?: number | null;
  depositRequired?: boolean;
  /** Cents. */
  depositAmount?: number | null;
  depositPaid?: boolean;
  /** Cents: what the visit adds up to (the server's sum). */
  totalAmount?: number;
  /**
   * Cents of money, tax included: what the visit is charged. Equal to
   * totalAmount when the salon's prices include the tax; base + tax when
   * they are the base (payments/appointment-charge.ts on the server).
   */
  chargeTotal?: number;
  /** Cents of money still to pay (chargeTotal - amountPaid). */
  amountDue?: number;
  /** Cents of money (tax included). */
  amountPaid?: number;
  /** "deposit" (señal) or "full" when it was paid online when booking. */
  onlinePaymentKind?: string | null;
  /** Held for her online payment until then (ISO). */
  paymentHoldUntil?: string | null;
  paymentStatus?: string;
  /** What was paid online and given back (cents); see lib/online-booking-state. */
  onlinePayment?: {
    paidCents: number;
    refundedCents: number;
    refundPendingCents: number;
    refundFailed: boolean;
    refundedAt: string | null;
  } | null;
  createdAt: string;
  updatedAt: string;
  activity?: Array<{
    timestamp: string;
    action: string;
    details?: string;
  }>;
}

export interface AppointmentDrawerProps {
  appointmentId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAppointmentUpdated?: () => void;
  refreshKey?: number;
  /** Enter edit mode as soon as the appointment has loaded ("Editar" from its detail page). */
  startInEditMode?: boolean;
}

/**
 * `transformAddons` and the other drawer-specific helpers live in
 * `appointment-drawer.utils.ts`. The Appointment type was moved here
 * as part of the Phase 1/2 refactor (re-exports the original
 * inline interface verbatim so behaviour is preserved).
 */