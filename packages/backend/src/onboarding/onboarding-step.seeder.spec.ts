import { OnboardingStepSeeder, RETIRED_STEP_KEYS } from './onboarding-step.seeder';

/**
 * D29: "Conecta los pagos" leaves the checklist while salons have no online
 * payment. Existing salons have its row from earlier boots: it is disabled,
 * so getState (enabled defs only) no longer lists or counts it.
 */
describe('OnboardingStepSeeder', () => {
  function seed() {
    const prisma: any = {
      onboardingStepDef: {
        upsert: jest.fn(async () => ({})),
        updateMany: jest.fn(async () => ({ count: 1 })),
        findMany: jest.fn(async () => []),
      },
      $transaction: (fn: any) => fn(prisma),
    };
    return { prisma, run: () => new OnboardingStepSeeder(prisma).onModuleInit() };
  }

  it('no longer seeds the payment step', async () => {
    const { prisma, run } = seed();
    await run();
    const keys = prisma.onboardingStepDef.upsert.mock.calls.map((c: any[]) => c[0].where.key);
    expect(keys).not.toContain('payment_method');
    expect(keys).toContain('branding');
  });

  it('disables the row existing salons already have', async () => {
    const { prisma, run } = seed();
    await run();
    expect(RETIRED_STEP_KEYS).toContain('payment_method');
    expect(prisma.onboardingStepDef.updateMany).toHaveBeenCalledWith({
      where: { key: { in: ['payment_method'] }, enabled: true },
      data: { enabled: false },
    });
  });

  // Production, 2026-12-27: "Unique constraint failed on the fields: (`order`)" on every boot.
  it('reorders a list seeded with the old places, where `order` is unique', async () => {
    const rows = new Map<string, any>();
    const place = (key: string, data: any) => {
      const next = { ...rows.get(key), ...data, key };
      for (const r of rows.values()) if (r.key !== key && r.order === next.order) throw new Error('Unique constraint failed: order');
      rows.set(key, next);
    };
    const steps: any = {
      findMany: async () => [...rows.values()],
      update: async ({ where, data }: any) => place(where.key, data),
      upsert: async ({ where, create, update }: any) => place(where.key, rows.has(where.key) ? update : create),
      updateMany: async ({ where, data }: any) => where.key.in.forEach((k: string) => rows.has(k) && place(k, data)),
    };
    const prisma: any = { onboardingStepDef: steps, $transaction: (fn: any) => fn(prisma) };
    ['workspace_business', 'service_create', 'schedule_set', 'payment_method', 'clients_import', 'first_booking', 'branding', 'reminders_enabled', 'widget_qr_setup', 'whatsapp_business']
      .forEach((key, i) => place(key, { order: i + 1, href: '/old', enabled: true }));

    const seeder = new OnboardingStepSeeder(prisma);
    await seeder.onModuleInit();
    await seeder.onModuleInit(); // and a second boot changes nothing

    const listed = [...rows.values()].filter((r) => r.enabled !== false).sort((a, b) => a.order - b.order);
    expect(listed.map((r) => [r.order, r.key])).toEqual([
      [1, 'workspace_business'], [2, 'service_create'], [3, 'schedule_set'], [4, 'widget_qr_setup'], [5, 'clients_import'],
      [6, 'first_booking'], [7, 'reminders_enabled'], [8, 'whatsapp_business'], [9, 'legal_data'], [10, 'auto_invoice'], [11, 'branding'],
    ]);
    expect(listed.every((r) => r.href !== '/old')).toBe(true);
    expect(rows.get('payment_method')).toMatchObject({ enabled: false, order: -1 });
  });
});
