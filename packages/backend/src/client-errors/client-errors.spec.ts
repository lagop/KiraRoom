import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import * as Sentry from "@sentry/node";
import { cleanReport, fingerprint, isNoise, screenOf } from "./client-error";
import { ClientErrorDto } from "./client-error.dto";
import { ClientErrorsService, MAX_ALERTS_PER_DAY, REPEATS_TO_ALERT } from "./client-errors.service";

function setup() {
  const counts = new Map<string, number>();
  const redis = {
    increment: jest.fn(async (k: string) => {
      counts.set(k, (counts.get(k) ?? 0) + 1);
      return counts.get(k)!;
    }),
  };
  const alerts = { notify: jest.fn(async (..._: string[]) => true) };
  return { alerts, svc: new ClientErrorsService(alerts as any, redis as any) };
}
const render = { kind: "render" as const, message: "Cannot read properties of undefined (reading 'map')", path: "/dashboard/clients" };

describe("what a browser reports", () => {
  it("keeps the screen and not whose it was", () => {
    expect(screenOf("/dashboard/clients/3f0c9a52-1111-4222-8333-444455556666?tab=1#x")).toBe("/dashboard/clients/:id");
    expect(screenOf("/public/cita/abcDEF123456789012345x.ZZ99aa88bb77cc66dd55")).toBe("/public/cita/:token");
    expect(screenOf("/sites/salon-ribera")).toBe("/sites/salon-ribera");
    expect(screenOf("https://example.test/x")).toBe("/");
    expect(screenOf(undefined)).toBe("/");
  });

  it("leaves emails, phones, links and tokens out of the message and the stack", () => {
    // Put together here so that no scanner takes it for a real one.
    const token = ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "abcdefghijklmnop"].join(".");
    const r = cleanReport({
      kind: "error",
      message: "No client ana.ruiz@example.test with 600 111 222",
      stack: "Error\n at f (https://app.example.test/_next/a.js?dpl=ana@example.test:1:2)\n token " + token,
      digest: "12345<script>",
    });
    expect(r.message).toBe("No client [email] with [phone]");
    expect(r.stack).toContain("_next/a.js");
    expect(r.stack).not.toMatch(/ana@|eyJ/);
    expect(r.digest).toBe("12345script");
  });

  it("does not take for a fault of ours what is not", () => {
    for (const message of ["ResizeObserver loop limit exceeded", "Script error.", "Failed to fetch", "Load failed", "ChunkLoadError: Loading chunk 12 failed"]) {
      expect(isNoise({ message })).toBe(true);
    }
    expect(isNoise({ message: "x is null", stack: "at chrome-extension://abc/content.js" })).toBe(true);
    expect(isNoise(render)).toBe(false);
  });

  it("is the same failure with other ids, in another salon's page; not on another screen", () => {
    const f = (message: string, path: string) => fingerprint({ message, path });
    expect(f("No service 12 in 3f0c9a52-1111-4222-8333-444455556666", "/sites/uno")).toBe(f("No service 7 in 9a0c9a52-1111-4222-8333-444455556666", "/sites/dos"));
    expect(f("x", "/dashboard/pos")).not.toBe(f("x", "/dashboard/clients"));
  });

  it("refuses what is too long or of no known kind", () => {
    const errors = (o: object) => validateSync(plainToInstance(ClientErrorDto, o), { whitelist: true }).map((e) => e.property);
    expect(errors(render)).toEqual([]);
    expect(errors({ kind: "spam", message: "x".repeat(2001), stack: "x".repeat(8001) }).sort()).toEqual(["kind", "message", "stack"]);
  });
});

describe("who is told", () => {
  let capture: jest.SpyInstance;
  beforeEach(() => {
    capture = jest.spyOn(Sentry, "captureException").mockReturnValue("id");
  });
  afterEach(() => capture.mockRestore());

  it("a lost page is told the first time, and only that time", async () => {
    const { svc, alerts } = setup();
    expect(await svc.record(render)).toBe("alerted");
    expect(await svc.record(render)).toBe("counted");
    expect(alerts.notify).toHaveBeenCalledTimes(1);
    expect(alerts.notify.mock.calls[0].slice(0, 2)).toEqual(["client_error", "/dashboard/clients"]);
    expect(capture).toHaveBeenCalledTimes(2);
  });

  it("something in the background is told when it keeps happening", async () => {
    const { svc, alerts } = setup();
    const report = { kind: "unhandledrejection" as const, message: "boom", path: "/dashboard/pos" };
    for (let i = 1; i < REPEATS_TO_ALERT; i++) expect(await svc.record(report)).toBe("counted");
    expect(await svc.record(report)).toBe("alerted");
    expect(await svc.record(report)).toBe("counted");
    expect(alerts.notify).toHaveBeenCalledTimes(1);
  });

  it("noise goes nowhere", async () => {
    const { svc, alerts } = setup();
    expect(await svc.record({ kind: "error", message: "Script error." })).toBe("ignored");
    expect(capture).not.toHaveBeenCalled();
    expect(alerts.notify).not.toHaveBeenCalled();
  });

  it("whoever posts made-up errors cannot fill the inbox", async () => {
    const { svc, alerts } = setup();
    for (let i = 0; i < MAX_ALERTS_PER_DAY + 15; i++) await svc.record({ ...render, path: `/screen-${"abcdefghijklmnopqrstuvwxyz"[i]}` });
    expect(alerts.notify).toHaveBeenCalledTimes(MAX_ALERTS_PER_DAY);
  });
});
