import { randomUUID } from "crypto";
import { countryPackOf } from "@kira/shared";
import { InvoiceCalculator } from "../../invoice-calculator.service";
import { issueDateOfDay, RECTIFICATION_SERIES, salonDay, SIMPLIFIED_SERIES } from "../../invoice-numbering";
import { TrialStore } from "./aeat-trial-store";
import { environment } from "./config";
import { Credentials, TransportReply, VerifactuTransport } from "./transport";
import { VerifactuDispatcher } from "./verifactu-dispatcher.service";
import { installationNumberFor, VerifactuRecordsService } from "./verifactu-records.service";
import type { ZeroRateTreatment } from "./zero-rate";

/**
 * A trial of VERI*FACTU against the AEAT's test environment (preproducción):
 * made-up invoices, issued by the holder of the certificate, through the same
 * services that issue and send a salon's. Nothing of it has tax effect.
 *
 * It answers what no local test can: whether the AEAT takes each kind of
 * record KiraRoom generates, and the two points its own documents contradict
 * each other on (`doubt` below).
 *
 * Run by scripts/verifactu-aeat-trial.ts. It never sends to production.
 */

export interface TrialIssuer {
  nif: string;
  name: string;
}

export type TrialVerdict = "ok" | "problem" | "info";

export interface TrialResult {
  title: string;
  kind: string;
  numSerie: string;
  answer: string;
  verdict: TrialVerdict;
  note?: string;
}

export interface TrialReport {
  finished: boolean;
  /** Why it stopped, when it did not finish. */
  stoppedBy?: string;
  results: TrialResult[];
  exchanges: Array<{ sent: string; received: string }>;
}

export interface TrialDeps {
  issuer: TrialIssuer;
  credentials: Credentials;
  transport: Pick<VerifactuTransport, "post">;
  /** The AEAT's public check of a QR; its raw answer. */
  checkQr: (url: string) => Promise<string>;
  sleep: (ms: number) => Promise<void>;
  say: (line: string) => void;
}

/** A public body's own, public NIF: the census check needs one that exists. */
const KNOWN_RECIPIENT = { name: "AGENCIA ESTATAL DE ADMINISTRACION TRIBUTARIA", nif: "Q2826000H" };
/** The right shape and check letter, with a name that is nobody's. */
const UNKNOWN_RECIPIENT = { name: "CLIENTE INVENTADO DE PRUEBA", nif: "00000001R" };

type Regime = "iva" | "igic" | "ipsi";

interface Scenario {
  key: string;
  title: string;
  regime?: Regime;
  zeroRate?: ZeroRateTreatment;
  lines: Array<[description: string, cents: number, taxRate: number]>;
  recipient?: { name: string; nif: string };
  ticket?: boolean;
  /** The official documents disagree: either answer is a finding, not a failure. */
  doubt?: string;
  /** The AEAT is expected to find an error in it. */
  wrong?: boolean;
}

const SCENARIOS: Scenario[] = [
  { key: "ticket", title: "Ticket con IVA al 21 %", ticket: true, lines: [["Corte mujer", 2500, 21]] },
  { key: "rates", title: "Ticket con dos tipos de IVA", ticket: true, lines: [["Corte mujer", 2500, 21], ["Libro", 1000, 4]] },
  { key: "full", title: "Factura completa con NIF", recipient: KNOWN_RECIPIENT, lines: [["Tratamiento capilar", 6000, 21]] },
  { key: "ticket-nif", title: "Ticket con el NIF de la clienta", ticket: true, recipient: KNOWN_RECIPIENT, lines: [["Manicura", 1800, 21]] },
  { key: "exempt", title: "Venta exenta de IVA (artículo 20)", zeroRate: "E1", lines: [["Servicio exento", 3000, 0]] },
  { key: "zero", title: "Venta sujeta al 0 % de IVA", zeroRate: "S1", lines: [["Producto al 0 %", 500, 0]] },
  { key: "igic", title: "Ticket con IGIC al 7 %", regime: "igic", ticket: true, lines: [["Corte mujer", 2500, 7]] },
  {
    key: "igic-e7",
    title: "Canarias sin IGIC, pequeño empresario (código E7)",
    regime: "igic",
    zeroRate: "E7",
    ticket: true,
    lines: [["Corte mujer", 2500, 0]],
    doubt: "El documento de validaciones pide E7 y las preguntas frecuentes dicen E6.",
  },
  {
    key: "igic-e6",
    title: "Canarias sin IGIC, con el código E6",
    regime: "igic",
    zeroRate: "E6",
    ticket: true,
    lines: [["Corte mujer", 2500, 0]],
    doubt: "Es la otra lectura del caso anterior.",
  },
  {
    key: "ipsi",
    title: "Ticket con IPSI al 4 %, con clave de régimen",
    regime: "ipsi",
    ticket: true,
    lines: [["Corte mujer", 2500, 4]],
    doubt: "El documento de validaciones obliga a poner la clave y las preguntas frecuentes dicen que no se ponga.",
  },
  { key: "void", title: "Ticket que después se anula", ticket: true, lines: [["Cobro por error", 1000, 21]] },
  { key: "wrong", title: "Factura con un NIF que no corresponde al nombre", recipient: UNKNOWN_RECIPIENT, wrong: true, lines: [["Peinado", 2000, 21]] },
];

class Stopped extends Error {}

export async function runAeatTrial(deps: TrialDeps): Promise<TrialReport> {
  if (environment() !== "test") throw new Error("La prueba solo se puede hacer en el entorno de pruebas de la AEAT");

  const report: TrialReport = { finished: false, results: [], exchanges: [] };
  const store = new TrialStore();
  const tenantId = randomUUID();
  const timezone = "Atlantic/Canary";
  await store.tenant.create({
    data: { id: tenantId, name: deps.issuer.name, legalName: deps.issuer.name, taxId: deps.issuer.nif, timezone, fiscalSettings: {}, anonymizedAt: null },
  });
  await store.verifactuChain.create({ data: { tenantId, installationNumber: installationNumberFor(tenantId) } });
  await store.fiscalCertificate.create({
    data: {
      tenantId,
      isActive: true,
      notAfter: new Date(Date.now() + 86_400_000),
      certificateType: deps.credentials.type,
      encryptedKeyPair: JSON.stringify({ keyPem: deps.credentials.key, certPem: deps.credentials.cert }),
    },
  });
  const records = new VerifactuRecordsService(store as any);
  const transport = {
    post: async (...args: Parameters<VerifactuTransport["post"]>): Promise<TransportReply> => {
      const reply = await deps.transport.post(...args);
      report.exchanges.push({ sent: args[1], received: reply.body });
      return reply;
    },
  };
  // The key pair never leaves memory: nothing is encrypted, so nothing to decrypt.
  const dispatcher = new VerifactuDispatcher(store as any, { decrypt: (v: string) => v } as any, transport as any);

  // Numbers of this run: the AEAT refuses one it already has, also here.
  const run = new Date().toISOString().replace(/\D/g, "").slice(2, 14);
  const calculator = new InvoiceCalculator();
  let count = 0;

  async function issue(s: Pick<Scenario, "lines" | "recipient" | "regime" | "zeroRate" | "ticket">, rectifies?: string): Promise<string> {
    await store.tenant.update({
      where: { id: tenantId },
      data: { fiscalSettings: { taxRegime: s.regime ?? "iva", zeroRateTreatment: s.zeroRate ?? "none" } },
    });
    const totals = calculator.compute(
      s.lines.map(([description, unitPriceCents, taxRate]) => ({ description, quantity: 1, unitPriceCents, taxRate })),
    );
    const invoice = await store.invoice.create({
      data: {
        tenantId,
        series: rectifies ? RECTIFICATION_SERIES : s.ticket ? SIMPLIFIED_SERIES : "A",
        number: `${run}-${String(++count).padStart(3, "0")}`,
        issueDate: issueDateOfDay(salonDay(new Date(), timezone)),
        recipientName: s.recipient?.name ?? "Cliente final",
        recipientTaxId: s.recipient?.nif ?? null,
        rectifiesInvoiceId: rectifies ?? null,
        taxBreakdown: totals.taxBreakdown,
        totalCents: totals.totalCents,
        lines: s.lines.map(([description]) => ({ description })),
      },
    });
    await records.recordInvoice(store as any, invoice.id);
    return invoice.id;
  }

  /** Sends what is waiting, and waits what the AEAT asks for before the next submission. */
  async function send(what: string, last = false): Promise<void> {
    deps.say(`Enviando ${what}…`);
    const outcome = await dispatcher.sendNext(tenantId);
    if (outcome.kind === "fault") throw new Stopped(`La AEAT ha rechazado el envío entero: ${outcome.message}`);
    if (outcome.kind === "unreachable" || outcome.kind === "not-prepared") throw new Stopped(outcome.message);
    if (outcome.kind !== "sent") throw new Stopped(`No se ha enviado nada (${outcome.kind})`);
    deps.say(`  Respuesta: ${outcome.accepted} admitidos, ${outcome.rejected} rechazados.`);
    const chain = await store.verifactuChain.findUniqueOrThrow({ where: { tenantId } });
    if (last) return;
    deps.say(`  La AEAT pide esperar ${chain.waitSeconds} segundos antes del siguiente envío.`);
    await deps.sleep(Math.max(0, chain.nextSendAt.getTime() - Date.now()));
    await store.verifactuChain.update({ where: { tenantId }, data: { nextSendAt: new Date() } });
  }

  const newest = (invoiceId: string) => store.verifactuRecord.findFirst({ where: { invoiceId }, orderBy: { sequence: "desc" } });

  async function note(title: string, invoiceId: string, options: { doubt?: string; wrong?: boolean } = {}) {
    const record = (await newest(invoiceId))!;
    const error = record.errorCode ? ` (${record.errorCode}: ${record.errorDescription ?? ""})` : "";
    const accepted = record.status === "accepted";
    const words: Record<string, string> = {
      accepted: "Admitido",
      accepted_with_errors: "Admitido con errores",
      rejected: "Rechazado",
      pending: "Sin respuesta",
    };
    let verdict: TrialVerdict = accepted ? "ok" : "problem";
    let text: string | undefined;
    if (options.doubt) {
      verdict = "info";
      text = options.doubt;
    } else if (options.wrong) {
      verdict = accepted ? "info" : "ok";
      text = accepted ? "Se esperaba un error: el entorno de pruebas no ha comprobado el nombre." : "Es lo que se esperaba: el NIF no corresponde al nombre.";
    }
    report.results.push({
      title,
      kind: record.kind === "anulacion" ? "Anulación" : record.tipoFactura,
      numSerie: record.numSerie,
      answer: words[record.status] + error,
      verdict,
      note: text,
    });
  }

  async function qr(title: string, url: string, found: boolean) {
    let answer: string;
    let verdict: TrialVerdict = "info";
    try {
      const raw = await deps.checkQr(url);
      let message = raw.slice(0, 200);
      try {
        message = String(JSON.parse(raw).mensaje ?? message);
      } catch {
        // Not the JSON it answers with today: shown as it came.
      }
      answer = message;
      verdict = /no encontrada/i.test(message) === !found ? "ok" : "problem";
    } catch (err) {
      answer = `No se ha podido comprobar: ${(err as Error).message}`;
    }
    report.results.push({ title, kind: "QR", numSerie: "", answer, verdict });
  }

  try {
    const ids: Record<string, string> = {};
    for (const s of SCENARIOS) ids[s.key] = await issue(s);
    await send(`${SCENARIOS.length} facturas de prueba`);
    for (const s of SCENARIOS) await note(s.title, ids[s.key], s);

    const refund = await issue({ ticket: true, lines: [["Devolución parcial", -500, 21]] }, ids.ticket);
    const credit = await issue({ recipient: KNOWN_RECIPIENT, lines: [["Descuento acordado", -1000, 21]] }, ids.full);
    await records.recordAnulacion(store as any, ids.void);
    const failed = (await newest(ids.wrong))!.status !== "accepted";
    if (failed) {
      await store.invoice.update({
        where: { id: ids.wrong },
        data: { recipientName: KNOWN_RECIPIENT.name, recipientTaxId: KNOWN_RECIPIENT.nif },
      });
      await records.recordSubsanacion(tenantId, ids.wrong);
    }
    await send("las rectificativas, la anulación y la corrección");
    await note("Rectificativa de un ticket", refund);
    await note("Rectificativa de una factura completa", credit);
    await note("Anulación de un ticket", ids.void);
    if (failed) await note("Corrección de la factura con el NIF equivocado", ids.wrong);

    // The answer to a submission lost on the way: the same record goes again.
    const first = (await store.verifactuRecord.findFirst({ where: { invoiceId: ids.ticket } }))!;
    await store.verifactuRecord.update({ where: { id: first.id }, data: { status: "pending" } });
    await send("de nuevo una factura ya registrada", true);
    await note("La misma factura enviada dos veces", ids.ticket);

    const ticket = (await store.invoice.findUniqueOrThrow({ where: { id: ids.ticket } })).fiscalQrUrl as string;
    await qr("QR de una factura registrada", ticket, true);
    await qr("QR con el importe cambiado", ticket.replace(/importe=.*$/, "importe=1.00"), false);
    report.finished = true;
  } catch (err) {
    if (!(err instanceof Stopped)) throw err;
    report.stoppedBy = err.message;
  }
  return report;
}

const MARK: Record<TrialVerdict, string> = { ok: "Bien", problem: "REVISAR", info: "A decidir" };

/** The report as a Markdown page: results only, no certificate and no key. */
export function trialMarkdown(report: TrialReport, options: { simulated: boolean; at: Date }): string {
  const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
  const count = (v: TrialVerdict) => report.results.filter((r) => r.verdict === v).length;
  return [
    `# Prueba de Verifactu con la Agencia Tributaria`,
    "",
    `Fecha: ${options.at.toLocaleString(countryPackOf("ES").locale, { timeZone: "Atlantic/Canary" })}`,
    "",
    options.simulated
      ? "**Ensayo sin conexión: las respuestas son inventadas. No demuestra nada sobre la Agencia Tributaria.**"
      : "Entorno de pruebas de la AEAT: no tiene ningún efecto fiscal.",
    "",
    report.finished ? `Resultado: ${count("ok")} bien, ${count("problem")} por revisar, ${count("info")} a decidir.` : `**No ha terminado.** ${report.stoppedBy ?? ""}`,
    "",
    "| Caso | Tipo | Número | Respuesta | Valoración |",
    "|---|---|---|---|---|",
    ...report.results.map((r) => `| ${cell(r.title)} | ${cell(r.kind)} | ${cell(r.numSerie)} | ${cell(r.answer)} | ${MARK[r.verdict]}${r.note ? `. ${cell(r.note)}` : ""} |`),
    "",
  ].join("\n");
}
