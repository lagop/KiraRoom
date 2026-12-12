import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative, sep } from "path";

/**
 * Spain typed into the code, counted, and not allowed to grow.
 *
 * What a country does lives in its pack (packages/shared/src/countries).
 * Everything here is a place that still says "es-ES", "EUR", "€" or
 * "Europe/Madrid" by hand: it works for one country and has to be found again
 * for the next. There are hundreds, so they cannot all go at once; what can
 * be done at once is to stop adding them.
 *
 * Each number below is how many lines there are today. A change that adds one
 * fails here. A change that removes some lowers the number in the same commit,
 * so the next one cannot put them back.
 *
 * If this fails for you: read the locale, the currency or the timezone from
 * the salon (`countryPackOf(tenant.country)`, `moneyFormatOf(tenant)`,
 * `formatMoney`) instead of typing it.
 */
const BASELINE: Record<string, Record<string, number>> = {
  backend: { locale: 39, currency: 32, euroSign: 77, timezone: 76 },
  frontend: { locale: 121, currency: 21, euroSign: 87, timezone: 20 },
  shared: { locale: 3, currency: 4, euroSign: 4, timezone: 6 },
};

const PATTERNS: Record<string, RegExp> = {
  locale: /es-ES/,
  currency: /["'`]eur["'`]/i,
  // Not the "â€" of text saved in the wrong encoding, which holds the same character.
  euroSign: /(?<!â)€/,
  timezone: /Europe\/Madrid/,
};

const REPO = join(__dirname, "..", "..", "..", "..");

const ROOTS: Record<string, string[]> = {
  backend: ["packages/backend/src"],
  frontend: ["packages/frontend/app", "packages/frontend/src", "packages/frontend/lib", "packages/frontend/components"],
  shared: ["packages/shared/src"],
};

/** The packs are where these belong. */
const ALLOWED = ["packages/shared/src/countries/"];

function sourceFiles(dir: string, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    if (name === "node_modules" || name === "dist" || name === ".next") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      sourceFiles(path, out);
    } else if (/\.tsx?$/.test(name) && !/\.(spec|test)\.tsx?$/.test(name) && !name.endsWith(".d.ts")) {
      out.push(path);
    }
  }
  return out;
}

function count(roots: string[]): Record<string, number> {
  const totals: Record<string, number> = Object.fromEntries(Object.keys(PATTERNS).map((k) => [k, 0]));
  for (const root of roots) {
    for (const file of sourceFiles(join(REPO, root))) {
      const rel = relative(REPO, file).split(sep).join("/");
      if (ALLOWED.some((prefix) => rel.startsWith(prefix))) continue;
      for (const line of readFileSync(file, "utf8").split("\n")) {
        for (const [name, pattern] of Object.entries(PATTERNS)) {
          if (pattern.test(line)) totals[name]++;
        }
      }
    }
  }
  return totals;
}

describe("Spain typed into the code", () => {
  for (const [pkg, roots] of Object.entries(ROOTS)) {
    it(`is exactly what the baseline says in ${pkg}`, () => {
      const found = count(roots);
      const grown = Object.keys(PATTERNS)
        .filter((name) => found[name] > BASELINE[pkg][name])
        .map((name) => `${name}: ${found[name]} lines, was ${BASELINE[pkg][name]}`);
      if (grown.length) {
        throw new Error(
          `More country literals in ${pkg} than before (${grown.join("; ")}). ` +
            "Read them from the salon's country pack instead: see the note at the top of this file.",
        );
      }
      // Fewer than the baseline: lower the number, so they cannot come back.
      expect(found).toEqual(BASELINE[pkg]);
    });
  }
});
