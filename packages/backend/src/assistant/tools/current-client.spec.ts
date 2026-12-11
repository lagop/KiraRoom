import { CURRENT_CLIENT_LOOKAHEAD_MINUTES, SalonCopilotToolsService, clockToMinutes, pickCurrentAppointments } from './salon-copilot-tools';
import { AssistantTierService } from '../assistant-tier.service';

/**
 * «Clienta actual», the quick button of the Copilot on the phone: the client
 * of the appointment going on now (or starting within 15 minutes) for the
 * signed-in professional, decided by the clock and the agenda (not by the
 * model), with her file as get_client_360 gives it.
 */

// Fictitious salon: "Salón Prueba", professionals Lucía (pro-lucia) and Nora (pro-nora).
const TODAY = '2026-12-11';
const DAY = new Date(`${TODAY}T00:00:00.000Z`);

type Appt = {
  id: string;
  professionalId: string;
  clientId: string;
  scheduledTime: string;
  endTime: string;
  duration: number;
  status: string;
};

const CLIENTS: Record<string, { id: string; firstName: string; lastName: string }> = {
  'c-ana': { id: 'c-ana', firstName: 'Ana', lastName: 'Prueba' },
  'c-eva': { id: 'c-eva', firstName: 'Eva', lastName: 'Ejemplo' },
};
const PROS: Record<string, { id: string; firstName: string }> = {
  'pro-lucia': { id: 'pro-lucia', firstName: 'Lucía' },
  'pro-nora': { id: 'pro-nora', firstName: 'Nora' },
};

function makePrisma(appointments: Appt[], opts: { userPro?: Record<string, string> } = {}) {
  const userPro = opts.userPro ?? { 'u-lucia': 'pro-lucia', 'u-nora': 'pro-nora' };
  const calls: any[] = [];
  const toRow = (a: Appt) => ({
    ...a,
    scheduledDate: DAY,
    totalAmount: 0,
    client: CLIENTS[a.clientId],
    professional: PROS[a.professionalId],
    serviceName: a.id === 'a-now' ? 'Mechas' : 'Corte',
    service: null,
    services: [],
  });
  const prisma: any = {
    tenant: {
      findUnique: jest.fn(async () => ({ timezone: 'UTC', openingHours: null, fiscalSettings: null })),
    },
    professional: {
      findFirst: jest.fn(async ({ where }: any) => {
        if (where.user?.id) {
          const id = userPro[where.user.id];
          return id ? { id } : null;
        }
        if (where.id) return where.tenantId === 't-1' && PROS[where.id] ? { id: where.id } : null;
        return null;
      }),
    },
    appointment: {
      findMany: jest.fn(async (args: any) => {
        calls.push(args);
        const w = args.where;
        let rows = appointments;
        if (w.clientId) {
          // get_client_360's history: her visits, today's included.
          rows = [
            ...appointments.filter((a) => a.clientId === w.clientId),
            { id: 'a-old', professionalId: 'pro-lucia', clientId: w.clientId, scheduledTime: '10:00', endTime: '11:00', duration: 60, status: 'completed' },
          ];
          return rows.map((a) => ({ ...toRow(a), scheduledDate: a.id === 'a-old' ? new Date('2026-10-01T00:00:00Z') : DAY }));
        }
        if (typeof w.professionalId === 'string') rows = rows.filter((a) => a.professionalId === w.professionalId);
        return rows.filter((a) => w.status.in.includes(a.status)).map(toRow);
      }),
      count: jest.fn(async () => 1),
    },
    client: {
      findFirst: jest.fn(async ({ where }: any) => {
        const c = CLIENTS[where.id];
        return c ? { ...c, email: null, phone: '600000000', allergies: ['PPD'], totalSpent: 0 } : null;
      }),
    },
  };
  return { prisma, calls };
}

/** The service with its clock at HH:MM today (the salon in UTC). */
function svcAt(prisma: any, hhmm: string) {
  const svc = new SalonCopilotToolsService(prisma);
  svc.now = () => new Date(`${TODAY}T${hhmm}:00.000Z`);
  return svc;
}

const ctx = (prisma: any, userId: string, role = 'staff') => ({ prisma, tenantId: 't-1', userId, role }) as any;

const APPTS: Appt[] = [
  { id: 'a-now', professionalId: 'pro-lucia', clientId: 'c-ana', scheduledTime: '10:00', endTime: '11:00', duration: 60, status: 'confirmed' },
  { id: 'a-later', professionalId: 'pro-lucia', clientId: 'c-eva', scheduledTime: '12:00', endTime: '12:30', duration: 30, status: 'confirmed' },
  { id: 'a-nora', professionalId: 'pro-nora', clientId: 'c-eva', scheduledTime: '10:15', endTime: '11:15', duration: 60, status: 'in_progress' },
];

describe('pickCurrentAppointments', () => {
  const rows = [
    { id: 'x', scheduledTime: '09:00', endTime: '09:45', duration: 45, status: 'confirmed' },
    { id: 'y', scheduledTime: '10:00', endTime: '11:00', duration: 60, status: 'confirmed' },
    { id: 'z', scheduledTime: '11:10', endTime: '11:40', duration: 30, status: 'pending' },
  ];
  it('takes the appointment whose time is running now', () => {
    const { current, next } = pickCurrentAppointments(rows, 10 * 60 + 20);
    expect(current.map((r) => r.id)).toEqual(['y']);
    expect(next?.id).toBe('z');
  });
  it('failing that, one starting within 15 minutes', () => {
    expect(pickCurrentAppointments(rows, 10 * 60 + 58).current.map((r) => r.id)).toEqual(['y']);
    expect(pickCurrentAppointments(rows, 11 * 60).current.map((r) => r.id)).toEqual(['z']);
    expect(CURRENT_CLIENT_LOOKAHEAD_MINUTES).toBe(15);
  });
  it('nothing now nor within 15 minutes: none, and the next one of the day', () => {
    const { current, next } = pickCurrentAppointments(rows, 8 * 60);
    expect(current).toEqual([]);
    expect(next?.id).toBe('x');
  });
  it('one marked in progress counts even when it runs late', () => {
    const late = [{ id: 'w', scheduledTime: '09:00', endTime: '09:30', duration: 30, status: 'in_progress' }];
    expect(pickCurrentAppointments(late, 10 * 60).current.map((r) => r.id)).toEqual(['w']);
  });
  it('reads HH:MM and refuses anything else', () => {
    expect(clockToMinutes('09:05')).toBe(545);
    expect(clockToMinutes('25:00')).toBeNull();
    expect(clockToMinutes('')).toBeNull();
  });
});

describe('get_current_client', () => {
  it("a professional gets her own client in the chair, today's services, and her file without today's visit", async () => {
    const { prisma, calls } = makePrisma(APPTS);
    const res: any = await svcAt(prisma, '10:20').execute('get_current_client', {}, ctx(prisma, 'u-lucia'));

    expect(res.found).toBe(true);
    expect(res.phase).toBe('in_progress');
    expect(res.today).toMatchObject({ appointmentId: 'a-now', time: '10:00', clientFirstName: 'Ana', services: ['Mechas'] });
    expect(res.client).toMatchObject({ id: 'c-ana', name: 'Ana Prueba', allergies: ['PPD'], hasPhone: true });
    // Her history, not the visit going on now.
    expect(res.client.visits.map((v: any) => v.id)).toEqual(['a-old']);
    // A professional never sees amounts (get_client_360's rule).
    expect(JSON.stringify(res)).not.toMatch(/totalEur|totalSpent/);
    // Only her own appointments, today, in the salon, the test booking left out.
    expect(calls[0].where).toMatchObject({
      tenantId: 't-1',
      isTest: false,
      professionalId: 'pro-lucia',
      scheduledDate: { gte: DAY },
    });
  });

  it('a client arriving within 15 minutes counts, with how long until she starts', async () => {
    const { prisma } = makePrisma(APPTS);
    const res: any = await svcAt(prisma, '11:50').execute('get_current_client', {}, ctx(prisma, 'u-lucia'));
    expect(res).toMatchObject({ found: true, phase: 'starting_soon', startsInMinutes: 10 });
    expect(res.today.clientFirstName).toBe('Eva');
  });

  it('nobody now: says so, with the next appointment of the day', async () => {
    const { prisma } = makePrisma(APPTS);
    const res: any = await svcAt(prisma, '11:20').execute('get_current_client', {}, ctx(prisma, 'u-lucia'));
    expect(res.found).toBe(false);
    expect(res.nextAppointment).toMatchObject({ time: '12:00', clientFirstName: 'Eva' });
  });

  it("a professional cannot ask for another professional's client", async () => {
    const { prisma } = makePrisma(APPTS);
    const res: any = await svcAt(prisma, '10:20').execute(
      'get_current_client',
      { professionalId: 'pro-nora' },
      ctx(prisma, 'u-lucia'),
    );
    expect(res.error).toBe('forbidden');
  });

  it('a staff account linked to no professional gets nothing of the salon', async () => {
    const { prisma, calls } = makePrisma(APPTS, { userPro: {} });
    const res: any = await svcAt(prisma, '10:20').execute('get_current_client', {}, ctx(prisma, 'u-nadie'));
    expect(res.error).toBe('forbidden');
    expect(calls).toHaveLength(0);
  });

  it('the salon management with no professional profile and several clients now: asked whose, with the list', async () => {
    const { prisma } = makePrisma(APPTS, { userPro: {} });
    const res: any = await svcAt(prisma, '10:20').execute('get_current_client', {}, ctx(prisma, 'u-titular', 'owner'));
    expect(res).toMatchObject({ found: false, needsProfessional: true });
    expect(res.current.map((c: any) => c.professional.firstName).sort()).toEqual(['Lucía', 'Nora']);
    // No client file is opened until she says which.
    expect(prisma.client.findFirst).not.toHaveBeenCalled();
  });

  it('the salon management asking for one professional gets that one, amounts included', async () => {
    const { prisma } = makePrisma(APPTS, { userPro: {} });
    const res: any = await svcAt(prisma, '10:20').execute(
      'get_current_client',
      { professionalId: 'pro-nora' },
      ctx(prisma, 'u-titular', 'admin'),
    );
    expect(res).toMatchObject({ found: true, phase: 'in_progress' });
    expect(res.today.professional.firstName).toBe('Nora');
    expect(res.client.id).toBe('c-eva');
    expect(res.client.stats).toHaveProperty('totalSpentEur');
  });

  it("another salon's professional is not found", async () => {
    const { prisma } = makePrisma(APPTS, { userPro: {} });
    const res: any = await svcAt(prisma, '10:20').execute(
      'get_current_client',
      { professionalId: 'pro-de-otro-salon' },
      ctx(prisma, 'u-titular', 'owner'),
    );
    expect(res.error).toBe('professional_not_found');
  });

  it('is a read tool of the Copilot plans (Pro and Empresa), not of Esencial', async () => {
    const tiers = new AssistantTierService({} as any, {} as any, {} as any);
    jest.spyOn(tiers, 'resolveTier').mockResolvedValueOnce('pro').mockResolvedValueOnce('free');
    expect(await tiers.allowedReadTools('t-1')).toContain('get_current_client');
    expect(await tiers.allowedReadTools('t-1')).toEqual([]);
  });
});
