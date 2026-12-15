import { BadRequestException } from "@nestjs/common";
import { COUNTRY_PACKS, DEFAULT_COUNTRY_PACK } from "@kira/shared";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import {
  SUPPORTED_CURRENCIES,
  salonCurrency,
  salonCurrencyById,
  salonCurrencyOrRefuse,
} from "./salon-currency";

describe("salonCurrency", () => {
  it("is the currency of the salon's country", () => {
    for (const pack of Object.values(COUNTRY_PACKS)) {
      expect(salonCurrency({ country: pack.code })).toBe(pack.currency);
    }
  });

  it("is the default country's for a salon with no country, an unknown one, or no salon", () => {
    const fallback = DEFAULT_COUNTRY_PACK.currency;
    expect(salonCurrency({ country: null })).toBe(fallback);
    expect(salonCurrency({ country: "ZZ" })).toBe(fallback);
    expect(salonCurrency({})).toBe(fallback);
    expect(salonCurrency(null)).toBe(fallback);
    expect(salonCurrency(undefined)).toBe(fallback);
  });

  it("does not listen to a currency stored on the salon from the old «Moneda» setting", () => {
    const salon = { country: "ES", currency: "USD" };
    expect(salonCurrency(salon)).toBe("EUR");
  });
});

describe("salonCurrencyById", () => {
  it("reads only the salon's country, by id", async () => {
    const findUnique = jest.fn().mockResolvedValue({ country: "ES" });
    await expect(salonCurrencyById({ tenant: { findUnique } }, "t1")).resolves.toBe("EUR");
    expect(findUnique).toHaveBeenCalledWith({ where: { id: "t1" }, select: { country: true } });
  });

  it("answers the default for a salon that is not there", async () => {
    const findUnique = jest.fn().mockResolvedValue(null);
    await expect(salonCurrencyById({ tenant: { findUnique } }, "gone")).resolves.toBe(DEFAULT_COUNTRY_PACK.currency);
  });
});

describe("salonCurrencyOrRefuse", () => {
  it("gives the salon's currency when the request names none", () => {
    expect(salonCurrencyOrRefuse("EUR", undefined)).toBe("EUR");
    expect(salonCurrencyOrRefuse("EUR", null)).toBe("EUR");
    expect(salonCurrencyOrRefuse("EUR", "")).toBe("EUR");
  });

  it("accepts the salon's own currency however it is typed", () => {
    expect(salonCurrencyOrRefuse("EUR", "EUR")).toBe("EUR");
    expect(salonCurrencyOrRefuse("EUR", " eur ")).toBe("EUR");
  });

  it("refuses another currency, saying which one the salon has", () => {
    expect(() => salonCurrencyOrRefuse("EUR", "USD")).toThrow(BadRequestException);
    expect(() => salonCurrencyOrRefuse("EUR", "MXN")).toThrow("La moneda de este salón es EUR");
  });
});

describe("SUPPORTED_CURRENCIES", () => {
  it("is one entry per currency some pack has", () => {
    expect([...SUPPORTED_CURRENCIES].sort()).toEqual(
      [...new Set(Object.values(COUNTRY_PACKS).map((p) => p.currency))].sort(),
    );
    expect(SUPPORTED_CURRENCIES).toContain("EUR");
    expect(SUPPORTED_CURRENCIES).toContain("MXN");
  });
});

/**
 * No row of a salon's money is written with a currency typed into the code.
 * `currency: "EUR"` next to a create is how this started; the files below are
 * every place such a row is written, and none may spell a currency out.
 */
describe("no currency typed where a salon's row is written", () => {
  const backendSrc = path.resolve(__dirname, "..");
  const tracked = execFileSync("git", ["ls-files", "--", "."], { cwd: backendSrc, encoding: "utf8" })
    .split("\n")
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".spec.ts") && !f.includes("__e2e__/"));

  it("finds no `currency: \"XXX\"` or `|| \"XXX\"` fallback in the backend", () => {
    const typed = /currency\s*(?::|=|\|\||\?\?)[^\n,;]*["'`][A-Za-z]{3}["'`]/;
    const hits: string[] = [];
    for (const rel of tracked) {
      const lines = fs.readFileSync(path.join(backendSrc, rel), "utf8").split("\n");
      lines.forEach((line, i) => {
        const code = line.replace(/\/\/.*$/, "");
        if (/^\s*\*/.test(code)) return;
        if (typed.test(code)) hits.push(`${rel}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(hits).toEqual([]);
  });
});
