import { execFileSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { clientText, clientTextKeys } from "./client-texts";

describe("clientText", () => {
  it("gives the sentence and fills in its names", () => {
    expect(clientText("email.greetingNoName")).toBe("Hola,");
    expect(clientText("email.greeting", { name: "Ana" })).toBe("Hola Ana,");
    expect(clientText("email.appointment.cancelDeadlineHours", { hours: 24 })).toBe(
      "Puedes cancelar online hasta 24 h antes.",
    );
  });

  it("puts a value in as given: escaping is the caller's, as it was in a template string", () => {
    expect(clientText("email.greeting", { name: "<strong>Ana</strong>" })).toBe("Hola <strong>Ana</strong>,");
  });

  it("does not read a value's own braces as names", () => {
    expect(clientText("email.greeting", { name: "{salon}" })).toBe("Hola {salon},");
  });

  it("throws for a key that is not there, rather than sending the key", () => {
    expect(() => clientText("email.nothing.here")).toThrow("client text not in the catalogue: email.nothing.here");
    // A group is not a sentence.
    expect(() => clientText("email.appointment")).toThrow("not in the catalogue");
  });

  it("throws when a name is left without a value, rather than sending {name}", () => {
    expect(() => clientText("email.greeting")).toThrow("nothing given for {name}");
    expect(() => clientText("email.greeting", { nombre: "Ana" })).toThrow("nothing given for {name}");
  });

  it("reads a country's locale through its language: es-ES and es-MX say what es says until they have their own", () => {
    for (const locale of ["es", "es-ES", "es-MX"]) {
      expect(clientText("sms.defaultSalon", {}, locale)).toBe("Tu salón");
    }
  });

  it("reads the default country's catalogue for a locale that has none", () => {
    expect(clientText("sms.defaultSalon", {}, "fr-FR")).toBe("Tu salón");
  });
});

/**
 * The code and the catalogue say the same things. A key asked for and not
 * there is an email that fails when it is sent; a key there and never asked
 * for is a sentence someone will translate for nothing.
 */
describe("the catalogue and the code agree", () => {
  const backendSrc = path.resolve(__dirname, "..");
  const sources = execFileSync("git", ["ls-files", "--", "."], { cwd: backendSrc, encoding: "utf8" })
    .split("\n")
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".spec.ts"))
    .filter((f) => /clientText|client-texts/.test(fs.readFileSync(path.join(backendSrc, f), "utf8")));

  /** Every string given to t(...) in a file that imports clientText as t, with its place. */
  const asked: Array<{ key: string; where: string }> = [];
  const dynamic: string[] = [];
  for (const rel of sources) {
    if (rel.endsWith("client-texts.ts")) continue;
    const lines = fs.readFileSync(path.join(backendSrc, rel), "utf8").split("\n");
    lines.forEach((line, i) => {
      for (const m of line.matchAll(/\bt\(\s*(["'`])([\w.]+)\1/g)) asked.push({ key: m[2], where: `${rel}:${i + 1}` });
      // Anything but a quoted key given to t( is a key this test cannot read.
      if (/\bt\(\s*[^"'`\s)]/.test(line)) dynamic.push(`${rel}:${i + 1}: ${line.trim()}`);
    });
  }
  const keys = new Set(clientTextKeys("es"));

  it("finds the callers", () => {
    expect(sources.length).toBeGreaterThanOrEqual(3);
    expect(asked.length).toBeGreaterThan(80);
  });

  it("every key the code asks for is in the catalogue", () => {
    expect(asked.filter((a) => !keys.has(a.key)).map((a) => `${a.where}: ${a.key}`)).toEqual([]);
  });

  it("every sentence of the catalogue is asked for somewhere", () => {
    const used = new Set(asked.map((a) => a.key));
    expect([...keys].filter((k) => !used.has(k))).toEqual([]);
  });

  it("no key is built at run time, where this test could not see it", () => {
    expect(dynamic).toEqual([]);
  });
});

describe("the catalogue's sentences", () => {
  const es = clientTextKeys("es");

  it("has no empty sentence and no name written with anything but letters", () => {
    for (const key of es) {
      const sentence = clientText(key, new Proxy({}, { get: (_t, name) => `<${String(name)}>`, has: () => true }) as Record<string, string>);
      expect(sentence.trim().length).toBeGreaterThan(0);
      expect(sentence).not.toMatch(/\{[^}]*\}/);
    }
  });

  it("an SMS sentence is plain text: no HTML", () => {
    for (const key of es.filter((k) => k.startsWith("sms.") || k.startsWith("inApp."))) {
      const sentence = clientText(key, new Proxy({}, { get: () => "x" }) as Record<string, string>);
      expect(sentence).not.toMatch(/[<>]/);
    }
  });
});
