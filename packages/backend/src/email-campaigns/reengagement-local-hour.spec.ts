import { EmailCampaignsScheduler, REENGAGEMENT_LOCAL_HOUR } from "./email-campaigns.scheduler";

/** Re-engagement emails go out once a day, in each salon's own morning. */
describe("re-engagement campaigns, by the salon's clock", () => {
  const campaign = (id: string, timezone: string | null) => ({ id, tenantId: `tenant-${id}`, tenant: { timezone } });

  function build(campaigns: any[]) {
    const prisma = { emailCampaign: { findMany: jest.fn(async () => campaigns) } };
    const scheduler = new EmailCampaignsScheduler(prisma as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    (scheduler as any).logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const processed: string[] = [];
    (scheduler as any).processReengagementCampaign = jest.fn(async (c: any) => (processed.push(c.id), { sent: 0, errors: 0 }));
    return { scheduler, processed };
  }

  afterEach(() => jest.useRealTimers());

  it("is eight in the morning", () => {
    expect(REENGAGEMENT_LOCAL_HOUR).toBe(8);
  });

  it("takes only the salons for which it is that hour", async () => {
    // 07:00 UTC in January: 08:00 in Madrid, 07:00 in the Canaries, 01:00 in Mexico City.
    jest.useFakeTimers().setSystemTime(new Date("2026-01-15T07:00:00Z"));
    const t = build([campaign("madrid", "Europe/Madrid"), campaign("canarias", "Atlantic/Canary"), campaign("mexico", "America/Mexico_City"), campaign("sin-zona", null)]);
    await t.scheduler.processReengagementCampaigns();
    expect(t.processed).toEqual(["madrid", "sin-zona"]);
  });

  it("processes each salon's campaign once in a day of hourly runs", async () => {
    const t = build([campaign("madrid", "Europe/Madrid"), campaign("canarias", "Atlantic/Canary"), campaign("mexico", "America/Mexico_City")]);
    jest.useFakeTimers();
    for (let h = 0; h < 24; h++) {
      jest.setSystemTime(new Date(Date.UTC(2026, 6, 15, h, 0, 0)));
      await t.scheduler.processReengagementCampaigns();
    }
    expect(t.processed.sort()).toEqual(["canarias", "madrid", "mexico"]);
  });
});
