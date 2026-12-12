import { createTenantWithOwner } from "./saas.helpers";

/** A new salon's country, and what it starts with because of it. */
describe("a new salon's country", () => {
  async function created(input: Record<string, unknown> = {}) {
    const tenantCreate = jest.fn(async (_args: { data: Record<string, any> }) => ({ id: "tenant-new" }));
    const tx = {
      tenant: { create: tenantCreate },
      user: { create: jest.fn(async () => ({ id: "user-new", email: "duena@salon.test", role: "owner" })) },
    };
    const prev = process.env.BCRYPT_ROUNDS;
    process.env.BCRYPT_ROUNDS = "4";
    try {
      await createTenantWithOwner(tx as any, {
        name: "Salón Nuevo",
        slug: "salon-nuevo",
        ownerEmail: "duena@salon.test",
        ownerPassword: "x".repeat(12),
        ownerFirstName: "Ana",
        ownerLastName: "Pérez",
        ...input,
      } as any);
    } finally {
      if (prev === undefined) delete process.env.BCRYPT_ROUNDS;
      else process.env.BCRYPT_ROUNDS = prev;
    }
    return tenantCreate.mock.calls[0][0].data;
  }

  it("is Spain, in euros and on Madrid time, when nothing is said: as it always was", async () => {
    const data = await created();
    expect(data.country).toBe("ES");
    expect(data.currency).toBe("EUR");
    expect(data.timezone).toBe("Europe/Madrid");
    expect(data.fiscalSettings.taxRegime).toBe("iva");
  });

  it("keeps the zone the sign-up brought", async () => {
    const data = await created({ country: "ES", timezone: "Atlantic/Canary" });
    expect(data.country).toBe("ES");
    expect(data.currency).toBe("EUR");
    expect(data.timezone).toBe("Atlantic/Canary");
  });

  it("keeps a country, currency and zone the console set, pack or no pack", async () => {
    const data = await created({ country: "PT", currency: "EUR", timezone: "Europe/Lisbon" });
    expect(data.country).toBe("PT");
    expect(data.currency).toBe("EUR");
    expect(data.timezone).toBe("Europe/Lisbon");
  });

  it("gives a country with no pack the default country's currency and zone", async () => {
    const data = await created({ country: "PT" });
    expect(data.country).toBe("PT");
    expect(data.currency).toBe("EUR");
    expect(data.timezone).toBe("Europe/Madrid");
  });
});
