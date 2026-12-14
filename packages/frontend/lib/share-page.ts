/**
 * Sharing the salon's booking page: the message, the WhatsApp and email
 * links, the address each QR code points to, and the printable formats.
 * Pure, so the rules are tested without the browser (share-page.spec.ts).
 */
import { translatorFor, type Translate } from "./translate";

const es = translatorFor("es");

export interface ShareInfo {
  name: string;
  slug: string;
  logo: string | null;
  /** The salon's real address: own domain, subdomain or /sites/<slug>. */
  url: string;
  /** The address is the salon's own domain: printed codes depend on keeping it. */
  ownDomain?: boolean;
}

/** The text that goes with the link, in WhatsApp, email or the phone's share sheet. */
export function shareMessage(name: string, url: string, t: Translate = es): string {
  return t("libTexts.sharePage.message", { name, url });
}

export function whatsappShareUrl(name: string, url: string, t: Translate = es): string {
  return `https://wa.me/?text=${encodeURIComponent(shareMessage(name, url, t))}`;
}

export function emailShareUrl(name: string, url: string, t: Translate = es): string {
  const subject = t("libTexts.sharePage.emailSubject", { name });
  const body = t("libTexts.sharePage.emailBody", { name, url });
  return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/**
 * The address a QR code opens: the salon page, or the same page with a
 * professional or a service already chosen (the booking page reads
 * professionalId / serviceId).
 */
export function qrTargetUrl(base: string, filter?: { professionalId?: string; serviceId?: string }): string {
  const url = new URL(base);
  if (filter?.professionalId) url.searchParams.set("professionalId", filter.professionalId);
  if (filter?.serviceId) url.searchParams.set("serviceId", filter.serviceId);
  return url.toString();
}

/** The address without the scheme or a trailing slash, for printing under a QR. */
export function displayUrl(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

export type PrintFormat = "cartel-a4" | "cartel-a5" | "tarjetas" | "pegatinas";

export interface PrintFormatInfo {
  id: PrintFormat;
  title: string;
  description: string;
  /** Pieces per A4 sheet (1 for posters). */
  perSheet: number;
}

const FORMAT_SHEETS: ReadonlyArray<[PrintFormat, string, number]> = [
  ["cartel-a4", "posterA4", 1],
  ["cartel-a5", "posterA5", 1],
  ["tarjetas", "cards", 10],
  ["pegatinas", "stickers", 12],
];

/** The printable formats, in a language (libTexts.sharePage.formats). */
export function printFormats(t: Translate = es): ReadonlyArray<PrintFormatInfo> {
  return FORMAT_SHEETS.map(([id, key, perSheet]) => ({
    id,
    title: t(`libTexts.sharePage.formats.${key}.title`),
    description: t(`libTexts.sharePage.formats.${key}.description`),
    perSheet,
  }));
}

/** In Spanish; printFormats(t) for the salon's language. */
export const PRINT_FORMATS: ReadonlyArray<PrintFormatInfo> = printFormats();

export function isPrintFormat(value: string | null | undefined): value is PrintFormat {
  return PRINT_FORMATS.some((f) => f.id === value);
}

/** Headline on printables: "Reserva tu cita", or with a professional or service named. */
export function printHeadline(opts: { professional?: string | null; service?: string | null }, t: Translate = es): string {
  if (opts.professional) return t("libTexts.sharePage.headlineWith", { name: opts.professional });
  if (opts.service) return t("libTexts.sharePage.headlineService", { service: opts.service });
  return t("libTexts.sharePage.headline");
}

/** File name for a downloaded QR or image, from the salon's slug. */
export function shareFileName(slug: string, kind: "qr" | "redes", ext: "png" | "svg", suffix = ""): string {
  const clean = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  return [kind, clean(slug), suffix ? clean(suffix) : ""].filter(Boolean).join("-") + `.${ext}`;
}

/**
 * The services worth a QR code: active and bookable online. One the salon
 * takes by phone only would open a page that cannot book it.
 */
export function qrServices<S extends { isActive?: boolean | null; isOnlineBookable?: boolean | null }>(list: S[]): S[] {
  return (list ?? []).filter((s) => s.isActive !== false && s.isOnlineBookable !== false);
}

/**
 * The note under the codes. On the salon's own domain, printed codes work
 * only while she keeps that domain; on KiraRoom's address they keep working.
 */
export function printedCodesNote(info: Pick<ShareInfo, "url" | "ownDomain">, t: Translate = es): string {
  const where = displayUrl(info.url);
  if (info.ownDomain) return t("libTexts.sharePage.codesOwnDomain", { where });
  return t("libTexts.sharePage.codesKiraRoom", { where });
}
