import { PLATFORM_BILLING_CURRENCY, salonChargeCurrency, salonRecordCurrency } from "./charge-currency";
import { connectAccountParams } from "./services/stripe-connect";

describe("what KiraRoom bills in", () => {
  it("is euros, as Stripe takes it: what every plan, add-on and pack charged", () => {
    expect(PLATFORM_BILLING_CURRENCY).toBe("eur");
  });
});

describe("what a salon charges its clients in", () => {
  const spanish = { country: "ES", currency: "EUR" };

  it("is euros for a Spanish salon, whatever is missing", () => {
    expect(salonChargeCurrency(spanish, "EUR")).toBe("eur");
    expect(salonChargeCurrency(spanish, "eur")).toBe("eur");
    expect(salonChargeCurrency(spanish, null)).toBe("eur");
    expect(salonChargeCurrency(spanish, "")).toBe("eur");
    expect(salonChargeCurrency({ country: "ES", currency: null }, null)).toBe("eur");
    expect(salonChargeCurrency({}, undefined)).toBe("eur");
    expect(salonChargeCurrency(null)).toBe("eur");
  });

  it("refuses a service priced in another currency", () => {
    expect(salonChargeCurrency(spanish, "USD")).toBeNull();
    expect(salonChargeCurrency(spanish, "MXN")).toBeNull();
  });

  it("refuses a salon whose own currency is not its country's", () => {
    expect(salonChargeCurrency({ country: "ES", currency: "USD" }, null)).toBeNull();
    // The row wins over the salon: a euro service in such a salon is still euros.
    expect(salonChargeCurrency({ country: "ES", currency: "USD" }, "EUR")).toBe("eur");
  });

  it("treats a country with no pack as the default one", () => {
    expect(salonChargeCurrency({ country: "PT", currency: "EUR" }, "EUR")).toBe("eur");
    expect(salonChargeCurrency({ country: "PT", currency: "MXN" }, "MXN")).toBeNull();
  });

  it("charges a Mexican salon in pesos, now that Mexico has a pack", () => {
    expect(salonChargeCurrency({ country: "MX", currency: "MXN" }, "MXN")).toBe("mxn");
    expect(salonChargeCurrency({ country: "MX", currency: "MXN" }, "EUR")).toBeNull();
  });

  it("records money in the row's currency, the salon's, then its country's", () => {
    expect(salonRecordCurrency(spanish, "eur")).toBe("EUR");
    expect(salonRecordCurrency(spanish, null)).toBe("EUR");
    expect(salonRecordCurrency({ country: "ES" }, null)).toBe("EUR");
    expect(salonRecordCurrency(null, undefined)).toBe("EUR");
  });
});

describe("a salon's Stripe account", () => {
  const base = { tenantId: "t1", name: "Salón", legalName: null, email: null, website: null };

  it("is Spanish, in euros and in Spanish, as it was", () => {
    for (const country of ["ES", "es", null, undefined, ""]) {
      const params = connectAccountParams({ ...base, country } as any);
      expect(params.identity.country).toBe("es");
      expect(params.defaults.currency).toBe("eur");
      expect(params.defaults.locales).toEqual(["es-ES"]);
    }
  });

  it("leaves the currency and language to Stripe for a country with no pack", () => {
    const params = connectAccountParams({ ...base, country: "PT" } as any);
    expect(params.identity.country).toBe("pt");
    expect(params.defaults.currency).toBeUndefined();
    expect(params.defaults.locales).toBeUndefined();
  });
});
