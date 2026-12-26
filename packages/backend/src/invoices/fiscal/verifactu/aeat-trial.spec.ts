import { runAeatTrial, TrialDeps, trialMarkdown } from "./aeat-trial";
import { AeatSimulator } from "./aeat-trial-simulator";
import { validateNif } from "../../../common/validation/nif.validator";
import { validateAgainstXsd } from "./xsd.test";

jest.setTimeout(60_000);

describe("the trial against the AEAT's test environment", () => {
  const saved = process.env.VERIFACTU_ENV;
  beforeEach(() => {
    process.env.VERIFACTU_ENV = "test";
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.VERIFACTU_ENV;
    else process.env.VERIFACTU_ENV = saved;
  });

  const deps = (sim: AeatSimulator, extra: Partial<TrialDeps> = {}): TrialDeps => ({
    issuer: { nif: "12345678Z", name: "TITULAR DE PRUEBA" },
    credentials: { key: "THE-KEY", cert: "THE-CERT", type: "personal" },
    transport: sim,
    checkQr: sim.checkQr,
    sleep: async () => undefined,
    say: () => undefined,
    ...extra,
  });

  it("sends every kind of record, valid against the official schema", async () => {
    const sim = new AeatSimulator();
    const report = await runAeatTrial(deps(sim));

    expect(report.stoppedBy).toBeUndefined();
    expect(report.finished).toBe(true);
    expect(report.results.filter((r) => r.verdict === "problem")).toEqual([]);
    expect(sim.bodies).toHaveLength(3);
    for (const body of sim.bodies) {
      const inner = /<sum:RegFactuSistemaFacturacion[\s\S]*<\/sum:RegFactuSistemaFacturacion>/.exec(body)![0];
      const ns = /xmlns:sum="[^"]+" xmlns:sum1="[^"]+"/.exec(body)![0];
      const doc = inner.replace("<sum:RegFactuSistemaFacturacion", `<sum:RegFactuSistemaFacturacion ${ns}`);
      expect(await validateAgainstXsd(doc, "SuministroLR.xsd")).toEqual([]);
    }
    const all = sim.bodies.join("");
    for (const type of ["F1", "F2", "R1", "R5"]) expect(all).toContain(`<sum1:TipoFactura>${type}</sum1:TipoFactura>`);
    for (const code of ["E1", "E6", "E7"]) expect(all).toContain(`<sum1:OperacionExenta>${code}</sum1:OperacionExenta>`);
    for (const tax of ["01", "02", "03"]) expect(all).toContain(`<sum1:Impuesto>${tax}</sum1:Impuesto>`);
    expect(all).toContain("<sum1:RegistroAnulacion>");
    // The rejected one goes again as the correction of a record the AEAT does not hold.
    expect(all).toContain("<sum1:Subsanacion>S</sum1:Subsanacion><sum1:RechazoPrevio>X</sum1:RechazoPrevio>");
  });

  it("the answers are read by the application's own parser, in the official shape", async () => {
    const sim = new AeatSimulator();
    const report = await runAeatTrial(deps(sim));
    const twice = report.results.find((r) => r.title === "La misma factura enviada dos veces")!;
    expect(twice).toMatchObject({ verdict: "ok", answer: expect.stringContaining("3000") });
    expect(report.results.find((r) => r.title.startsWith("Factura con un NIF"))).toMatchObject({ verdict: "ok" });
    expect(report.results.find((r) => r.title.startsWith("QR con"))).toMatchObject({ verdict: "ok" });
  });

  it("leaves neither the key nor the certificate in what it writes", async () => {
    const report = await runAeatTrial(deps(new AeatSimulator()));
    const written = trialMarkdown(report, { simulated: false, at: new Date() }) + JSON.stringify(report);
    expect(written).not.toMatch(/THE-KEY|THE-CERT/);
  });

  it("stops, and says why, when the AEAT refuses the whole submission", async () => {
    const fault =
      `<env:Envelope xmlns:env="http://schemas.xmlsoap.org/soap/envelope/"><env:Body><env:Fault><faultcode>env:Client</faultcode>` +
      `<faultstring>Codigo[4112].El titular del certificado debe ser Obligado Emision</faultstring></env:Fault></env:Body></env:Envelope>`;
    const report = await runAeatTrial(deps(new AeatSimulator(), { transport: { post: async () => ({ status: 500, body: fault }) } }));
    expect(report).toMatchObject({ finished: false, stoppedBy: expect.stringContaining("El titular del certificado") });
    expect(trialMarkdown(report, { simulated: false, at: new Date() })).toContain("No ha terminado");
  });

  it("says it when the AEAT does not take the certificate", async () => {
    const location = "https://sede.agenciatributaria.gob.es/Sede/errores/erro4011.html";
    const report = await runAeatTrial(deps(new AeatSimulator(), { transport: { post: async () => ({ status: 302, body: "", location }) } }));
    expect(report).toMatchObject({ finished: false, stoppedBy: expect.stringContaining("no admite el certificado") });
  });

  it("never runs against production", async () => {
    process.env.VERIFACTU_ENV = "production";
    const sim = new AeatSimulator();
    await expect(runAeatTrial(deps(sim))).rejects.toThrow(/entorno de pruebas/);
    expect(sim.bodies).toHaveLength(0);
  });

  it("names recipients with a NIF of the right form", () => {
    expect(validateNif("Q2826000H").valid).toBe(true);
    expect(validateNif("00000001R").valid).toBe(true);
  });
});
