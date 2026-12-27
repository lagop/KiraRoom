// components/calendar/types.ts
export type Professional = {
  id: string;
  name: string;
  avatarUrl?: string;
  /** Staff are sent the salon's inactive professionals too. */
  isActive?: boolean;
  /** `[{ day: "monday", openTime: "09:00", closeTime: "18:00" }]`, when known. */
  workingHours?: unknown[];
  /** Their panel login, when they have one and the caller may see it. */
  userId?: string | null;
};

export type Appointment = {
  /** The block's id: the appointment's, or "<appointmentId>-<index>" per service. */
  id: string;
  /** The appointment it belongs to (block ids cannot be parsed: UUIDs have dashes). */
  appointmentId?: string;
  professionalId: string;
  clientName?: string;
  serviceName?: string;
  start: string; // ISO
  end: string; // ISO
  type: "appointment" | "lunch" | "blocked";
  isMultiService?: boolean;
  status?: string;
  appointmentServiceId?: string; // ID of the AppointmentService for multi-service appointments
  /** Runs alongside the other services of the visit (e.g. while a colour sets). */
  isParallel?: boolean;
  notes?: string;
  depositRequired?: boolean;
  depositAmount?: number;
  commissionRate?: number;
  /** The visit's location (multi-local), for the agenda's location filter. */
  locationId?: string | null;
  /** The onboarding test booking: tagged «Prueba» in the agenda. */
  isTest?: boolean;
};

export type TimeSlot = {
  hour: number;
  minute: number;
};
