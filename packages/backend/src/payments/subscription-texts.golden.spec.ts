/**
 * What a salon reads about its own account with KiraRoom, word by word: why
 * a plan change or an add-on is refused, its Stripe key, its web address,
 * its invitation and the deletion of the salon.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/subscription.es.json). This file was written BEFORE
 * that move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { AddOnsService } from "./services/addons.service";
import { secretKeyChange } from "./services/stripe-keys";
import { OTHER_MODE_SUBSCRIPTION, SubscriptionsService } from "./services/subscriptions.service";
import { AcceptInviteDto } from "../saas/invites/dto/accept-invite.dto";
import { DELETION_ALREADY_PENDING, DELETION_NOT_PENDING } from "../saas/retention/salon-deletion.service";
import { assertTenantSlugAvailable, TENANT_SLUG_UNAVAILABLE } from "../saas/saas.helpers";

/** What a call refuses with: the body of its exception, or what it returned. */
async function answer(run: () => unknown): Promise<unknown> {
  try {
    return await run();
  } catch (err) {
    const e = err as { getResponse?: () => unknown; message?: string };
    return e.getResponse ? e.getResponse() : `threw: ${e.message}`;
  }
}

function subscriptions(counts: { professionals: number; locations: number }) {
  const prisma: any = {
    tenant: { findUnique: async () => null },
    location: { count: async () => counts.locations },
    professional: { count: async () => counts.professionals },
  };
  const config: any = { get: (_k: string, d?: string) => d };
  const platformStripe: any = { client: () => null, current: () => ({ secretKey: null, taxEnabled: false }) };
  return new SubscriptionsService(prisma, config, platformStripe);
}

describe("the sentences other files read by name", () => {
  it("say what they said", () => {
    expect({
      OTHER_MODE_SUBSCRIPTION,
      DELETION_ALREADY_PENDING,
      DELETION_NOT_PENDING,
      TENANT_SLUG_UNAVAILABLE,
    }).toMatchSnapshot();
  });
});

describe("why a plan does not fit the salon", () => {
  it("too many professionals and locations", async () => {
    const subs = subscriptions({ professionals: 7, locations: 3 });
    expect(await subs.planLimitBlockers("t1", "esencial")).toMatchSnapshot();
    expect(await answer(() => (subs as any).assertWithinPlanLimits("t1", "esencial"))).toMatchSnapshot();
  });

  it("a salon that fits", async () => {
    const subs = subscriptions({ professionals: 1, locations: 1 });
    expect(await subs.planLimitBlockers("t1", "esencial")).toEqual([]);
  });
});

describe("why an add-on is refused", () => {
  const subs = subscriptions({ professionals: 1, locations: 1 });
  const addOn = {
    id: "a1",
    key: "extra",
    name: "Web propia",
    isActive: true,
    metered: false,
    purchasable: true,
    monthlyPriceCents: 900,
    unlocks: [] as string[],
  };
  const tenant = { plan: "pro", subscriptionStatus: "active", stripeSubscriptionId: "sub_1", isInternal: true };
  const service = (over: { addOn?: unknown; tenant?: unknown; row?: unknown }) => {
    const prisma: any = {
      addOn: { findUnique: async () => ("addOn" in over ? over.addOn : addOn) },
      tenant: { findUnique: async () => ("tenant" in over ? over.tenant : tenant) },
      tenantAddOn: { findUnique: async () => over.row ?? null },
    };
    return new AddOnsService(prisma, {} as never, subs, {} as never, {} as never);
  };

  it("every reason to refuse buying one", async () => {
    const included = subs.plans.pro.featureKeys?.[0];
    expect(included).toBeTruthy();
    expect([
      await answer(() => service({ addOn: null }).purchase("t1", "extra")),
      await answer(() => service({ addOn: { ...addOn, metered: true } }).purchase("t1", "extra")),
      await answer(() => service({ addOn: { ...addOn, purchasable: false } }).purchase("t1", "extra")),
      await answer(() => service({ addOn: { ...addOn, monthlyPriceCents: 0 } }).purchase("t1", "extra")),
      await answer(() => service({ tenant: null }).purchase("t1", "extra")),
      await answer(() => service({ tenant: { ...tenant, subscriptionStatus: "trialing" } }).purchase("t1", "extra")),
      await answer(() => service({ addOn: { ...addOn, unlocks: [included] } }).purchase("t1", "extra")),
      await answer(() => service({ row: { status: "active" } }).purchase("t1", "extra")),
    ]).toMatchSnapshot();
  });

  it("every reason to refuse cancelling one", async () => {
    expect([
      await answer(() => service({ addOn: null }).cancelForTenant("t1", "extra")),
      await answer(() => service({}).cancelForTenant("t1", "extra")),
      await answer(() => service({ row: { status: "cancelled" } }).cancelForTenant("t1", "extra")),
    ]).toMatchSnapshot();
  });
});

describe("a salon's own Stripe key", () => {
  it("every reason to refuse it", async () => {
    expect([
      await answer(() => secretKeyChange(5, "live")),
      await answer(() => secretKeyChange("no-es-una-clave", "live")),
      await answer(() => secretKeyChange("no-es-una-clave", "test")),
    ]).toMatchSnapshot();
  });
});

describe("a salon's web address", () => {
  it("a reserved name", async () => {
    expect(await answer(() => assertTenantSlugAvailable({} as never, "app"))).toMatchSnapshot();
  });
});

describe("accepting an invitation", () => {
  it("without accepting the terms", () => {
    const messages = validateSync(plainToInstance(AcceptInviteDto, { acceptTerms: false }) as object)
      .filter((e) => e.property === "acceptTerms")
      .flatMap((e) => Object.values(e.constraints ?? {}));
    expect(messages).toMatchSnapshot();
  });
});
