import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { SalonCopilotToolsService } from './salon-copilot-tools';
import { ActionApprovalService } from '../action-approval.service';
import { OUTSIDE_HOURS, SCHEDULE_CONFLICT } from '../../appointments/reschedule-check';

/**
 * create_appointment / cancel_appointment: the copilot books and cancels
 * through the agenda's own paths (AppointmentsService.previewStaffBooking,
 * createByStaff, previewCancellation, cancel), so the rules are the panel's.
 * These specs pin what the copilot adds on top: the drawer's limits
 * (a professional's clients, the señal), the professional it resolves, the
 * nearest free times on a taken slot, the cards, and that an approval runs
 * the agenda's path again and only once. The fake ids are plain patterns.
 */

const TENANT = 'tenant-copilot';
const OTHER_TENANT = 'tenant-elsewhere';
const ANA = { id: '11111111-1111-4111-8111-111111111111', userId: 'u-ana', firstName: 'Ana', lastName: 'Ruiz' };
const BEA = { id: '22222222-2222-4222-8222-222222222222', userId: 'u-bea', firstName: 'Bea', lastName: 'Sanz' };
const CUT = '33333333-3333-4333-8333-333333333333';
const COLOUR = '44444444-4444-4444-8444-444444444444';
const LUCIA = '55555555-5555-4555-8555-555555555555'; // Ana's client
const OTHERS_CLIENT = '66666666-6666-4666-8666-666666666666'; // only Bea's
const APPT = '77777777-7777-4777-8777-777777777777';
const DAY = '2030-12-02';

function makePrisma(opts: { phoneOwner?: string | null } = {}): any {
  const professionals = [ANA, BEA].map((p) => ({ ...p, tenantId: TENANT, isActive: true, services: [] }));
  const clients = [
    { id: LUCIA, tenantId: TENANT, firstName: 'Lucía', lastName: 'Pérez', reach: [ANA.id] },
    { id: OTHERS_CLIENT, tenantId: TENANT, firstName: 'Marta', lastName: 'Gil', reach: [BEA.id] },
  ];
  return {
    tenant: { findUnique: jest.fn(async () => ({ timezone: 'Europe/Madrid' })) },
    professional: {
      findFirst: jest.fn(async ({ where }: any) =>
        professionals.find((p) => p.tenantId === where.tenantId && p.userId === where.user?.id) ?? null,
      ),
      findMany: jest.fn(async ({ where }: any) =>
        professionals.filter((p) => p.tenantId === where.tenantId && (!where.id?.in || where.id.in.includes(p.id))),
      ),
    },
    client: {
      findFirst: jest.fn(async ({ where }: any) => {
        const reachOf = where.appointments?.some?.professionalId;
        return (
          clients.find(
            (c) => c.id === where.id && c.tenantId === where.tenantId && (!reachOf || c.reach.includes(reachOf)),
          ) ?? null
        );
      }),
    },
    // findClientIdByPhone
    $queryRaw: jest.fn(async () => (opts.phoneOwner ? [{ id: opts.phoneOwner }] : [])),
  };
}

const preview = (over: Record<string, unknown> = {}) => ({
  client: { id: LUCIA, firstName: 'Lucía', lastName: 'Pérez', phone: '+34600111222', isNew: false },
  professional: { id: ANA.id, firstName: 'Ana', lastName: 'Ruiz' },
  otherProfessionals: [],
  services: ['Corte', 'Color'],
  day: DAY,
  time: '10:00',
  durationMinutes: 90,
  status: 'pending',
  chargeTotalCents: 6500,
  currency: 'EUR',
  depositCents: null,
  notices: { email: true, sms: true, whatsapp: true },
  ...over,
});

function makeAppointments(over: Record<string, jest.Mock> = {}): any {
  return {
    previewStaffBooking: jest.fn(async () => preview()),
    createByStaff: jest.fn(async (dto: any) => ({
      id: 'apt-new',
      status: 'pending',
      clientId: dto.clientId ?? 'c-new',
      scheduledDate: new Date(`${dto.scheduledDate}T00:00:00.000Z`),
      scheduledTime: dto.scheduledTime,
      client: { firstName: 'Lucía', lastName: 'Pérez' },
      professional: { firstName: 'Ana' },
    })),
    previewCancellation: jest.fn(async () => ({
      appointmentId: APPT,
      status: 'confirmed',
      client: { id: LUCIA, firstName: 'Lucía', lastName: 'Pérez' },
      professional: { id: ANA.id, firstName: 'Ana' },
      services: ['Corte'],
      day: DAY,
      time: '12:00',
      past: false,
      awaitingOnlinePayment: false,
      onlinePaidCents: 1000,
      refundCents: 1000,
      otherPaidCents: 0,
      notices: { email: true, sms: false, whatsapp: false },
      offeredToWaitList: true,
    })),
    cancel: jest.fn(async () => ({
      id: APPT,
      status: 'cancelled',
      scheduledDate: new Date(`${DAY}T00:00:00.000Z`),
      scheduledTime: '12:00',
      client: { firstName: 'Lucía' },
      onlineRefund: { refundedCents: 1000, failed: 0 },
    })),
    getAvailableSlots: jest.fn(async () => []),
    ...over,
  };
}

const ctx = (prisma: any, role: string, userId = 'u-owner', tenantId = TENANT) => ({ prisma, tenantId, userId, role: role as any });
const BOOK = { clientId: LUCIA, services: [{ serviceId: CUT }, { serviceId: COLOUR }], date: DAY, time: '10:00' };

describe('create_appointment: who may book whom (the panel drawer and route)', () => {
  it('a professional books on her own agenda: no professional is sent, the panel fills hers in', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments();
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    expect(await svc.approvalPrecheck('create_appointment', BOOK, ctx(prisma, 'staff', ANA.userId))).toBeNull();
    const [dto, user] = appointments.previewStaffBooking.mock.calls[0];
    expect(dto.professionalId).toBeUndefined();
    expect(dto.services).toEqual([
      { serviceId: CUT, isParallel: false },
      { serviceId: COLOUR, isParallel: false },
    ]);
    expect(user).toEqual({ id: ANA.userId, tenantId: TENANT, role: 'staff' });
  });

  it('a professional only books clients she has attended (her client list), or a new one', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments();
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    const res: any = await svc.approvalPrecheck(
      'create_appointment',
      { ...BOOK, clientId: OTHERS_CLIENT },
      ctx(prisma, 'staff', ANA.userId),
    );
    expect(res).toMatchObject({ error: 'forbidden' });
    expect(appointments.previewStaffBooking).not.toHaveBeenCalled();
    // Executed anyway (an approval from before): refused the same way.
    const run: any = await svc.execute('create_appointment', { ...BOOK, clientId: OTHERS_CLIENT }, ctx(prisma, 'staff', ANA.userId));
    expect(run.error).toBe('forbidden');
    expect(appointments.createByStaff).not.toHaveBeenCalled();
  });

  it('a professional not linked to a professional record books nothing', async () => {
    const prisma = makePrisma();
    const svc = new SalonCopilotToolsService(prisma, undefined, makeAppointments());
    const res: any = await svc.approvalPrecheck('create_appointment', BOOK, ctx(prisma, 'staff', 'u-nobody'));
    expect(res.error).toBe('forbidden');
  });

  it('her booking on a colleague is the agenda’s call (cross-booking setting): its refusal comes back', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments({
      previewStaffBooking: jest.fn(async () => {
        throw new ForbiddenException('Los profesionales solo pueden crear citas para sí mismos');
      }),
    });
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    const res: any = await svc.approvalPrecheck(
      'create_appointment',
      { ...BOOK, professional: 'Bea' },
      ctx(prisma, 'staff', ANA.userId),
    );
    expect(res).toEqual({ error: 'forbidden', message: 'Los profesionales solo pueden crear citas para sí mismos' });
    expect(appointments.previewStaffBooking.mock.calls[0][0].professionalId).toBe(BEA.id);
  });

  it('the salon’s management books for anyone, named by name', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments();
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    expect(await svc.approvalPrecheck('create_appointment', { ...BOOK, professional: 'bea' }, ctx(prisma, 'owner'))).toBeNull();
    expect(appointments.previewStaffBooking.mock.calls[0][0].professionalId).toBe(BEA.id);
    expect(appointments.previewStaffBooking.mock.calls[0][1]).toEqual({ id: 'u-owner', tenantId: TENANT, role: 'owner' });
  });

  it('a manager without her own agenda must say who: the free ones are listed', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments({
      previewStaffBooking: jest.fn(async (dto: any) => {
        if (dto.professionalId === ANA.id) throw new ConflictException({ code: SCHEDULE_CONFLICT, message: 'Ana ya tiene una cita' });
        return preview({ professional: { id: BEA.id, firstName: 'Bea', lastName: 'Sanz' } });
      }),
    });
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    const res: any = await svc.approvalPrecheck('create_appointment', BOOK, ctx(prisma, 'admin'));
    expect(res.error).toBe('choose_professional');
    expect(res.freeProfessionals).toEqual([{ professionalId: BEA.id, name: 'Bea Sanz' }]);
  });

  it('«cualquiera» is frozen into the first free professional before the card', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments({
      previewStaffBooking: jest.fn(async (dto: any) => {
        if (dto.professionalId === ANA.id) throw new ConflictException({ code: SCHEDULE_CONFLICT, message: 'ocupada' });
        return preview();
      }),
    });
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    const frozen: any = await svc.approvalInput('create_appointment', { ...BOOK, professional: 'Cualquiera' }, ctx(prisma, 'owner'));
    expect(frozen.professionalId).toBe(BEA.id);
    expect(frozen).not.toHaveProperty('professional');
    // Other tools are left as they are.
    const other = { appointmentId: APPT };
    expect(await svc.approvalInput('cancel_appointment', other, ctx(prisma, 'owner'))).toBe(other);
  });

  it('only the salon’s management records a señal, in cents as the drawer sends it', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments();
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    const staff: any = await svc.approvalPrecheck('create_appointment', { ...BOOK, depositEuros: 10 }, ctx(prisma, 'staff', ANA.userId));
    expect(staff).toEqual({ error: 'forbidden', message: 'Solo la dirección del salón puede pedir una señal.' });

    await svc.approvalPrecheck('create_appointment', { ...BOOK, professional: ANA.id, depositEuros: 12.5 }, ctx(prisma, 'owner'));
    expect(appointments.previewStaffBooking.mock.calls[0][0]).toMatchObject({ depositRequired: true, depositAmount: 1250 });
  });

  it('roles the agenda does not let book (platform support, a client) get nothing', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments();
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    for (const role of ['saas_owner', 'client']) {
      expect(await svc.approvalPrecheck('create_appointment', BOOK, ctx(prisma, role))).toMatchObject({ error: 'forbidden' });
      expect(await svc.execute('create_appointment', BOOK, ctx(prisma, role))).toMatchObject({ error: 'forbidden' });
    }
    expect(appointments.previewStaffBooking).not.toHaveBeenCalled();
    expect(appointments.createByStaff).not.toHaveBeenCalled();
  });

  it('another salon’s professional or client is not found (the salon is the session’s, never the input’s)', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments({
      previewStaffBooking: jest.fn(async () => {
        throw new NotFoundException('Cliente no encontrado');
      }),
    });
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    const elsewhere = ctx(prisma, 'owner', 'u-owner', OTHER_TENANT);
    const res: any = await svc.approvalPrecheck('create_appointment', { ...BOOK, professional: ANA.id }, elsewhere);
    expect(res.error).toBe('professional_not_found');
    expect(appointments.previewStaffBooking).not.toHaveBeenCalled();
    // A client of another salon: the agenda refuses it, in the session's salon.
    const own = await svc.approvalPrecheck('create_appointment', { ...BOOK, professional: ANA.id, clientId: OTHERS_CLIENT }, ctx(prisma, 'owner'));
    expect(own).toEqual({ error: 'invalid_input', message: 'Cliente no encontrado' });
    expect(appointments.previewStaffBooking.mock.calls[0][1].tenantId).toBe(TENANT);
  });
});

describe('create_appointment: a taken slot is not proposed', () => {
  it('returns the nearest free times the agenda would take, the asked day first', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments({
      getAvailableSlots: jest.fn(async (_t: string, date: Date) =>
        date.toISOString().startsWith(DAY)
          ? ['09:00', '10:00', '10:30', '11:00', '16:00'].map((time) => ({ time, isAvailable: true }))
          : [{ time: '09:30', isAvailable: true }],
      ),
      previewStaffBooking: jest.fn(async (dto: any) => {
        // 10:00 overlaps; 10:30 is outside her hours for a 90-minute visit.
        if (dto.scheduledTime === '10:00') throw new ConflictException({ code: SCHEDULE_CONFLICT, message: 'Ana ya tiene una cita a las 10:00' });
        if (dto.scheduledTime === '10:30') throw new ConflictException({ code: OUTSIDE_HOURS, message: 'fuera de horario' });
        return preview();
      }),
    });
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    svc.now = () => new Date('2030-12-01T09:00:00Z');
    const res: any = await svc.approvalPrecheck('create_appointment', BOOK, ctx(prisma, 'staff', ANA.userId));
    expect(res.error).toBe('slot_unavailable');
    expect(res.message).toBe('Ana ya tiene una cita a las 10:00');
    // 10:30 is nearest but refused; 09:00 and 11:00 are as near (earlier first); then 16:00.
    expect(res.alternatives.map((a: any) => `${a.date} ${a.time}`)).toEqual([`${DAY} 09:00`, `${DAY} 11:00`, `${DAY} 16:00`]);
    expect(res.alternatives[0]).toMatchObject({ professionalId: ANA.id, professionalFirstName: 'Ana' });
    expect(appointments.createByStaff).not.toHaveBeenCalled();
  });

  it('at approval time the agenda checks again: a slot taken meanwhile books nothing and offers others', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments({
      createByStaff: jest.fn(async () => {
        throw new ConflictException({ code: SCHEDULE_CONFLICT, message: 'Ana ya tiene una cita a las 10:00' });
      }),
      getAvailableSlots: jest.fn(async () => [{ time: '12:00', isAvailable: true }]),
    });
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    svc.now = () => new Date('2030-12-01T09:00:00Z');
    const res: any = await svc.execute('create_appointment', { ...BOOK, professionalId: ANA.id }, ctx(prisma, 'owner'));
    expect(res.error).toBe('slot_unavailable');
    expect(res.message).toMatch(/^Ese hueco ya no está libre: .*No se ha creado nada\. Libre cerca: lunes, 2 de diciembre a las 12:00 con Ana, /);
    expect(res.alternatives[0]).toMatchObject({ date: DAY, time: '12:00' });
  });
});

describe('create_appointment: a new client', () => {
  const fresh = (over: Record<string, unknown> = {}) => ({
    services: [{ serviceId: CUT }],
    date: DAY,
    time: '10:00',
    newClient: { firstName: 'Nuria', phone: '600 123 456', ...over },
  });

  it('needs her phone, checked as the panel checks it', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments();
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    const c = ctx(prisma, 'staff', ANA.userId);
    expect(await svc.approvalPrecheck('create_appointment', fresh({ phone: '' }), c)).toMatchObject({ error: 'missing_phone' });
    expect(await svc.approvalPrecheck('create_appointment', fresh({ phone: '12' }), c)).toEqual({
      error: 'invalid_input',
      message: 'Introduce un teléfono válido (al menos 9 cifras)',
    });
    expect(appointments.previewStaffBooking).not.toHaveBeenCalled();
  });

  it('is created with the booking, in the agenda’s transaction (clientInfo), and shown as new on the card', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments({
      previewStaffBooking: jest.fn(async () =>
        preview({ client: { id: null, firstName: 'Nuria', lastName: '', phone: '+34600123456', isNew: true }, services: ['Corte'] }),
      ),
    });
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    const c = ctx(prisma, 'staff', ANA.userId);
    expect(await svc.approvalPrecheck('create_appointment', fresh(), c)).toBeNull();
    expect(appointments.previewStaffBooking.mock.calls[0][0].clientInfo).toEqual({ firstName: 'Nuria', lastName: '', phone: '600 123 456' });
    const card = await svc.approvalPreview('create_appointment', fresh(), c);
    expect(card).toMatch(/Clienta nueva: Nuria, tel\. \+34600123456 \(se crea su ficha\)/);
    await svc.execute('create_appointment', fresh(), c);
    expect(appointments.createByStaff.mock.calls[0][0].clientInfo).toMatchObject({ firstName: 'Nuria', phone: '600 123 456' });
  });

  it('is not created twice: a phone the salon already has points to that client', async () => {
    const prisma = makePrisma({ phoneOwner: LUCIA });
    const svc = new SalonCopilotToolsService(prisma, undefined, makeAppointments());
    const mine: any = await svc.approvalPrecheck('create_appointment', fresh(), ctx(prisma, 'staff', ANA.userId));
    expect(mine).toMatchObject({ error: 'client_exists', clientId: LUCIA, name: 'Lucía Pérez' });
    // Not one of hers: the professional is not told who it is.
    const prisma2 = makePrisma({ phoneOwner: OTHERS_CLIENT });
    const svc2 = new SalonCopilotToolsService(prisma2, undefined, makeAppointments());
    const theirs: any = await svc2.approvalPrecheck('create_appointment', fresh(), ctx(prisma2, 'staff', ANA.userId));
    expect(theirs.error).toBe('client_exists');
    expect(theirs).not.toHaveProperty('clientId');
    expect(theirs.message).not.toMatch(/Marta/);
  });
});

describe('create_appointment: the card and the result', () => {
  it('the card says who, what, with whom, when, the price, the señal and how she is told', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments({
      previewStaffBooking: jest.fn(async () => preview({ depositCents: 1000 })),
    });
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    const card = await svc.approvalPreview('create_appointment', { ...BOOK, professionalId: ANA.id }, ctx(prisma, 'owner'));
    expect(card).toBe(
      [
        'Crear una cita. Clienta: Lucía P. (tel. ···· 222).',
        'Servicios: Corte + Color · 90 min',
        'Profesional: Ana Ruiz',
        'Cuándo: lunes, 2 de diciembre a las 10:00 (hora del salón)',
        'Precio: 65,00 €',
        'Señal: 10,00 €, anotada en la cita (no se envía enlace de pago, como al crearla desde la agenda).',
        'Aviso a la clienta: por email y SMS; el WhatsApp, cuando confirmes la cita.',
        'Queda pendiente de confirmar, como las citas que creas desde la agenda.',
      ].join('\n'),
    );
  });

  it('approved, it books through the agenda’s createByStaff with the frozen booking', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments();
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    const res: any = await svc.execute('create_appointment', { ...BOOK, professionalId: BEA.id, notes: 'Trae foto' }, ctx(prisma, 'owner'));
    expect(appointments.createByStaff).toHaveBeenCalledTimes(1);
    expect(appointments.createByStaff.mock.calls[0][0]).toMatchObject({
      clientId: LUCIA,
      serviceId: CUT,
      professionalId: BEA.id,
      scheduledDate: DAY,
      scheduledTime: '10:00',
      notes: 'Trae foto',
      services: [
        { serviceId: CUT, professionalId: BEA.id, isParallel: false },
        { serviceId: COLOUR, professionalId: BEA.id, isParallel: false },
      ],
    });
    expect(res).toMatchObject({ ok: true, appointmentId: 'apt-new', status: 'pending' });
    expect(res.message).toBe('Cita creada: Lucía Pérez, lunes, 2 de diciembre a las 10:00 con Ana. Queda pendiente de confirmar.');
  });
});

describe('cancel_appointment', () => {
  const CANCEL = { appointmentId: APPT, reason: 'Nos has avisado de que no te encuentras bien' };

  it('a professional cannot cancel a colleague’s appointment (the cancel route answers 404 to her)', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments({
      previewCancellation: jest.fn(async () => {
        throw new NotFoundException('Cita no encontrada');
      }),
      cancel: jest.fn(async () => {
        throw new NotFoundException('Cita no encontrada');
      }),
    });
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    expect(await svc.approvalPrecheck('cancel_appointment', CANCEL, ctx(prisma, 'staff', ANA.userId))).toEqual({
      error: 'forbidden',
      message: 'Solo puedes cancelar tus propias citas.',
    });
    // Another salon's appointment for the management: not found, nothing done.
    expect(await svc.approvalPrecheck('cancel_appointment', CANCEL, ctx(prisma, 'owner', 'u-owner', OTHER_TENANT))).toMatchObject({
      error: 'appointment_not_found',
    });
    expect(appointments.previewCancellation.mock.calls[1][0].tenantId).toBe(OTHER_TENANT);
  });

  it('a completed or already cancelled appointment is refused by the status table', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments({
      previewCancellation: jest.fn(async () => {
        throw new ConflictException({ code: 'INVALID_STATUS_TRANSITION', message: 'Una cita completada no puede pasar a cancelada.' });
      }),
    });
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    expect(await svc.approvalPrecheck('cancel_appointment', CANCEL, ctx(prisma, 'owner'))).toEqual({
      error: 'invalid_status',
      message: 'Una cita completada no puede pasar a cancelada.',
    });
  });

  it('the card says what is refunded, who is told and the wait list, from the agenda’s preview', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments();
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    const card = await svc.approvalPreview('cancel_appointment', CANCEL, ctx(prisma, 'owner'));
    expect(card).toBe(
      [
        'Cancelar la cita de Lucía P. con Ana: lunes, 2 de diciembre, 12:00 (Corte).',
        'Motivo, que va en el aviso a la clienta: «Nos has avisado de que no te encuentras bien»',
        'Pago online: se le devuelven 10,00 € automáticamente.',
        'Aviso a la clienta: por email.',
        'El hueco se ofrece a la lista de espera, como al cancelar desde la agenda.',
      ].join('\n'),
    );
    expect(appointments.previewCancellation).toHaveBeenCalledWith(
      { id: 'u-owner', tenantId: TENANT, role: 'owner' },
      APPT,
      { keepOnlinePayment: false },
    );
  });

  it('a late cancellation keeps the online payment when asked, as the panel’s checkbox', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments({
      previewCancellation: jest.fn(async () => ({
        ...(await makeAppointments().previewCancellation()),
        refundCents: 0,
        past: true,
        offeredToWaitList: false,
        otherPaidCents: 2000,
        notices: { email: false, sms: false, whatsapp: false },
      })),
      cancel: jest.fn(async () => ({
        id: APPT,
        status: 'cancelled',
        scheduledDate: new Date(`${DAY}T00:00:00.000Z`),
        scheduledTime: '12:00',
        client: { firstName: 'Lucía' },
      })),
    });
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    const input = { appointmentId: APPT, keepOnlinePayment: true };
    const card = await svc.approvalPreview('cancel_appointment', input, ctx(prisma, 'admin'));
    expect(card).toContain('Pago online: te quedas los 10,00 € (cancelación tardía); no se le devuelve nada.');
    expect(card).toContain('Cobrado en Caja: 20,00 €. Cancelar no lo devuelve; si toca, hazlo desde Caja.');
    expect(card).toContain('Aviso a la clienta: ninguno');
    expect(card).toContain('La hora de la cita ya ha pasado');
    const res: any = await svc.execute('cancel_appointment', input, ctx(prisma, 'admin'));
    expect(appointments.cancel).toHaveBeenCalledWith({ id: 'u-owner', tenantId: TENANT, role: 'admin' }, APPT, undefined, {
      keepOnlinePayment: true,
    });
    expect(res).toMatchObject({ ok: true, status: 'cancelled' });
    expect(res).not.toHaveProperty('refundedCents');
  });

  it('approved, it cancels through the agenda’s cancel, which refunds; the result says how much', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments();
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    const res: any = await svc.execute('cancel_appointment', CANCEL, ctx(prisma, 'staff', ANA.userId));
    expect(appointments.cancel).toHaveBeenCalledWith(
      { id: ANA.userId, tenantId: TENANT, role: 'staff' },
      APPT,
      CANCEL.reason,
      {},
    );
    expect(res).toMatchObject({ ok: true, refundedCents: 1000, refundFailed: 0 });
    expect(res.message).toBe(
      'Cita cancelada: Lucía, lunes, 2 de diciembre a las 12:00. Se le han devuelto 10,00 € (puede tardar unos días en verlo en su tarjeta).',
    );
  });

  it('cancelling twice is refused by the agenda: nothing is cancelled again', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments({
      cancel: jest.fn(async () => {
        throw new ConflictException({ code: 'INVALID_STATUS_TRANSITION', message: 'La cita ya está cancelada.' });
      }),
    });
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    const res: any = await svc.execute('cancel_appointment', CANCEL, ctx(prisma, 'owner'));
    expect(res).toEqual({ error: 'invalid_status', message: 'La cita ya está cancelada. No se ha cancelado nada.' });
  });

  it('a reason too long for the notice is refused as the cancel route refuses it', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments();
    const svc = new SalonCopilotToolsService(prisma, undefined, appointments);
    const res: any = await svc.approvalPrecheck('cancel_appointment', { appointmentId: APPT, reason: 'x'.repeat(1001) }, ctx(prisma, 'owner'));
    expect(res.error).toBe('invalid_input');
    expect(appointments.previewCancellation).not.toHaveBeenCalled();
  });
});

describe('approving a booking or a cancellation runs it once', () => {
  /** The approvals' table on the same database as the tools (approveAndExecute passes its prisma on). */
  function approvals(prisma: any, toolName: string, toolInput: unknown, tools: SalonCopilotToolsService, userId = 'u-owner') {
    const row: any = {
      id: 'ap-1',
      userId,
      tenantId: TENANT,
      status: 'pending',
      toolName,
      toolInput,
      preview: 'card',
      expiresAt: new Date(Date.now() + 60_000),
      resolvedAt: null,
      resultSnapshot: null,
    };
    prisma.actionApproval = {
      findUnique: jest.fn(async () => ({ ...row })),
      updateMany: jest.fn(async ({ where, data }: any) => {
        if (where.status && row.status !== where.status) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      }),
      update: jest.fn(async ({ data }: any) => Object.assign(row, data) && { ...row }),
    };
    return { svc: new ActionApprovalService(prisma, tools), row };
  }
  const owner = { tenantId: TENANT, role: 'owner', userId: 'u-owner' };

  it('a double tap on Aprobar books one appointment', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments();
    const tools = new SalonCopilotToolsService(prisma, undefined, appointments);
    const { svc, row } = approvals(prisma, 'create_appointment', { ...BOOK, professionalId: ANA.id }, tools);
    const results = await Promise.allSettled([
      svc.approveAndExecute('ap-1', 'u-owner', owner),
      svc.approveAndExecute('ap-1', 'u-owner', owner),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(appointments.createByStaff).toHaveBeenCalledTimes(1);
    expect(row.status).toBe('executed');
  });

  it('a double tap on Aprobar cancels once', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments();
    const tools = new SalonCopilotToolsService(prisma, undefined, appointments);
    const { svc } = approvals(prisma, 'cancel_appointment', { appointmentId: APPT }, tools);
    await Promise.allSettled([
      svc.approveAndExecute('ap-1', 'u-owner', owner),
      svc.approveAndExecute('ap-1', 'u-owner', owner),
    ]);
    expect(appointments.cancel).toHaveBeenCalledTimes(1);
  });

  it('a permission lost before approving is a refusal, not a booking', async () => {
    const prisma = makePrisma();
    const appointments = makeAppointments();
    const tools = new SalonCopilotToolsService(prisma, undefined, appointments);
    // Proposed by Ana while she managed the salon; approved after she went
    // back to being a professional, who never attended this client.
    const { svc } = approvals(prisma, 'create_appointment', { ...BOOK, clientId: OTHERS_CLIENT }, tools, ANA.userId);
    const res = await svc.approveAndExecute('ap-1', ANA.userId, { tenantId: TENANT, role: 'staff', userId: ANA.userId });
    expect(res.status).toBe('rejected');
    expect(appointments.createByStaff).not.toHaveBeenCalled();
  });
});
