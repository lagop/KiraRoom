import { clientText as t } from "../../translations/client-texts";

/**
 * What someone who asked for the kit receives, in order: the kit at once,
 * four emails in 16 days and then one tip a week, until the tips run out.
 * Each is sent once; the series stops when she unsubscribes or signs up.
 *
 * `days` counts from the confirmation. `path` is a page of kiraroom.com.
 */
export interface LeadEmail {
  kind: string;
  days: number;
  path: string;
  subject: () => string;
  paragraphs: (v: { price: string; list: string }) => string[];
  button: () => string;
  /** After the button. */
  closing?: () => string[];
}

export const KIT_PATH = "/kit-salon/";
export const DEMO_PATH = "/demo/";
const guide = (slug: string) => `/guias/${slug}/`;

const FIRST: LeadEmail[] = [
  {
    kind: "kit",
    days: 0,
    path: KIT_PATH,
    subject: () => t("growth.lead.kit.subject"),
    paragraphs: () => [t("growth.lead.kit.p1")],
    button: () => t("growth.lead.kit.button"),
    closing: () => [t("growth.lead.kit.p2"), t("growth.lead.kit.p3")],
  },
  {
    kind: "no_shows",
    days: 3,
    path: guide("reducir-clientas-que-no-aparecen"),
    subject: () => t("growth.lead.noShows.subject"),
    paragraphs: () => [t("growth.lead.noShows.p1"), t("growth.lead.noShows.p2")],
    button: () => t("growth.lead.noShows.button"),
  },
  {
    kind: "bookings",
    days: 7,
    path: guide("reservas-online-instagram-google-whatsapp"),
    subject: () => t("growth.lead.bookings.subject"),
    paragraphs: () => [t("growth.lead.bookings.p1"), t("growth.lead.bookings.p2")],
    button: () => t("growth.lead.bookings.button"),
  },
  {
    kind: "switching",
    days: 11,
    path: DEMO_PATH,
    subject: () => t("growth.lead.switching.subject"),
    paragraphs: () => [t("growth.lead.switching.p1"), t("growth.lead.switching.p2")],
    button: () => t("growth.lead.switching.button"),
  },
  {
    // Only while there are founder seats left (LeadSeriesService).
    kind: "offer",
    days: 16,
    path: DEMO_PATH,
    subject: () => t("growth.lead.offer.subject"),
    paragraphs: (v) => [t("growth.lead.offer.p1", { price: v.price, list: v.list }), t("growth.lead.offer.p2")],
    button: () => t("growth.lead.offer.button"),
  },
];

const TIPS: Array<{ kind: string; slug: string; subject: () => string; body: () => string }> = [
  { kind: "tip_wait_list", slug: "llenar-huecos-de-citas-canceladas", subject: () => t("growth.lead.tip.waitListSubject"), body: () => t("growth.lead.tip.waitList") },
  { kind: "tip_deposit", slug: "cobrar-senal-al-reservar", subject: () => t("growth.lead.tip.depositSubject"), body: () => t("growth.lead.tip.deposit") },
  { kind: "tip_reviews", slug: "conseguir-resenas-en-google", subject: () => t("growth.lead.tip.reviewsSubject"), body: () => t("growth.lead.tip.reviews") },
  { kind: "tip_returning", slug: "conseguir-que-las-clientas-vuelvan", subject: () => t("growth.lead.tip.returnSubject"), body: () => t("growth.lead.tip.returning") },
  { kind: "tip_cash", slug: "cierre-de-caja-salon", subject: () => t("growth.lead.tip.cashSubject"), body: () => t("growth.lead.tip.cash") },
  { kind: "tip_commissions", slug: "comisiones-equipo-salon", subject: () => t("growth.lead.tip.commissionsSubject"), body: () => t("growth.lead.tip.commissions") },
  { kind: "tip_promotions", slug: "promociones-salon-sin-perder-margen", subject: () => t("growth.lead.tip.promotionsSubject"), body: () => t("growth.lead.tip.promotions") },
  { kind: "tip_reminders", slug: "mensajes-recordatorio-de-cita", subject: () => t("growth.lead.tip.remindersSubject"), body: () => t("growth.lead.tip.reminders") },
  { kind: "tip_data", slug: "proteccion-de-datos-salon", subject: () => t("growth.lead.tip.dataSubject"), body: () => t("growth.lead.tip.data") },
  { kind: "tip_choose", slug: "elegir-programa-de-citas", subject: () => t("growth.lead.tip.chooseSubject"), body: () => t("growth.lead.tip.choose") },
];

/** The first tip goes a week after the last of the first emails. */
const FIRST_TIP_DAY = 23;

export const LEAD_SERIES: ReadonlyArray<LeadEmail> = [
  ...FIRST,
  ...TIPS.map(
    (tip, i): LeadEmail => ({
      kind: tip.kind,
      days: FIRST_TIP_DAY + 7 * i,
      path: guide(tip.slug),
      subject: tip.subject,
      paragraphs: () => [tip.body()],
      button: () => t("growth.lead.tip.button"),
    }),
  ),
];

const DAY_MS = 24 * 60 * 60 * 1000;
/** Never two emails closer than this, also when the job was down for days. */
export const MIN_GAP_MS = 2.5 * DAY_MS;

/** The next email due to a lead now, or null. `sent`: what she has had. */
export function nextLeadEmail(
  confirmedAt: Date,
  sent: ReadonlyArray<{ kind: string; sentAt: Date }>,
  now: Date,
): LeadEmail | null {
  const had = new Set(sent.map((s) => s.kind));
  const next = LEAD_SERIES.find((e) => !had.has(e.kind));
  if (!next || now.getTime() < confirmedAt.getTime() + next.days * DAY_MS) return null;
  const last = Math.max(0, ...sent.map((s) => s.sentAt.getTime()));
  return now.getTime() - last >= MIN_GAP_MS ? next : null;
}
