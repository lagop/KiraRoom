/**
 * What the code every zone shares answers with, word by word: the refusal of
 * a support session, of a read-only salon (cancelled or suspended) and of a
 * feature the plan does not have; why a client, a professional or a service
 * with history cannot be deleted; and the refusal of another currency.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/common.es.json). This file was written BEFORE that
 * move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import { SUPPORT_MODE_REFUSAL, supportModeException } from "./decorators/not-during-support.decorator";
import { FeatureGuard } from "./guards/feature.guard";
import { readOnlyException } from "./guards/read-only-tenant.guard";
import {
  CLIENT_HAS_HISTORY,
  PROFESSIONAL_HAS_HISTORY,
  SERVICE_HAS_HISTORY,
  deleteClientKeepingHistory,
  deleteProfessionalKeepingHistory,
  deleteServiceKeepingHistory,
} from "./prisma/history-deletes";
import { salonCurrencyOrRefuse } from "./salon-currency";

/** What a call refuses with: the body of its exception. */
function said(err: unknown): unknown {
  const e = err as { getResponse?: () => unknown; message?: string };
  return e.getResponse ? e.getResponse() : `threw: ${e.message}`;
}
async function answerOf(run: () => Promise<unknown> | unknown): Promise<unknown> {
  try {
    await run();
    return "nothing refused";
  } catch (err) {
    return said(err);
  }
}

type Row = Record<string, any>;

/**
 * A database that holds nothing: every list is empty, every row missing,
 * every count zero. `over` says what a table answers instead (a value, or a
 * function of the query).
 */
function emptyDb(over: Record<string, Row> = {}): any {
  return new Proxy(
    {},
    {
      get(_target, table: string) {
        if (table === "then") return undefined;
        return new Proxy(
          {},
          {
            get(_t, method: string) {
              const own = over[table]?.[method];
              if (typeof own === "function") return async (...args: unknown[]) => own(...args);
              if (own !== undefined) return async () => own;
              return async () =>
                method === "findMany" ? [] : method === "count" ? 0 : method.startsWith("find") ? null : {};
            },
          },
        );
      },
    },
  );
}

/** Prisma's "a foreign key still points at this row". */
const stillReferenced = () => {
  throw Object.assign(new Error("Foreign key constraint failed"), { code: "P2003" });
};

describe("what the shared code answers with (golden, taken before the move to the catalogue)", () => {
  it("a support session is refused", () => {
    expect({ text: SUPPORT_MODE_REFUSAL, refusal: supportModeException().getResponse() }).toMatchSnapshot();
  });

  it("a read-only salon is refused: suspended and cancelled", () => {
    expect({
      suspended: readOnlyException("suspended").getResponse(),
      cancelled: readOnlyException("cancelled").getResponse(),
    }).toMatchSnapshot();
  });

  it("the feature guard refuses: suspended, cancelled, and a feature the plan does not have", async () => {
    const guard = new FeatureGuard(
      { isEnabled: async () => false } as any,
      { getAllAndOverride: () => "marketing_campaigns" } as any,
    );
    const request = (subscriptionStatus: string) =>
      ({
        getHandler: () => undefined,
        getClass: () => undefined,
        switchToHttp: () => ({ getRequest: () => ({ method: "POST", user: { tenantId: "t1", subscriptionStatus } }) }),
      }) as any;
    expect({
      suspended: await answerOf(() => guard.canActivate(request("suspended"))),
      cancelled: await answerOf(() => guard.canActivate(request("cancelled"))),
      notInPlan: await answerOf(() => guard.canActivate(request("active"))),
    }).toMatchSnapshot();
  });

  it("a record with history cannot be deleted: the three sentences", () => {
    expect({ CLIENT_HAS_HISTORY, PROFESSIONAL_HAS_HISTORY, SERVICE_HAS_HISTORY }).toMatchSnapshot();
  });

  it("deleting a client, a professional or a service that is not there", async () => {
    expect({
      client: await answerOf(() => deleteClientKeepingHistory(emptyDb(), "t1", "c1")),
      professional: await answerOf(() => deleteProfessionalKeepingHistory(emptyDb(), "t1", "p1")),
      service: await answerOf(() => deleteServiceKeepingHistory(emptyDb(), "t1", "s1")),
    }).toMatchSnapshot();
  });

  it("deleting one whose history appears between the check and the delete", async () => {
    const found = { id: "x1", userId: null };
    expect({
      client: await answerOf(() =>
        deleteClientKeepingHistory(emptyDb({ client: { findFirst: found, delete: stillReferenced } }), "t1", "x1"),
      ),
      professional: await answerOf(() =>
        deleteProfessionalKeepingHistory(
          emptyDb({ professional: { findFirst: found, delete: stillReferenced } }),
          "t1",
          "x1",
        ),
      ),
      service: await answerOf(() =>
        deleteServiceKeepingHistory(emptyDb({ service: { findFirst: found, delete: stillReferenced } }), "t1", "x1"),
      ),
    }).toMatchSnapshot();
  });

  it("another currency than the salon's is refused", async () => {
    expect({
      euros: await answerOf(() => salonCurrencyOrRefuse("EUR", "usd")),
      pesos: await answerOf(() => salonCurrencyOrRefuse("MXN", "EUR")),
    }).toMatchSnapshot();
  });
});
