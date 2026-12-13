/**
 * What Analítica answers with, word by word: what a period is refused with
 * (a named range it does not know, explicit dates that are not dates, a
 * period longer than the plan's history) and what the location filter is
 * refused with (an id that is not one, a plan without per-location reports,
 * a location that is not this salon's).
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/analytics.es.json). This file was written BEFORE that
 * move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import { AnalyticsController } from "./analytics.controller";
import { requestedLocationScope } from "./analytics-location";
import { explicitPeriod } from "./analytics-metrics";
import { AnalyticsService } from "./analytics.service";

/** What a call refuses with: the body of its exception. */
function said(err: unknown): unknown {
  const e = err as { getResponse?: () => unknown; message?: string };
  return e.getResponse ? e.getResponse() : `threw: ${e.message}`;
}
async function answerOf(run: () => unknown): Promise<unknown> {
  try {
    await run();
    return "nothing refused";
  } catch (err) {
    return said(err);
  }
}

const T = "t1";
const PLACE = "8a1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
const REQ = { user: { id: "u1", userId: "u1", tenantId: T, role: "owner" } } as any;

/** A database that holds nothing: every list is empty, every row missing. */
function emptyDb(): any {
  return new Proxy(
    {},
    {
      get(_target, table: string) {
        if (table === "then") return undefined;
        return new Proxy(
          {},
          {
            get(_t, method: string) {
              return async () => (method === "findMany" ? [] : method.startsWith("find") ? null : {});
            },
          },
        );
      },
    },
  );
}

/** A controller whose salon may (or may not) filter by location; no figure is ever worked out. */
function controller(hasLocationFilter: boolean): AnalyticsController {
  const figures = new Proxy(
    {},
    {
      get(_t, method: string) {
        if (method === "locationScope") return async () => ({ locationId: PLACE, professionalIds: [] });
        if (method === "timezoneOf") return async () => "Europe/Madrid";
        return async () => "figures";
      },
    },
  );
  const flags = {
    hasLocationFilter: async () => hasLocationFilter,
    getMaxMonths: async () => 12,
    clampMonths: async (_t: string, months: number) => months,
  };
  return new AnalyticsController(figures as any, flags as any);
}

describe("analytics: what a period is refused with", () => {
  it("explicit dates", () => {
    expect({
      missing: explicitPeriod(undefined, undefined),
      notDates: explicitPeriod("ayer", "2026-02-30"),
      outOfYears: explicitPeriod("1999-12-31", "2026-01-01"),
      endBeforeStart: explicitPeriod("2026-03-02", "2026-03-01"),
      overOneMonth: explicitPeriod("2026-01-01", "2026-03-01", 1),
      overThreeMonths: explicitPeriod("2026-01-01", "2026-06-01", 3),
      overSixMonths: explicitPeriod("2026-01-01", "2026-12-01", 6),
      overTwelveMonths: explicitPeriod("2025-01-01", "2026-12-01"),
      fine: explicitPeriod("2026-01-01", "2026-01-31", 1),
    }).toMatchSnapshot();
  });

  it("a named range it does not know", async () => {
    expect({
      overview: await answerOf(() => controller(true).getOverview(REQ, undefined, "el_mes_pasado")),
      professionals: await answerOf(() => controller(true).getProfessionalPerformance(REQ, "siempre")),
    }).toMatchSnapshot();
  });
});

describe("analytics: what the location filter is refused with", () => {
  it("an id that is not one, a plan without per-location reports, another salon's location", async () => {
    const deps = (hasLocationFilter: boolean) => ({
      hasLocationFilter: async () => hasLocationFilter,
      locationScope: async () => ({ locationId: PLACE, professionalIds: [] }) as any,
    });
    expect({
      malformed: await answerOf(() => requestedLocationScope(T, "centro", deps(true), "no se lee")),
      notAString: await answerOf(() => requestedLocationScope(T, 7 as any, deps(true), "no se lee")),
      malformedFromThePanel: await answerOf(() => controller(true).getOverview(REQ, undefined, undefined, "centro")),
      anotherPlan: await answerOf(() => controller(false).getOverview(REQ, undefined, undefined, PLACE)),
      anotherPlanProfessionals: await answerOf(() =>
        controller(false).getProfessionalPerformance(REQ, undefined, PLACE),
      ),
      notThisSalons: await answerOf(() => new AnalyticsService(emptyDb()).locationScope(T, PLACE)),
    }).toMatchSnapshot();
  });
});
