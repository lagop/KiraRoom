import { countryPackOf } from "@kira/shared";
import { Logger } from "@nestjs/common";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { createInterface } from "readline";
import { AeatSimulator } from "../invoices/fiscal/verifactu/aeat-trial-simulator";
import { runAeatTrial, TrialIssuer, trialMarkdown } from "../invoices/fiscal/verifactu/aeat-trial";
import { openPkcs12 } from "../invoices/fiscal/verifactu/certificate";
import { PRODUCER } from "../invoices/fiscal/verifactu/config";
import { Credentials, VerifactuTransport } from "../invoices/fiscal/verifactu/transport";

/**
 * Tries VERI*FACTU against the AEAT's test environment, from the owner's own
 * computer and with the owner's own certificate:
 *
 *   npm run verifactu:prueba
 *
 * It asks for the .p12 / .pfx file and its password in the terminal. Both
 * stay in this process: the password is not shown, and neither is written
 * anywhere. What it leaves is a report and the messages exchanged, in
 * <home>/kiraroom-verifactu-prueba/<date>.
 *
 *   --simulado   no certificate and no connection: a rehearsal
 *   --sello      the certificate is a seal ("certificado de sello")
 *
 * No database, no .env. It refuses to run on a server in production.
 */
function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) =>
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    }),
  );
}

/** Reads a line without showing it. */
function askHidden(question: string): Promise<string> {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) throw new Error("Abre un terminal para escribir la contraseña: no se admite por otra vía.");
  stdout.write(question);
  stdin.setRawMode(true);
  stdin.setEncoding("utf8");
  stdin.resume();
  return new Promise((resolve, reject) => {
    let value = "";
    const done = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write("\n");
    };
    const onData = (chunk: string) => {
      for (const c of chunk) {
        if (c === "\r" || c === "\n") {
          done();
          return resolve(value);
        }
        if (c === "\u0003") {
          done();
          return reject(new Error("Cancelado."));
        }
        if (c === "\u007f" || c === "\b") value = value.slice(0, -1);
        else if (c >= " ") value += c;
      }
    };
    stdin.on("data", onData);
  });
}

/** "SN=PERDOMO, givenName=ANA" or "CN=..., O=SALON SL": the name to declare. */
function nameIn(subject: string): string | null {
  const field = (...keys: string[]) =>
    keys.map((k) => new RegExp(`(?:^|, )${k}=([^,]+)`, "i").exec(subject)?.[1]?.trim()).find(Boolean) ?? null;
  const surname = field("SN", "surname");
  const given = field("GN", "givenName");
  return surname ? [surname, given].filter(Boolean).join(" ") : field("O");
}

async function openCertificate(seal: boolean): Promise<{ issuer: TrialIssuer; credentials: Credentials }> {
  const path = (await ask("Arrastra aquí el archivo del certificado (.p12 o .pfx) y pulsa Intro: ")).replace(/^& /, "").replace(/^["']|["']$/g, "");
  const file = readFileSync(path).toString("base64");
  const opened = openPkcs12(file, await askHidden("Contraseña del certificado (no se verá al escribir): "));
  const nif = opened.nif ?? (await ask("El certificado no dice el NIF. Escríbelo: ")).toUpperCase();
  const name = nif === PRODUCER.nif ? PRODUCER.name : (nameIn(opened.subject) ?? (await ask("Nombre o razón social del titular: ")));
  console.log(`\nCertificado de ${name}, válido hasta el ${opened.notAfter.toLocaleDateString(countryPackOf("ES").locale)}.`);
  return { issuer: { nif, name }, credentials: { key: opened.keyPem, cert: opened.certPem, type: seal ? "seal" : "personal" } };
}

async function checkQr(url: string): Promise<string> {
  const res = await fetch(`${url}&formato=json`, { signal: AbortSignal.timeout(20_000) });
  return Buffer.from(await res.arrayBuffer()).toString("latin1");
}

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Esta prueba no se ejecuta en el servidor.");
  // Whatever this terminal has set, the trial goes to the test environment.
  process.env.VERIFACTU_ENV = "test";
  const simulated = process.argv.includes("--simulado");
  // What goes wrong is told once, by this script.
  Logger.overrideLogger(false);

  console.log(
    simulated
      ? "Ensayo sin conexión: las respuestas son inventadas.\n"
      : "Prueba de Verifactu en el entorno de pruebas de la AEAT. No tiene efecto fiscal.\nSe envían facturas inventadas a nombre del titular del certificado. Tarda unos 3 minutos.\n",
  );
  const simulator = new AeatSimulator();
  const { issuer, credentials } = simulated
    ? { issuer: { nif: "12345678Z", name: "TITULAR DE PRUEBA" }, credentials: { key: "", cert: "", type: "personal" as const } }
    : await openCertificate(process.argv.includes("--sello"));

  const report = await runAeatTrial({
    issuer,
    credentials,
    transport: simulated ? simulator : new VerifactuTransport(),
    checkQr: simulated ? simulator.checkQr : checkQr,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, simulated ? 0 : ms)),
    say: (line) => console.log(line),
  });

  const at = new Date();
  const dir = join(homedir(), "kiraroom-verifactu-prueba", at.toISOString().slice(0, 19).replace(/:/g, "-") + (simulated ? "-ensayo" : ""));
  mkdirSync(dir, { recursive: true });
  const page = trialMarkdown(report, { simulated, at });
  writeFileSync(join(dir, "informe.md"), page, "utf8");
  report.exchanges.forEach((x, i) => {
    writeFileSync(join(dir, `envio-${i + 1}.xml`), x.sent, "utf8");
    writeFileSync(join(dir, `respuesta-${i + 1}.xml`), x.received, "utf8");
  });
  console.log(`\n${page}\nGuardado en ${dir}`);
  if (!report.finished) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((err: Error) => {
    console.error(`\n${err.message}`);
    process.exitCode = 1;
  });
}
