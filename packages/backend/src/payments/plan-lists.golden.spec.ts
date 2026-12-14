/**
 * What each plan says it includes, word by word: the list of features the
 * Facturación page and the plan picker show for Esencial, Pro and Empresa.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/subscription.es.json, under `planFeature`). This file
 * was written BEFORE that move and its snapshot was taken from the old code,
 * so the move cannot change a word without this failing.
 *
 * A change to the snapshot is a change to what a salon reads before paying.
 * Make it on purpose (`jest -u`) and read the diff.
 */
import { SubscriptionsService } from "./services/subscriptions.service";

function service(): SubscriptionsService {
  const config = { get: () => undefined };
  return new SubscriptionsService({} as never, config as never, {} as never);
}

describe("what each plan lists, word by word", () => {
  it("the catalogue the billing page reads", () => {
    const plans = service()
      .getPublicPlans()
      .map((p) => ({ id: p.id, name: p.name, features: p.features }));
    expect(plans.map((p) => p.id)).toEqual(["esencial", "pro", "empresa"]);
    expect(plans).toMatchSnapshot();
  });

  it("the old plan names read the same lists", () => {
    const s = service();
    expect(s.plans.basic.features).toEqual(s.plans.esencial.features);
    expect(s.plans.professional.features).toEqual(s.plans.pro.features);
    expect(s.plans.advanced.features).toEqual(s.plans.empresa.features);
    expect(s.plans.enterprise.features).toEqual(s.plans.empresa.features);
  });
});
