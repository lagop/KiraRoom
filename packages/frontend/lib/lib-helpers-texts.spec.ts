/**
 * Run via:
 *   cd packages/frontend && npx ts-node --project tsconfig.test.json \
 *     --transpile-only lib/lib-helpers-texts.spec.ts
 *
 * The lib helpers that write sentences for the salon and its clients read
 * them from the catalogue (messages/*.json, under "libTexts"): each takes a
 * translator, Spanish when none is given, so a salon set to English reads
 * English. A key that is missing comes back as the key itself, so this runs
 * the helpers through their branches in English and checks that no key
 * leaks; keeps the two catalogues in step; and holds every Spanish sentence
 * the move added to the text the helpers had before it
 * (lib-helpers-texts.golden.json, read from the code as it was). Each
 * helper's own spec still checks its Spanish, unchanged.
 */
import * as fs from "fs";
import * as path from "path";
import es from "../messages/es.json";
import en from "../messages/en.json";
import golden from "./lib-helpers-texts.golden.json";
import { getTranslation, translatorFor, type Translate } from "./translate";

import * as emailCampaigns from "./email-campaigns";
import * as reviews from "./reviews";
import * as whatsapp from "./whatsapp-campaign";
import * as timeOff from "./time-off";
import * as wizard from "./onboarding-wizard";
import * as loyalty from "./loyalty-rewards";
import * as share from "./share-page";
import * as panelAccess from "./panel-access";
import * as week from "./weekly-schedule";
import * as readOnly from "./read-only-notice";
import * as onlineBooking from "./online-booking-state";
import * as bookingPayment from "./booking-payment";
import * as posDiscounts from "./pos-discounts";
import * as posCart from "./pos-cart";
import * as invoiceList from "./invoice-list";
import * as clientMerge from "./client-merge";
import * as giftCards from "./gift-cards";
import * as trialGrace from "./trial-grace";
import * as copilotApproval from "./copilot-approval";

let pass = 0;
let fail = 0;
function check(label: string, actual: unknown, expected: unknown): void {
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}\n      expected: ${JSON.stringify(expected)}\n      actual:   ${JSON.stringify(actual)}`);
  }
}

function flatten(node: unknown, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (typeof value === "string") out[prefix + key] = value;
    else Object.assign(out, flatten(value, `${prefix}${key}.`));
  }
  return out;
}

const esAll = flatten(es);
const enAll = flatten(en);
const esTexts = Object.fromEntries(Object.entries(esAll).filter(([k]) => k.startsWith("libTexts.")));
const enTexts = Object.fromEntries(Object.entries(enAll).filter(([k]) => k.startsWith("libTexts.")));

const HELPERS = [
  "email-campaigns",
  "reviews",
  "whatsapp-campaign",
  "time-off",
  "onboarding-wizard",
  "loyalty-rewards",
  "share-page",
  "panel-access",
  "weekly-schedule",
  "read-only-notice",
  "online-booking-state",
  "booking-payment",
  "pos-discounts",
  "pos-cart",
  "invoice-list",
  "client-merge",
  "gift-cards",
  "trial-grace",
  "copilot-approval",
];

// ── Run every helper in English, recording the keys it asks for ─────────
const asked = new Set<string>();
const recording = (lang: "es" | "en"): Translate => (key, params) => {
  asked.add(key);
  return getTranslation(lang, key, params);
};
const enT = recording("en");
const esT = recording("es");

function outputs(t: Translate): unknown[] {
  const out: unknown[] = [];
  const quota = {
    month: "2026-12",
    planSent: 1500,
    cap: 2000,
    remaining: 500,
    packRemaining: 300,
    neverPaidCap: false,
    resetsOn: "2027-01-01",
    pack: { emails: 1000, priceCents: 1500 },
  } as never;
  for (const s of ["draft", "active", "scheduled", "sending", "sent", "cancelled", "failed", "other"]) {
    out.push(emailCampaigns.campaignStatusLabel(s, t), emailCampaigns.campaignCardLabel({ status: s } as never, t));
  }
  out.push(emailCampaigns.campaignStatusLabels(t), emailCampaigns.exclusionLabels(t));
  out.push(emailCampaigns.campaignCardLabel({ status: "sending", capPausedAt: "2026-12-01" } as never, t));
  for (const remaining of [0, 1, 1234]) out.push(emailCampaigns.quotaLeftText({ remaining }, t));
  out.push(emailCampaigns.quotaSummary(quota, t));
  out.push(emailCampaigns.quotaSummary({ ...(quota as object), packRemaining: 0, neverPaidCap: true } as never, t));
  out.push(emailCampaigns.packOfferText({ emails: 1000, priceCents: 1500 }, t));
  out.push(emailCampaigns.quotaWarning(900, quota, t));
  out.push(emailCampaigns.quotaWarning(900, { remaining: 0, resetsOn: "2027-01-01", pack: null } as never, t));
  out.push(emailCampaigns.formatSalonDateTime("2026-11-03T09:30:00Z", "Europe/Madrid", t));
  out.push(
    emailCampaigns.exclusionSummary({ no_visit: 1, refused: 2, suppressed: 1, no_email: 3, inactive: 1 }, t),
    emailCampaigns.exclusionSummary({ refused: 2, suppressed: 2, no_email: 1, inactive: 2, no_visit: 2 }, t),
    emailCampaigns.exclusionSummary({ refused: 1 }, t),
  );
  out.push(
    emailCampaigns.sendConfirmText("sendAll", 3, t),
    emailCampaigns.sendConfirmText("send", 1, t),
    emailCampaigns.sendConfirmText("send", 4, t),
  );
  out.push(
    emailCampaigns.campaignProgress({ status: "sending", emailsSent: 3, totalRecipients: 9, lastError: "x" } as never, t),
    emailCampaigns.campaignProgress({ status: "sending", emailsSent: 3, totalRecipients: 9, failedCount: 2 } as never, t),
    emailCampaigns.campaignProgress({ status: "sent", emailsSent: 9, totalRecipients: 9, failedCount: 1 } as never, t),
    emailCampaigns.campaignProgress({ status: "sent", emailsSent: 9, totalRecipients: 9, failedCount: 2 } as never, t),
  );
  out.push(
    emailCampaigns.errorMessage(null, undefined, t),
    emailCampaigns.errorMessage({ status: 403, code: "FEATURE_NOT_IN_PLAN" }, undefined, t),
  );

  out.push(reviews.rejectionReasons(t), reviews.publicReviewRules(undefined, t));
  for (const s of [
    null,
    { addOnActive: true, autoRequestsEnabled: true, channels: { whatsapp: "APPROVED" } },
    { addOnActive: true, autoRequestsEnabled: false },
  ]) {
    out.push(reviews.requestsHeadline(s, t));
  }
  for (const s of ["not_connected", "NOT_SUBMITTED", "PENDING", "APPROVED", "REJECTED", "PAUSED", "DISABLED", "unknown", "ODD"]) {
    out.push(reviews.whatsappChannelView(s, t));
  }
  for (const r of [
    { status: "published", publishConsent: "anonymised" },
    { status: "published", publishConsent: "declined" },
    { status: "rejected" },
  ]) {
    out.push(reviews.publicVisibilityNote(r, t));
  }
  const at = "2026-11-03T10:00:00Z";
  out.push(
    reviews.moderationLine({ status: "rejected", moderationReason: reviews.LEGACY_REJECTION_REASON }, t),
    reviews.moderationLine({ status: "published", moderatedAt: at }, t),
    reviews.moderationLine({ status: "published", moderatedAt: at, moderatedByName: "Ana" }, t),
    reviews.moderationLine({ status: "rejected", moderatedAt: at, moderationReason: "spam" }, t),
  );

  out.push(whatsapp.sendingWindow(t), whatsapp.planNotice(t));
  const fmt = (iso: string) => iso.slice(0, 10);
  const future = new Date(Date.now() + 86_400_000).toISOString();
  const base = { totalRecipients: 10, failed: 0, sent: 5, delivered: 4, read: 3, optedOut: 1, pending: 2 };
  for (const c of [
    { status: "draft", templateStatus: "REJECTED", templateReason: "SCAM" },
    { status: "draft" },
    { status: "scheduled", templateStatus: "PENDING", scheduledAt: future },
    { status: "scheduled", templateStatus: "PENDING" },
    { status: "scheduled", templateStatus: "APPROVED", scheduledAt: future },
    { status: "scheduled", templateStatus: "APPROVED" },
    { status: "sending" },
    { status: "paused" },
    { status: "completed", lastError: "x" },
    { status: "completed", failed: 1, completedAt: at },
    { status: "completed", failed: 2 },
    { status: "completed" },
    { status: "failed" },
    { status: "cancelled" },
  ]) {
    out.push(whatsapp.campaignLabel({ ...base, ...c } as never, fmt, t));
  }
  for (const code of ["PROMOTIONAL", "ABUSIVE_CONTENT", "INVALID_FORMAT", "SCAM", "", "OTHER"]) {
    out.push(whatsapp.rejectionReason(code, t));
  }
  for (const body of ["Hola {{nombre}} y {{nombre}} adiós", "Hola {{otro}} adiós", "{{nombre}} hola", "x".repeat(1100), "a\n\n\nb"]) {
    out.push(whatsapp.bodyProblem(body, t));
  }
  out.push(whatsapp.campaignStats({ ...base, status: "sending" } as never, t));

  out.push(timeOff.timeOffKindLabels(t), timeOff.timeOffStatusLabels(t));
  out.push(
    timeOff.closureWhere({ locationId: "l1", locationName: "Centro" }, true, t),
    timeOff.closureWhere({ locationId: "l1", locationName: "" }, true, t),
    timeOff.closureWhere({ locationId: null }, true, t),
  );
  for (const n of [0, 1, 3]) out.push(timeOff.approvedToast("Ana", n, t), timeOff.approvedToast(null, n, t));
  for (let m = 1; m <= 12; m++) out.push(timeOff.shortDay(`2026-${String(m).padStart(2, "0")}-05`, true, t));
  out.push(
    timeOff.dateRangeLabel("2026-12-24", "2026-12-26", t),
    timeOff.dateRangeLabel("2026-11-30", "2026-12-02", t),
    timeOff.dateRangeLabel("2026-12-30", "2027-01-02", t),
    timeOff.hoursLabel({ startTime: null, endTime: null }, t),
    timeOff.hoursLabel({ startTime: "10:00", endTime: "12:00", startDate: "2026-12-01", endDate: "2026-12-03" }, t),
    timeOff.calendarLabel({ professionalId: null, kind: "closure", note: "Navidad" }, t),
    timeOff.calendarLabel({ professionalId: null, kind: "closure", note: null }, t),
    timeOff.calendarLabel({ professionalId: "p", kind: "vacation", note: null }, t),
  );
  const form = { startDate: "2026-12-01", endDate: "2026-12-02", allDay: true, startTime: "", endTime: "", note: "" };
  for (const f of [
    { ...form, startDate: "" },
    { ...form, endDate: "2026-11-01" },
    { ...form, endDate: "2028-12-01" },
    { ...form, allDay: false },
    { ...form, allDay: false, startTime: "12:00", endTime: "10:00" },
    { ...form, note: "x".repeat(201) },
  ]) {
    out.push(timeOff.timeOffFormProblem(f, t));
  }
  for (const n of [1, 3]) out.push(timeOff.conflictTitle(n, "ausencia", t), timeOff.conflictTitle(n, "cierre", t));
  out.push(
    timeOff.conflictLine(
      { id: "c", date: "2026-12-14", time: "10:00", clientName: "Lucía", serviceNames: ["Corte"], professionalName: "Ana", status: "confirmed" },
      t,
    ),
  );

  for (const s of [
    { name: "Corte", durationMinutes: 2, price: 10 },
    { name: "Corte", durationMinutes: 2000, price: 10 },
    { name: "Corte", durationMinutes: 30, price: -1 },
  ]) {
    out.push(wizard.customServiceProblem(s, t));
  }
  const ready = { hasServices: true, hasStaff: true, hasWorkingHours: true };
  out.push(
    wizard.wizardOutcome({ saved: { services: 1, hours: true, appointment: true } }, ready, t),
    wizard.wizardOutcome({ saved: { services: 3, hours: false, appointment: false }, skipped: { appointment: "no_staff" } }, { ...ready, hasStaff: false }, t),
    wizard.wizardOutcome({ skipped: { appointment: "no_service" } }, ready, t),
  );
  const business = { name: "S", street: "C", city: "M", phone: "6", postalCode: "", email: "" };
  for (const f of [{ ...business, name: "" }, { ...business, postalCode: "123" }, { ...business, email: "nope" }]) {
    out.push(wizard.workspaceBusinessProblem(f, t));
  }

  const reward = { ...loyalty.EMPTY_REWARD_FORM, name: "Premio" };
  for (const [f, used] of [
    [{ ...reward, name: "" }, 0],
    [{ ...reward, pointsCost: "0" }, 0],
    [{ ...reward, percent: "200" }, 0],
    [{ ...reward, discountKind: "amount", euros: "" }, 0],
    [{ ...reward, type: "free_service" }, 0],
    [{ ...reward, type: "product" }, 0],
    [{ ...reward, type: "voucher", description: "x".repeat(1001) }, 0],
    [{ ...reward, maxRedemptions: "0" }, 0],
    [{ ...reward, maxRedemptions: "2" }, 5],
    [{ ...reward, expiresOn: "not-a-day" }, 0],
  ] as Array<[loyalty.RewardForm, number]>) {
    out.push(loyalty.rewardPayload(f, used, t));
  }
  for (const [amount, sign, reason] of [
    ["0", "add", "x"],
    ["2000000", "add", "x"],
    ["5", "add", ""],
    ["5", "add", "x".repeat(301)],
    ["50", "take", "x"],
  ] as Array<[string, "add" | "take", string]>) {
    out.push(loyalty.adjustmentOf(amount, sign, reason, 10, t));
  }

  out.push(
    share.shareMessage("Pelu", "https://pelu.es", t),
    decodeURIComponent(share.emailShareUrl("Pelu", "https://pelu.es", t)),
    share.printFormats(t),
    share.printHeadline({ professional: "Ana" }, t),
    share.printHeadline({ service: "Corte" }, t),
    share.printHeadline({}, t),
    share.printedCodesNote({ url: "https://pelu.es", ownDomain: true }, t),
    share.printedCodesNote({ url: "https://pelu.es", ownDomain: false }, t),
  );

  for (const access of [
    { status: "active", email: "a@b.es", lastLoginAt: at },
    { status: "active", email: "a@b.es" },
    { status: "revoked", email: "a@b.es" },
    { status: "owner", email: "a@b.es" },
    { status: "none" },
  ] as panelAccess.PanelAccess[]) {
    out.push(panelAccess.panelAccessText(access, t));
  }
  out.push(
    panelAccess.passwordProblem("short", "short", t),
    panelAccess.passwordProblem("longenough", "different", t),
    panelAccess.accessInstructions("a@b.es", "https://app", t),
  );

  out.push(week.weekDays(t));
  const day = (shifts: Array<{ start: string; end: string }>) => ({ works: true, shifts });
  for (const d of [
    day([]),
    day(Array.from({ length: 30 }, () => ({ start: "09:00", end: "10:00" }))),
    day([{ start: "", end: "10:00" }]),
    day([{ start: "12:00", end: "10:00" }]),
    day([{ start: "09:00", end: "12:00" }, { start: "11:00", end: "13:00" }]),
  ]) {
    out.push(week.dayProblem(d, t));
  }
  const closedWeek = Object.fromEntries(week.weekDays().map(({ key }) => [key, { works: false, shifts: [] }]));
  out.push(week.scheduleProblems(closedWeek as never, t));

  for (const [status, owner] of [
    ["cancelled", true],
    ["suspended", true],
    ["cancelled", false],
    ["suspended", false],
  ] as Array<[string, boolean]>) {
    out.push(readOnly.readOnlyNotice({ confirmed: true, subscriptionStatus: status, readOnlyUntil: at, canManageBilling: owner }, t));
  }

  out.push(readOnly.readOnlyNotice({ confirmed: true, subscriptionStatus: "cancelled", readOnlyUntil: at, neverContracted: true }, t));

  out.push(
    onlineBooking.onlineRefundNotice({ onlineRefund: { failed: 1 } }, t),
    onlineBooking.onlineRefundNotice({ onlineRefund: { refundedCents: 1000 } }, t),
  );
  for (const p of [
    { paidCents: 1000, refundFailed: true },
    { paidCents: 1000, refundedCents: 500, refundedAt: at },
    { paidCents: 1000, refundPendingCents: 1000 },
  ]) {
    out.push(onlineBooking.onlineRefundState({ onlinePaymentKind: "full", onlinePayment: p }, "en-GB", t));
    out.push(onlineBooking.onlineRefundState({ onlinePaymentKind: "deposit", onlinePayment: p }, "en-GB", t));
  }

  const pay = bookingPayment.bookingPaymentText(t);
  out.push(pay, pay.depositNote("5 €"), pay.choiceDeposit("5 €"), pay.choiceFull("20 €"), pay.payButton("5 €"));

  out.push(
    posDiscounts.discountProblem({ type: "fixed", value: -1 }, 1000, "la línea", t),
    posDiscounts.discountProblem({ type: "percentage", value: 150 }, 1000, "la línea", t),
    posDiscounts.discountProblem({ type: "fixed", value: 2000 }, 1000, "la línea", t),
    posDiscounts.discountProblem({ type: "fixed", value: 2000 }, 1000, "el ticket", t),
  );
  const lines = [{ unitPriceCents: 1000, quantity: 1, discount: { type: "percentage", value: 50 } }] as never;
  out.push(posDiscounts.staffLimitProblem(lines, null, 0, t), posDiscounts.staffLimitProblem(lines, null, 10, t));

  out.push(
    posCart.tenderProblem([], 1000, t),
    posCart.tenderProblem([{ method: "cash", amount: -1 }] as never, 1000, t),
    posCart.tenderProblem([{ method: "gift_card", amount: 1000 }] as never, 1000, t),
    posCart.tenderProblem([{ method: "card", amount: 500 }] as never, 1000, t),
    posCart.tenderProblem([{ method: "card", amount: 1500 }] as never, 1000, t),
  );

  out.push(
    invoiceList.rectifyBody({ mode: "full", reason: "" }, t),
    invoiceList.rectifyBody({ mode: "full", reason: "x".repeat(501) }, t),
    invoiceList.rectifyBody({ mode: "lines", reason: "x", lines: [] }, t),
    invoiceList.rectifyBody({ mode: "amount", reason: "x", amountCents: 0 }, t),
  );

  const side = (over: Partial<clientMerge.MergeSide>) =>
    ({ id: "a", firstName: "Ana", lastName: "Gil", status: "active", createdAt: at, ...over }) as clientMerge.MergeSide;
  out.push(clientMerge.mergePreviewRows(side({}), side({ id: "b", status: "blocked" }), t));
  out.push(clientMerge.mergePreviewRows(side({ status: "inactive" }), side({ id: "b" }), t));
  out.push(
    clientMerge.mergeRefusal(side({}), side({}), t),
    clientMerge.mergeRefusal(side({}), side({ id: "b", status: "inactive", firstName: "Clienta", lastName: "anonimizada" }), t),
    clientMerge.mergeRefusal(side({ status: "inactive" }), side({ id: "b" }), t),
    clientMerge.mergeRefusal(side({}), side({ id: "b", status: "blocked" }), t),
  );

  out.push(
    giftCards.giftCardStatusLabels(t),
    giftCards.giftCardMovementLabels(t),
    giftCards.giftCardsPlanNote(t),
    giftCards.createdEmailNote(true, "a@b.es", t),
    giftCards.createdEmailNote(false, undefined, t),
  );

  const now = new Date();
  const trialEnd = new Date(now.getTime() - 86_400_000).toISOString();
  for (const role of ["owner", "admin"]) {
    out.push(
      trialGrace.trialGraceNotice(
        { role, confirmed: true, subscriptionStatus: "trialing", trialEnd, subscribed: false, timezone: "Europe/Madrid", now },
        t,
      ),
    );
  }

  out.push(
    copilotApproval.approvalStatusLabels(t),
    copilotApproval.approvalResultLines({ code: "ABC123", validUntil: "2026-12-31" }, t),
  );
  return out;
}

console.log("\n=== every helper asks only for sentences the catalogue has ===");
const enOut = JSON.stringify(outputs(enT));
const esOut = JSON.stringify(outputs(esT));
check("the helpers ask for sentences", asked.size > 250, true);
check("no key shows in English", enOut.match(/libTexts\.[\w.]+/g) ?? [], []);
check("no key shows in Spanish", esOut.match(/libTexts\.[\w.]+/g) ?? [], []);
check("every sentence asked for is in Spanish", [...asked].filter((k) => !(k in esAll)), []);
check("every sentence asked for is in English", [...asked].filter((k) => !(k in enAll)), []);
const root = path.join(__dirname, "..");
const sources = HELPERS.map((h) => fs.readFileSync(path.join(root, "lib", `${h}.ts`), "utf8")).join("\n");
// A branch the run cannot reach (the plan catalogue always has a plan with
// gift cards) still names its key in the code.
check(
  "every sentence of the group is asked for by some helper",
  Object.keys(esTexts).filter((k) => !asked.has(k) && !sources.includes(`"${k}"`)),
  [],
);
check(
  "every key written in a helper is in both catalogues",
  [...sources.matchAll(/["'`](libTexts\.[\w.]+)["'`]/g)].map((m) => m[1]).filter((k) => !(k in esAll) || !(k in enAll)),
  [],
);

console.log("\n=== English when the salon is in English ===");
const t = translatorFor("en");
check("a status", emailCampaigns.campaignStatusLabel("scheduled", t), "Scheduled");
check("the quota line", emailCampaigns.quotaLeftText({ remaining: 1234 }, t), "You have 1.234 emails left this month");
check("a time-off range", timeOff.dateRangeLabel("2026-12-30", "2027-01-02", t), "30 Dec 2026 – 2 Jan 2027");
check("a closure on the calendar", timeOff.calendarLabel({ professionalId: null, kind: "closure", note: "Navidad" }, t), "Salon closed — Navidad");
check("the week starts on Monday", week.weekDays(t)[0], { key: "monday", label: "Monday" });
check("the name marker stays as the server checks it", whatsapp.bodyProblem("{{nombre}} hola", t), "The message can't start or end with {{nombre}}.");
check("a review moderated by someone", reviews.moderationLine({ status: "published", moderatedAt: "2026-11-03T10:00:00Z", moderatedByName: "Ana" }, t), "Approved by Ana on 3 Nov 2026");
check("the share message", share.shareMessage("Pelu", "https://pelu.es", t), "Book your appointment at Pelu in a minute, any time: https://pelu.es");
check("Spanish stays the default", emailCampaigns.campaignStatusLabel("scheduled"), "Programada");
check("the Spanish constants stay", timeOff.TIME_OFF_KIND_LABELS.vacation, "Vacaciones");
check("the public booking page stays in Spanish", bookingPayment.BOOKING_PAYMENT_TEXT.title, "Pago online");

console.log("\n=== the two languages say the same things ===");
const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
check("English has the same sentences", Object.keys(enTexts).sort(), Object.keys(esTexts).sort());
check(
  "the same values in both",
  Object.keys(esTexts).filter((k) => JSON.stringify(names(esTexts[k])) !== JSON.stringify(names(enTexts[k] ?? ""))),
  [],
);
check("no sentence is empty", Object.entries({ ...esTexts, ...enTexts }).filter(([, v]) => !v.trim()), []);

console.log("\n=== the Spanish is what the helpers said before ===");
/**
 * Sentences that were more than one piece of text in the helper, joined so
 * a translation can order its words, or that the golden list cannot see (a
 * word alone). `pieces` are golden texts; `before` is the whole sentence as
 * it read, with ¤ for a value.
 */
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"];
const JOINED: Record<string, { pieces: string[]; before: string }> = {
  // The amount carries its currency now (money-format.ts), so the sentence
  // lost the "€" that followed it: "12,50 €" reads the same.
  "libTexts.onlineBooking.refunded": {
    pieces: ["Se han devuelto ¤ € a la clienta (puede tardar unos días en verse en su tarjeta)."],
    before: "Se han devuelto ¤ a la clienta (puede tardar unos días en verse en su tarjeta).",
  },
  // "pausado" / "desactivado" were words alone inside the sentence.
  "libTexts.reviews.wa.pausedDetail": { pieces: ["Meta ha ¤ la plantilla. ¤"], before: "Meta ha pausado la plantilla. ¤" },
  "libTexts.reviews.wa.disabledDetail": { pieces: ["Meta ha ¤ la plantilla. ¤"], before: "Meta ha desactivado la plantilla. ¤" },
  // A word alone, put after the name of who moderated.
  "libTexts.reviews.automatically": { pieces: [], before: "automáticamente" },
  // The sentence and its ending, with or without the scheduled time.
  "libTexts.whatsappCampaign.inReviewDetail": {
    pieces: ["Meta suele revisarla en unas horas. Se enviará en cuanto la apruebe"],
    before: "Meta suele revisarla en unas horas. Se enviará en cuanto la apruebe.",
  },
  "libTexts.whatsappCampaign.inReviewDetailAt": {
    pieces: ["Meta suele revisarla en unas horas. Se enviará en cuanto la apruebe", "y llegue la hora programada (¤)."],
    before: "Meta suele revisarla en unas horas. Se enviará en cuanto la apruebe y llegue la hora programada (¤).",
  },
  // "pudo" / "pudieron" were words alone.
  "libTexts.whatsappCampaign.failedOne": { pieces: ["¤ de ¤ no se ¤ enviar."], before: "¤ de ¤ no se pudo enviar." },
  "libTexts.whatsappCampaign.failedMany": { pieces: ["¤ de ¤ no se ¤ enviar."], before: "¤ de ¤ no se pudieron enviar." },
  // One sentence per number and kind: "con el cierre" / "con la ausencia" went at the end.
  "libTexts.timeOff.conflictOneAbsence": { pieces: ["Esta cita coincide ¤", "con la ausencia"], before: "Esta cita coincide con la ausencia" },
  "libTexts.timeOff.conflictManyAbsence": {
    pieces: ["Estas ¤ citas coinciden ¤", "con la ausencia"],
    before: "Estas ¤ citas coinciden con la ausencia",
  },
  "libTexts.timeOff.conflictOneClosure": { pieces: ["Esta cita coincide ¤", "con el cierre"], before: "Esta cita coincide con el cierre" },
  "libTexts.timeOff.conflictManyClosure": {
    pieces: ["Estas ¤ citas coinciden ¤", "con el cierre"],
    before: "Estas ¤ citas coinciden con el cierre",
  },
  // "de la línea" / "del ticket" went in the middle.
  "libTexts.posDiscounts.overLine": {
    pieces: ["El descuento (¤) supera el importe ¤ (¤).", "de la línea"],
    before: "El descuento (¤) supera el importe de la línea (¤).",
  },
  "libTexts.posDiscounts.overTicket": {
    pieces: ["El descuento (¤) supera el importe ¤ (¤).", "del ticket"],
    before: "El descuento (¤) supera el importe del ticket (¤).",
  },
  // The short month names of time off, a list of single words.
  ...Object.fromEntries(
    MONTHS.map((m, i) => [`libTexts.timeOff.months.m${String(i + 1).padStart(2, "0")}`, { pieces: [], before: m }]),
  ),
};

const goldenTexts = (golden as Array<{ text: string }>).map((g) => g.text);
/** The words of a text: a value (¤ or {name}) left out. */
const words = (s: string) =>
  s
    .replace(/\{\w+\}|¤/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const goldenWords = new Set(goldenTexts.map(words));
const asItRead = (s: string) =>
  s
    .replace(/\{\w+\}/g, "¤")
    .replace(/\s+/g, " ")
    .trim();

const moved = Object.keys(esTexts);
check("the move added sentences", moved.length > 300, true);
check(
  "every moved sentence is word for word a text of the helpers",
  moved.filter((k) => !JOINED[k] && !goldenWords.has(words(esAll[k]))).map((k) => `${k}: ${esAll[k]}`),
  [],
);
check(
  "every joined sentence is made of texts of the helpers",
  Object.entries(JOINED).flatMap(([k, j]) => j.pieces.filter((p) => !goldenTexts.includes(p)).map((p) => `${k}: ${p}`)),
  [],
);
check(
  "every joined sentence reads as it did",
  Object.entries(JOINED)
    .filter(([k, j]) => asItRead(esAll[k] ?? "") !== j.before)
    .map(([k]) => `${k}: ${esAll[k]}`),
  [],
);
check("every joined sentence is a moved one", Object.keys(JOINED).filter((k) => !moved.includes(k)), []);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
