import {
  COUNTRY_PACKS,
  countryOfTimezone,
  countryPackOf,
  DEFAULT_COUNTRY,
  DEFAULT_COUNTRY_PACK,
  formatMoney,
  formatMoneyCents,
  isKnownSalonTimezone,
  isSupportedCountry,
  isTaxRegime,
  moneyFormatOf,
} from "@kira/shared";

describe("country packs", () => {
  it("has Spain as the default, with what the product has always assumed", () => {
    expect(DEFAULT_COUNTRY).toBe("ES");
    expect(DEFAULT_COUNTRY_PACK).toMatchObject({
      code: "ES",
      locale: "es-ES",
      language: "es",
      currency: "EUR",
      defaultTimezone: "Europe/Madrid",
      dialCode: "34",
    });
  });

  it("is keyed by its own code, and every pack is coherent", () => {
    for (const [code, pack] of Object.entries(COUNTRY_PACKS)) {
      expect(pack.code).toBe(code);
      expect(code).toMatch(/^[A-Z]{2}$/);
      expect(pack.currency).toMatch(/^[A-Z]{3}$/);
      expect(pack.dialCode).toMatch(/^\d{1,3}$/);
      expect(pack.timezones).toContain(pack.defaultTimezone);
      for (const tz of pack.timezones) expect(isKnownSalonTimezone(tz)).toBe(true);
      expect(pack.taxRegimes.length).toBeGreaterThan(0);
      for (const regime of pack.taxRegimes) expect(isTaxRegime(regime)).toBe(true);
      // The locale and the currency are ones Intl accepts.
      expect(() => new Intl.NumberFormat(pack.locale, { style: "currency", currency: pack.currency })).not.toThrow();
    }
  });

  it("finds a pack whatever the case, and falls back to the default", () => {
    expect(countryPackOf("ES").code).toBe("ES");
    expect(countryPackOf(" es ").code).toBe("ES");
    // Set from the owner console, no pack yet: behaves as it always has.
    expect(countryPackOf("PT")).toBe(DEFAULT_COUNTRY_PACK);
    expect(countryPackOf(null)).toBe(DEFAULT_COUNTRY_PACK);
    expect(countryPackOf(undefined)).toBe(DEFAULT_COUNTRY_PACK);
    expect(countryPackOf(34)).toBe(DEFAULT_COUNTRY_PACK);
  });

  it("knows which countries it supports", () => {
    expect(isSupportedCountry("ES")).toBe(true);
    expect(isSupportedCountry("es")).toBe(true);
    expect(isSupportedCountry("ZZ")).toBe(false);
    expect(isSupportedCountry("")).toBe(false);
    expect(isSupportedCountry(null)).toBe(false);
  });
});

describe("formatMoney", () => {
  /** What every formatter in the product did before there was one. */
  const legacy = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });

  it("gives a Spanish salon exactly what it had", () => {
    const amounts = [0, 0.01, 0.5, 1, 9.99, 10, 35, 49, 99.995, 100, 999.99, 1000, 1234.5, 9999.99, 10000, 123456.78, 1e6, -5, -1234.56];
    for (const amount of amounts) {
      expect(formatMoney(amount)).toBe(legacy.format(amount));
      expect(formatMoney(amount, { currency: "EUR", locale: "es-ES" })).toBe(legacy.format(amount));
    }
  });

  it("gives the same for every whole number of cents up to 200 €", () => {
    for (let cents = 0; cents <= 20000; cents++) {
      const expected = legacy.format(cents / 100);
      if (formatMoneyCents(cents) !== expected) {
        throw new Error(`${cents} cents: ${formatMoneyCents(cents)} !== ${expected}`);
      }
    }
  });

  it("matches the old toLocaleString form too", () => {
    for (const cents of [0, 1, 250, 3000, 123456, -500]) {
      expect(formatMoneyCents(cents)).toBe((cents / 100).toLocaleString("es-ES", { style: "currency", currency: "EUR" }));
    }
  });

  it("reads a missing or broken amount as zero", () => {
    const zero = legacy.format(0);
    expect(formatMoney(null)).toBe(zero);
    expect(formatMoney(undefined)).toBe(zero);
    expect(formatMoney(NaN)).toBe(zero);
    expect(formatMoney("abc")).toBe(zero);
    expect(formatMoneyCents(null)).toBe(zero);
    expect(formatMoneyCents(Infinity)).toBe(zero);
  });

  it("takes amounts as strings, as Prisma decimals arrive", () => {
    expect(formatMoney("35.5")).toBe(legacy.format(35.5));
    expect(formatMoneyCents("3550")).toBe(legacy.format(35.5));
  });

  it("uses the currency and locale it is given", () => {
    expect(formatMoney(1234.5, { currency: "MXN", locale: "es-MX" })).toBe(
      new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(1234.5),
    );
    // A null or empty one means "the default", as a tenant row may hold.
    expect(formatMoney(10, { currency: null, locale: "" })).toBe(legacy.format(10));
  });

  it("shows a currency that is not an ISO code instead of throwing", () => {
    expect(formatMoney(12, { currency: "euros" })).toBe("12 euros");
  });
});

describe("moneyFormatOf", () => {
  it("is euros in Spanish for a Spanish salon, and for one with nothing set", () => {
    expect(moneyFormatOf({ country: "ES", currency: "EUR" })).toEqual({ currency: "EUR", locale: "es-ES" });
    expect(moneyFormatOf({})).toEqual({ currency: "EUR", locale: "es-ES" });
    expect(moneyFormatOf(null)).toEqual({ currency: "EUR", locale: "es-ES" });
  });

  it("keeps the salon's own currency", () => {
    expect(moneyFormatOf({ country: "ES", currency: "USD" })).toEqual({ currency: "USD", locale: "es-ES" });
  });
});

describe("the country of a sign-up", () => {
  it("is Spain from any Spanish zone", () => {
    expect(countryOfTimezone("Europe/Madrid")).toBe("ES");
    expect(countryOfTimezone("Atlantic/Canary")).toBe("ES");
    expect(countryOfTimezone("Africa/Ceuta")).toBe("ES");
  });

  it("is unknown from anywhere else, so the salon gets the default", () => {
    // Mexico has a pack but is not open to sign-up yet: its zones say nothing.
    expect(countryOfTimezone("America/Mexico_City")).toBeNull();
    expect(countryOfTimezone("America/Cancun")).toBeNull();
    expect(countryOfTimezone("Europe/Lisbon")).toBeNull();
    expect(countryOfTimezone(undefined)).toBeNull();
    expect(countryOfTimezone("")).toBeNull();
  });
});

describe("Mexico's pack (written, not open)", () => {
  it("writes money and dates the Mexican way, in pesos", () => {
    expect(countryPackOf("MX")).toMatchObject({
      code: "MX",
      locale: "es-MX",
      language: "es",
      currency: "MXN",
      defaultTimezone: "America/Mexico_City",
      dialCode: "52",
      taxRegimes: ["iva"],
    });
    expect(countryPackOf(" mx ").code).toBe("MX");
    expect(moneyFormatOf({ country: "MX" })).toEqual({ currency: "MXN", locale: "es-MX" });
    expect(formatMoney(1234.5, moneyFormatOf({ country: "MX" }))).toBe(
      new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(1234.5),
    );
  });

  it("is a country a salon can be in, but sign-up never picks it", () => {
    expect(isSupportedCountry("MX")).toBe(true);
    expect(COUNTRY_PACKS.MX.signupOpen).toBe(false);
    for (const tz of COUNTRY_PACKS.MX.timezones) expect(countryOfTimezone(tz)).toBeNull();
  });

  it("leaves Spain as it was, and open", () => {
    expect(COUNTRY_PACKS.ES.signupOpen).toBe(true);
    expect(DEFAULT_COUNTRY).toBe("ES");
    expect(countryPackOf("ZZ")).toBe(DEFAULT_COUNTRY_PACK);
    expect(moneyFormatOf({ country: "ES" })).toEqual({ currency: "EUR", locale: "es-ES" });
  });
});
