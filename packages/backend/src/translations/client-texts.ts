import { DEFAULT_COUNTRY_PACK } from "@kira/shared";
import esClient from "./locales/client.es.json";
import esOwner from "./locales/owner.es.json";
import esInvoice from "./locales/invoice.es.json";
import esAppointment from "./locales/appointment.es.json";
import esPayment from "./locales/payment.es.json";
import esSubscription from "./locales/subscription.es.json";
import esAuth from "./locales/auth.es.json";
import esWhatsapp from "./locales/whatsapp.es.json";
import esPos from "./locales/pos.es.json";
import esEmailcampaign from "./locales/emailcampaign.es.json";
import esWaitlist from "./locales/waitlist.es.json";
import esTimeoff from "./locales/timeoff.es.json";
import esDataimport from "./locales/dataimport.es.json";
import esService from "./locales/service.es.json";
import esProfessional from "./locales/professional.es.json";
import esClientfile from "./locales/clientfile.es.json";
import esConsent from "./locales/consent.es.json";
import esOnboarding from "./locales/onboarding.es.json";
import esLocation from "./locales/location.es.json";
import esLoyalty from "./locales/loyalty.es.json";
import esGiftcard from "./locales/giftcard.es.json";
import esPromotion from "./locales/promotion.es.json";
import esCommission from "./locales/commission.es.json";
import esReview from "./locales/review.es.json";
import esAccounting from "./locales/accounting.es.json";
import esExport from "./locales/export.es.json";
import esAnalytics from "./locales/analytics.es.json";
import esCommon from "./locales/common.es.json";
import esWebdomain from "./locales/webdomain.es.json";
import esWebaddress from "./locales/webaddress.es.json";
import esPush from "./locales/push.es.json";
import esRebooking from "./locales/rebooking.es.json";
import esSocial from "./locales/social.es.json";
import esWidget from "./locales/widget.es.json";
import esPublicsite from "./locales/publicsite.es.json";
import esNotice from "./locales/notice.es.json";
import esCopilot from "./locales/copilot.es.json";
import esHelp from "./locales/help.es.json";
import esReceptionist from "./locales/receptionist.es.json";
import esGrowth from "./locales/growth.es.json";
import esVoice from "./locales/voice.es.json";

/**
 * What we write to people: a salon's client (her emails, her SMS, her notices)
 * and the salon's owner (KiraRoom's own emails, under `owner.`).
 *
 * These sentences were typed into the code that sends them. A second country
 * speaks the same language with other words (the «móvil» is a «celular», the
 * «vosotros» goes), and a sentence typed into a service can only be changed
 * by changing the service. Here a sentence has a name, and a country brings
 * only the ones it says differently.
 *
 * A catalogue is looked up by the salon's locale, then by its language:
 * `es-MX` holds what Mexico changes, `es` everything. A country with nothing
 * of its own needs no file.
 */
type Catalogue = { readonly [key: string]: string | Catalogue };

const CATALOGUES: Readonly<Record<string, Catalogue>> = {
  // client.es.json: what a salon's client reads. owner.es.json, under
  // `owner.`: what KiraRoom writes to the salon itself. invoice.es.json,
  // under `invoice.`: what an invoice PDF says and what the invoice forms
  // answer with. appointment.es.json, under `appointment.`: what the agenda
  // and the booking forms answer with when something cannot be done.
  // payment.es.json, under `payment.`: the same for the salon's payments,
  // refunds and wallets. subscription.es.json, under `subscription.`: what a
  // salon reads about its own account with KiraRoom (plan, add-ons, Stripe,
  // its web address, its invitation, deleting the salon). auth.es.json, under
  // `auth.`: what signing in, signing up, passwords, two-step verification
  // and sessions answer with.
  // whatsapp.es.json, under `whatsapp.`: what a salon reads about its WhatsApp
  // connection and its WhatsApp campaigns when something is refused or stops.
  // pos.es.json, under `pos.`: what the till, the cash drawer and the products
  // answer with.
  // emailcampaign.es.json, under `emailcampaign.`: what the email campaigns
  // refuse with, and the reasons saved on a campaign when a send stops.
  // waitlist.es.json, under `waitlist.`: what the wait list answers with, and
  // why a notice did not go out.
  // timeoff.es.json, under `timeoff.`: what time off and closures answer with,
  // the reasons a booking is refused because of them included.
  // dataimport.es.json, under `dataimport.`: what importing a salon's clients,
  // services and appointments answers with: why a file or a row is refused,
  // the preview's notes and warnings.
  // service.es.json, under `service.`: what the service forms answer with.
  // professional.es.json, under `professional.`: what the professionals' forms
  // answer with, why a weekly schedule cannot be stored (the salon's own hours
  // read it too) and the plan's limit on active professionals.
  // clientfile.es.json, under `clientfile.`: what the client file answers the
  // salon with (client.es.json, at the root, is what a client herself reads).
  // consent.es.json, under `consent.`: what the consent API refuses with. The
  // wording a client accepts is legal text and stays in consent/.
  // onboarding.es.json, under `onboarding.`: what the first-steps wizard
  // answers with when something is typed wrong or the test booking is refused.
  // location.es.json, under `location.`: what the salon's locations answer
  // with, the reasons a professional cannot be booked at one included.
  // loyalty.es.json, under `loyalty.`: what the loyalty programme, its rewards,
  // its levels and a redemption at the till answer with.
  // giftcard.es.json, under `giftcard.`: what issuing, selling, redeeming and
  // refunding a gift card answer with.
  // promotion.es.json, under `promotion.`: what a promotion answers with, the
  // reasons a code cannot be used at the till included.
  // commission.es.json, under `commission.`: what commissions, their payouts
  // and their reports answer with.
  // review.es.json, under `review.`: what reviews answer with (the public
  // review link included) and the reasons a review can be rejected for.
  // accounting.es.json, under `accounting.`: what connecting Holded, sending
  // invoices to it and the invoice book answer with. What a sync leaves
  // written on an invoice is stored and stays in accounting/.
  // export.es.json, under `export.`: what the exports refuse a date range or
  // a location with. The files' own headers stay in exports/.
  // analytics.es.json, under `analytics.`: what Analítica refuses a period or
  // a location with.
  // common.es.json, under `common.`: what the code every zone shares answers
  // with (a support session, a read-only salon, a feature not in the plan, a
  // record with history that cannot be deleted, another currency).
  // webdomain.es.json, under `webdomain.`: what a salon reads about its own
  // domain, the reasons a DNS check saves on it included.
  // webaddress.es.json, under `webaddress.`: why a web address cannot be used
  // (signup reads those too) and why its once-only change is refused.
  // push.es.json, under `push.`: what turning on a device's notices is refused
  // with. What a notice says stays in push/push-message.ts.
  // rebooking.es.json, under `rebooking.`: what the rebooking settings form
  // answers with. What a client receives stays in rebooking/.
  // social.es.json, under `social.`: why the Google and social-network
  // connections are not available.
  // widget.es.json, under `widget.`: what the booking widget's forms and the
  // embedded widget of a salon that is gone answer with.
  // publicsite.es.json, under `publicsite.`: what a client is told when the
  // salon is not ready to take online bookings.
  // notice.es.json, under `notice.`: what the bell of the panel says, the
  // in-app notices themselves (their titles and their texts). These are
  // saved on the notice as written, in the language of the day it was sent.
  // copilot.es.json, under `copilot.`: what the copilot answers with when no
  // model wrote the answer (a limit, the plan, a failure). Its prompt and
  // its tools stay in assistant/.
  // help.es.json, under `help.`: the same for the Ayuda assistant and the
  // help pages. The articles themselves stay in help/articles/.
  // receptionist.es.json, under `receptionist.`: what the virtual receptionist
  // says to a salon's client when no model wrote the reply, and why connecting
  // a channel is refused. Its prompts stay in virtual-receptionist/prompts/;
  // the English replies of a salon set to English stay in the code for now.
  // growth.es.json, under `growth.`: what KiraRoom's founder writes to whoever
  // asked for the kit at kiraroom.com, and to a salon that left, that could
  // recommend another or that has earned a free month.
  // voice.es.json, under `voice.`: what «Copiloto por voz» answers with, the
  // sentences Siri reads out included.
  es: {
    ...esClient,
    voice: esVoice,
    owner: esOwner,
    invoice: esInvoice,
    appointment: esAppointment,
    payment: esPayment,
    subscription: esSubscription,
    auth: esAuth,
    whatsapp: esWhatsapp,
    pos: esPos,
    emailcampaign: esEmailcampaign,
    waitlist: esWaitlist,
    timeoff: esTimeoff,
    dataimport: esDataimport,
    service: esService,
    professional: esProfessional,
    clientfile: esClientfile,
    consent: esConsent,
    onboarding: esOnboarding,
    location: esLocation,
    loyalty: esLoyalty,
    giftcard: esGiftcard,
    promotion: esPromotion,
    commission: esCommission,
    review: esReview,
    accounting: esAccounting,
    export: esExport,
    analytics: esAnalytics,
    common: esCommon,
    webdomain: esWebdomain,
    webaddress: esWebaddress,
    push: esPush,
    rebooking: esRebooking,
    social: esSocial,
    widget: esWidget,
    publicsite: esPublicsite,
    notice: esNotice,
    copilot: esCopilot,
    help: esHelp,
    receptionist: esReceptionist,
    growth: esGrowth,
  },
};

/** The catalogues a locale reads, most specific first: "es-MX" → es-MX, es. */
function chain(locale: string): Catalogue[] {
  const language = locale.split("-")[0];
  return [CATALOGUES[locale], CATALOGUES[language]].filter((c): c is Catalogue => !!c);
}

function lookup(catalogue: Catalogue, key: string): string | undefined {
  let value: string | Catalogue | undefined = catalogue;
  for (const part of key.split(".")) {
    if (typeof value !== "object") return undefined;
    value = value[part];
  }
  return typeof value === "string" ? value : undefined;
}

/**
 * The sentence called `key`, with its `{names}` filled in.
 *
 * A key that does not exist, or a `{name}` nothing was given for, throws: an
 * email that reads "email.appointment.confirmed.intro" or "Hola {name}," is
 * worse than no email, and the sender's retry and error log are where a
 * mistake like that should end up. client-texts.spec.ts reads the code for
 * every key it asks for, so a missing one fails there first.
 *
 * Values are put in as given. In an HTML email the caller escapes them, as it
 * did when the sentence was a template string.
 */
export function clientText(
  key: string,
  params: Readonly<Record<string, string | number>> = {},
  locale: string = DEFAULT_COUNTRY_PACK.locale,
): string {
  let sentence: string | undefined;
  for (const catalogue of chain(locale)) {
    sentence = lookup(catalogue, key);
    if (sentence !== undefined) break;
  }
  // A locale with no catalogue at all reads the default country's.
  if (sentence === undefined && chain(locale).length === 0) {
    for (const catalogue of chain(DEFAULT_COUNTRY_PACK.locale)) {
      sentence = lookup(catalogue, key);
      if (sentence !== undefined) break;
    }
  }
  if (sentence === undefined) throw new Error(`client text not in the catalogue: ${key} (${locale})`);
  return sentence.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const value = params[name];
    if (value === undefined || value === null) {
      throw new Error(`client text ${key}: nothing given for {${name}}`);
    }
    return String(value);
  });
}

/** Every key of a locale's own catalogue, for the tests. */
export function clientTextKeys(locale: string = DEFAULT_COUNTRY_PACK.language): string[] {
  const out: string[] = [];
  const walk = (node: Catalogue, prefix: string) => {
    for (const [name, value] of Object.entries(node)) {
      const key = prefix ? `${prefix}.${name}` : name;
      if (typeof value === "string") out.push(key);
      else walk(value, key);
    }
  };
  const catalogue = CATALOGUES[locale];
  if (catalogue) walk(catalogue, "");
  return out;
}
