/**
 * Tests for EmailService.
 *
 * Sprint 2 / Workstream 2.3 deliverable. Covers the four new
 * transactional templates + their shared gate (`shouldSkipBouncedUser`)
 * + the RFC 8058 `List-Unsubscribe` header auto-derivation.
 *
 * Approach: stub the Resend SDK so we can capture what `sendEmail`
 * calls it with, then assert on the captured payload. The prisma
 * `user.findUnique` is stubbed for the bounce-skip path.
 *
 * The pre-existing appointment / confirmation / rebooking templates
 * use `TranslationsService` for i18n and aren't exercised here —
 * they're orthogonal to the Sprint 2 transactional surface and have
 * their own assumptions about the translations schema. The 5 templates
 * tested below are the customer-facing ones whose behaviour we just
 * changed.
 */

import {
  EmailService,
  EMAIL_SEND_TIMEOUT_MS,
  isRetryableSendError,
  bugReportExcerpt,
  BUG_REPORT_ACK_EXCERPT_CHARS,
  FIRST_BOOKING_TIPS,
  SHARE_PLACES,
  TRIAL_TIPS_FOOTER,
  VERIFY_UNLOCKS,
} from "./email.service";
import { isPlaceholderEmail, placeholderEmail, realEmail } from "../../common/placeholder-email";

// ────────────────────── mock helpers

function makePrismaMock() {
  const users = new Map<string, any>();
  return {
    users,
    prisma: {
      user: {
        findUnique: async (args: any) => {
          const email = (args.where.email as string).toLowerCase();
          const row = users.get(email);
          if (!row) return null;
          if (args.select) {
            const out: any = {};
            for (const k of Object.keys(args.select)) out[k] = row[k];
            return out;
          }
          return row;
        },
      },
    } as any,
  };
}

function makeConfigMock(env: Record<string, string | undefined> = {}) {
  return {
    get: (key: string) => env[key],
  } as any;
}

function makeTranslationsMock() {
  // The new transactional templates don't use TranslationsService
    // (they hard-code Spanish copy). A no-op stub is enough.
  return {
    translate: () => "translated",
  } as any;
}

function makeResendMock() {
  const calls: any[] = [];
  const resend = {
    emails: {
      send: async (payload: any) => {
        calls.push(payload);
        return { data: { id: `resend-${calls.length}` }, error: null };
      },
    },
    batch: {
      send: async () => ({ data: { data: [] }, error: null }),
    },
  };
  return { resend, calls };
}

function makeService(opts?: {
  env?: Record<string, string | undefined>;
  resendCalls?: any[];
  resendError?: { message: string } | null;
}) {
  const env = {
    RESEND_API_KEY: "re_test_key",
    EMAIL_FROM: "KiraRoom <hola@kiraroom.com>",
    APP_BASE_URL: "https://app.kiraroom.com",
    ...opts?.env,
  };
  const config = makeConfigMock(env);
  const translations = makeTranslationsMock();
  const prismaMock = makePrismaMock();
  const service = new EmailService(config, translations, prismaMock.prisma);
  const { resend, calls } = makeResendMock();
  if (opts?.resendError) {
    const origSend = resend.emails.send;
    resend.emails.send = async (payload: any) => {
      calls.push(payload);
      return { data: null, error: opts.resendError };
    };
  }
  (service as any).resend = resend;
  // The client is rebuilt when the key in force changes; this one is it.
  (service as any).resendKey = env.RESEND_API_KEY;
  return { service, calls, prismaMock, config, resend };
}

// ────────────────────── tests

describe("EmailService.shouldSkipBouncedUser", () => {
  it("returns true when the recipient User has emailBouncedAt set", async () => {
    const m = makePrismaMock();
    m.users.set("bounced@example.com", {
      email: "bounced@example.com",
      emailBouncedAt: new Date("2026-06-01T10:00:00Z"),
    });
    const { service } = makeService();
    // Inject the prisma mock into the service via the same prismaMock
    // (EmailService holds a reference at construction time).
    (service as any).prisma = m.prisma;
    expect(
      await (service as any).shouldSkipBouncedUser("bounced@example.com"),
    ).toBe(true);
  });

  it("returns false when the recipient User exists with no bounce", async () => {
    const m = makePrismaMock();
    m.users.set("clean@example.com", {
      email: "clean@example.com",
      emailBouncedAt: null,
    });
    const { service } = makeService();
    (service as any).prisma = m.prisma;
    expect(
      await (service as any).shouldSkipBouncedUser("clean@example.com"),
    ).toBe(false);
  });

  it("returns false when the recipient is not a User (fail open)", async () => {
    const { service } = makeService();
    expect(
      await (service as any).shouldSkipBouncedUser("nobody@example.com"),
    ).toBe(false);
  });

  it("normalises the lookup email to lowercase", async () => {
    const m = makePrismaMock();
    let queriedWith: string | undefined;
    m.prisma.user.findUnique = async (args: any) => {
      queriedWith = args.where.email;
      return null;
    };
    const { service } = makeService();
    (service as any).prisma = m.prisma;
    await (service as any).shouldSkipBouncedUser("MIXED@Example.COM");
    expect(queriedWith).toBe("mixed@example.com");
  });

  it("fails open (returns false) when the lookup itself errors", async () => {
    const { service } = makeService();
    (service as any).prisma = {
      user: {
        findUnique: async () => {
          throw new Error("DB unavailable");
        },
      },
    };
    expect(
      await (service as any).shouldSkipBouncedUser("x@y.com"),
    ).toBe(false);
  });
});

describe("EmailService.sendTenantInvite (Sprint 2.1)", () => {
  it("sends a Spanish HTML email with the magic link and 7-day TTL hint", async () => {
    const { service, calls } = makeService();
    const sent = await service.sendTenantInvite({
      to: "owner@glamour.com",
      tenantName: "Glamour Studio",
      firstName: "María",
      inviteLink: "https://app.kiraroom.com/accept-invite/abc",
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    expect(sent.success).toBe(true);
    expect(sent.id).toBe("resend-1");
    expect(calls).toHaveLength(1);
    const payload = calls[0];
    expect(payload.from).toContain("hola@kiraroom.com");
    expect(payload.to).toEqual(["owner@glamour.com"]);
    expect(payload.subject).toMatch(/KiraRoom/);
    expect(payload.html).toContain("Glamour Studio");
    expect(payload.html).toContain("https://app.kiraroom.com/accept-invite/abc");
    // A service email: no unsubscribe (audit 7 N4).
    expect(payload.headers?.["List-Unsubscribe"]).toBeUndefined();
    // Plain-text fallback exists.
    expect(payload.text).toContain("Glamour Studio");
    expect(payload.text).toContain("https://app.kiraroom.com/accept-invite/abc");
  });

  it("escapes HTML in the tenant name (anti-XSS)", async () => {
    const { service, calls } = makeService();
    await service.sendTenantInvite({
      to: "x@y.com",
      tenantName: "<script>alert(1)</script>",
      firstName: null,
      inviteLink: "https://app.kiraroom.com/accept-invite/abc",
      expiresAt: new Date(),
    });
    expect(calls[0].html).not.toContain("<script>alert(1)</script>");
    expect(calls[0].html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("skips the send when the recipient has bounced", async () => {
    const m = makePrismaMock();
    m.users.set("bounced@example.com", {
      email: "bounced@example.com",
      emailBouncedAt: new Date(),
    });
    const { service, calls } = makeService();
    (service as any).prisma = m.prisma;
    const sent = await service.sendTenantInvite({
      to: "bounced@example.com",
      tenantName: "Studio",
      firstName: null,
      inviteLink: "https://app.kiraroom.com/accept-invite/x",
      expiresAt: new Date(),
    });
    expect(sent.success).toBe(false);
    expect(sent.skipped).toBe(true);
    expect(sent.error).toBe("email_bounced");
    expect(calls).toHaveLength(0);
  });
});

describe("EmailService.sendTrialExpiry (Sprint 2.3 — T-3 / T-1)", () => {
  it("renders T-3 copy when daysLeft is 3", async () => {
    const { service, calls } = makeService();
    await service.sendTrialExpiry({
      to: "owner@salon.com",
      tenantName: "Salón Demo",
      daysLeft: 3,
      trialEnd: new Date("2026-08-01T12:00:00Z"),
      upgradeUrl: "https://app.kiraroom.com/dashboard/billing",
    });
    expect(calls[0].subject).toMatch(/3 días/);
    expect(calls[0].html).toMatch(/3 días/);
    expect(calls[0].html).not.toMatch(/Mañana/);
    expect(calls[0].text).toMatch(/en 3 días/);
  });

  it("renders T-1 copy when daysLeft is 1", async () => {
    const { service, calls } = makeService();
    await service.sendTrialExpiry({
      to: "owner@salon.com",
      tenantName: "Salón Demo",
      daysLeft: 1,
      trialEnd: new Date("2026-07-19T12:00:00Z"),
      upgradeUrl: "https://app.kiraroom.com/dashboard/billing",
    });
    expect(calls[0].subject).toMatch(/Mañana/);
    // The trial ends tomorrow; read-only comes after the 3 days of margin.
    expect(calls[0].html).toMatch(/3 días de margen/);
    expect(calls[0].html).toMatch(/modo lectura/);
    expect(calls[0].html).not.toMatch(/Mañana tu cuenta pasará a modo lectura/);
    expect(calls[0].text).toMatch(/3 días de margen/);
  });

  it("offers no unsubscribe: it is a service email (audit 7 N4)", async () => {
    const { service, calls } = makeService();
    await service.sendTrialExpiry({
      to: "owner@salon.com",
      tenantName: "Salón",
      daysLeft: 3,
      trialEnd: new Date(),
      upgradeUrl: "https://app.kiraroom.com/dashboard/billing",
    });
    expect(calls[0].headers?.["List-Unsubscribe"]).toBeUndefined();
  });

  it("skips when the recipient has bounced", async () => {
    const m = makePrismaMock();
    m.users.set("b@x.com", { email: "b@x.com", emailBouncedAt: new Date() });
    const { service, calls } = makeService();
    (service as any).prisma = m.prisma;
    const sent = await service.sendTrialExpiry({
      to: "b@x.com",
      tenantName: "X",
      daysLeft: 3,
      trialEnd: new Date(),
      upgradeUrl: "https://app.kiraroom.com/dashboard/billing",
    });
    expect(sent.skipped).toBe(true);
    expect(calls).toHaveLength(0);
  });
});

describe("EmailService.sendPaymentFailed (Sprint 2.3)", () => {
  it("formats the amount in the tenant's currency (EUR)", async () => {
    const { service, calls } = makeService();
    await service.sendPaymentFailed({
      to: "owner@salon.com",
      tenantName: "Salón",
      amount: 29,
      currency: "EUR",
      retryDate: new Date("2026-07-20T00:00:00Z"),
      updatePaymentUrl: "https://app.kiraroom.com/dashboard/billing",
    });
    expect(calls[0].html).toMatch(/29,00\s*€|29,00 €/);
    expect(calls[0].text).toMatch(/29,00\s*€|29,00 €/);
  });

  it("renders the Stripe retry date when provided", async () => {
    const { service, calls } = makeService();
    await service.sendPaymentFailed({
      to: "owner@salon.com",
      tenantName: "Salón",
      amount: 59,
      currency: "EUR",
      retryDate: new Date("2026-07-22T00:00:00Z"),
      updatePaymentUrl: "https://app.kiraroom.com/dashboard/billing",
    });
    expect(calls[0].html).toMatch(/22 de julio/);
  });

  it("omits retry copy when retryDate is undefined", async () => {
    const { service, calls } = makeService();
    await service.sendPaymentFailed({
      to: "owner@salon.com",
      tenantName: "Salón",
      amount: 29,
      currency: "EUR",
      updatePaymentUrl: "https://app.kiraroom.com/dashboard/billing",
    });
    expect(calls[0].html).not.toMatch(/volverá a intentarlo automáticamente/);
  });

  it("skips when the recipient has bounced", async () => {
    const m = makePrismaMock();
    m.users.set("b@x.com", { email: "b@x.com", emailBouncedAt: new Date() });
    const { service, calls } = makeService();
    (service as any).prisma = m.prisma;
    const sent = await service.sendPaymentFailed({
      to: "b@x.com",
      tenantName: "X",
      amount: 29,
      currency: "EUR",
      updatePaymentUrl: "https://app.kiraroom.com/dashboard/billing",
    });
    expect(sent.skipped).toBe(true);
    expect(calls).toHaveLength(0);
  });
});

describe("EmailService.sendAccountSuspended (Sprint 2.2)", () => {
  it("renders the grace-period date in the body and subject", async () => {
    const { service, calls } = makeService();
    await service.sendAccountSuspended({
      to: "owner@salon.com",
      tenantName: "Salón",
      gracePeriodEndsAt: new Date("2026-07-17T00:00:00Z"),
      readOnlyUntil: new Date("2026-08-16T00:00:00Z"),
      updatePaymentUrl: "https://app.kiraroom.com/dashboard/billing",
    });
    expect(calls[0].subject).toMatch(/suspendido/);
    expect(calls[0].html).toMatch(/17 de julio/);
    expect(calls[0].html).toMatch(/modo lectura/);
  });

  it("says the same period as the terms: export until the end of read-only, anonymised 30 days after (audit 7 D7)", async () => {
    const { service, calls } = makeService();
    await service.sendAccountSuspended({
      to: "owner@salon.com",
      tenantName: "Salón",
      gracePeriodEndsAt: new Date("2026-07-17T00:00:00Z"),
      readOnlyUntil: new Date("2026-08-16T00:00:00Z"),
      updatePaymentUrl: "https://app.kiraroom.com/dashboard/billing",
    });
    for (const body of [calls[0].html, calls[0].text]) {
      expect(body).toMatch(/Puedes exportar tus datos hasta el 16 de agosto de 2026; después se anonimizan, el 15 de septiembre de 2026/);
      expect(body).not.toMatch(/se conservan hasta/);
    }
  });

  it("offers no unsubscribe: it is a service email (audit 7 N4)", async () => {
    const { service, calls } = makeService();
    await service.sendAccountSuspended({
      to: "owner@salon.com",
      tenantName: "Salón",
      gracePeriodEndsAt: new Date(),
      readOnlyUntil: new Date(),
      updatePaymentUrl: "https://app.kiraroom.com/dashboard/billing",
    });
    expect(calls[0].headers?.["List-Unsubscribe"]).toBeUndefined();
  });

  it("skips when the recipient has bounced", async () => {
    const m = makePrismaMock();
    m.users.set("b@x.com", { email: "b@x.com", emailBouncedAt: new Date() });
    const { service, calls } = makeService();
    (service as any).prisma = m.prisma;
    const sent = await service.sendAccountSuspended({
      to: "b@x.com",
      tenantName: "X",
      gracePeriodEndsAt: new Date(),
      readOnlyUntil: new Date(),
      updatePaymentUrl: "https://app.kiraroom.com/dashboard/billing",
    });
    expect(sent.skipped).toBe(true);
    expect(calls).toHaveLength(0);
  });
});

describe("EmailService.sendAccountReadOnly", () => {
  const base = {
    to: "owner@salon.com",
    tenantName: "Salón <Lucía>",
    // 23:30 UTC on the 21st is already the 22nd in Madrid.
    readOnlyUntil: new Date("2026-11-21T23:30:00Z"),
    billingUrl: "https://app.kiraroom.com/dashboard/billing",
  };

  it("trial ended: says it is read-only, what still works, until when, and links to Billing", async () => {
    const { service, calls } = makeService();
    await service.sendAccountReadOnly({ ...base, reason: "trial_ended" });
    const { subject, html, text } = calls[0];
    expect(subject).toMatch(/prueba .* ha terminado/);
    expect(subject).toMatch(/modo lectura/);
    for (const body of [html, text]) {
      expect(body).toMatch(/consultar y exportar/);
      expect(body).toMatch(/no acepta reservas/);
      expect(body).toMatch(/Puedes exportar tus datos hasta el 22 de noviembre de 2026; después se anonimizan/);
      expect(body).toMatch(/Elegir un plan/);
      expect(body).toContain(base.billingUrl);
    }
    expect(html).toContain("Salón &lt;Lucía&gt;");
    expect(html).not.toContain("<Lucía>");
  });

  it("cancelled: confirms the cancellation and offers to reactivate", async () => {
    const { service, calls } = makeService();
    await service.sendAccountReadOnly({ ...base, reason: "cancelled" });
    expect(calls[0].subject).toBe("Hemos cancelado tu suscripción de KiraRoom");
    expect(calls[0].text).toMatch(/No se te volverá a cobrar/);
    expect(calls[0].text).toMatch(/Reactivar mi suscripción/);
    expect(calls[0].text).not.toMatch(/prueba/);
  });

  it("skips a bounced recipient", async () => {
    const m = makePrismaMock();
    m.users.set("owner@salon.com", { email: "owner@salon.com", emailBouncedAt: new Date() });
    const { service, calls } = makeService();
    (service as any).prisma = m.prisma;
    const sent = await service.sendAccountReadOnly({ ...base, reason: "cancelled" });
    expect(sent.skipped).toBe(true);
    expect(calls).toHaveLength(0);
  });
});

describe("EmailService.sendBugReportAck (Sprint 2.3)", () => {
  it("renders the 8-char tracking id in both subject and body", async () => {
    const { service, calls } = makeService();
    const reportId = "abc12345-6789-0def-1234-567890abcdef";
    await service.sendBugReportAck({
      to: "user@example.com",
      reportId,
      subject: "Save button does nothing",
    });
    const shortId = reportId.slice(0, 8);
    expect(calls[0].subject).toContain(shortId);
    expect(calls[0].html).toContain(shortId);
    expect(calls[0].text).toContain(shortId);
    expect(calls[0].html).toContain("Save button does nothing");
  });

  it("offers no unsubscribe: it is a service email (audit 7 N4)", async () => {
    const { service, calls } = makeService();
    await service.sendBugReportAck({
      to: "user@example.com",
      reportId: "abc12345-6789",
      subject: "X",
    });
    expect(calls[0].headers?.["List-Unsubscribe"]).toBeUndefined();
  });

  it("skips when the recipient has bounced", async () => {
    const m = makePrismaMock();
    m.users.set("b@x.com", { email: "b@x.com", emailBouncedAt: new Date() });
    const { service, calls } = makeService();
    (service as any).prisma = m.prisma;
    const sent = await service.sendBugReportAck({
      to: "b@x.com",
      reportId: "abc12345",
      subject: "X",
    });
    expect(sent.skipped).toBe(true);
    expect(calls).toHaveLength(0);
  });
});

describe("EmailService headers (service emails have no unsubscribe)", () => {
  it("does not add List-Unsubscribe to a plain send", async () => {
    const { service, calls } = makeService();
    await service.sendEmail({ to: "x@y.com", subject: "X", html: "<p>X</p>" });
    expect(calls[0].headers === undefined || !calls[0].headers["List-Unsubscribe"]).toBe(true);
  });

  it("passes through caller-supplied headers verbatim", async () => {
    const { service, calls } = makeService();
    await service.sendEmail({ to: "x@y.com", subject: "X", html: "<p>X</p>", headers: { "X-Custom": "yes" } });
    expect(calls[0].headers["X-Custom"]).toBe("yes");
    expect(calls[0].headers["List-Unsubscribe"]).toBeUndefined();
  });

  it("the welcome and verification emails offer no unsubscribe link", async () => {
    const { service, calls } = makeService();
    await service.sendWelcome({ to: "o@y.com", tenantName: "S", ownerName: "Ana", dashboardUrl: "https://x" });
    await service.sendEmailVerification({ to: "o@y.com", tenantName: "S", verifyUrl: "https://x", expiresAt: new Date() });
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(c.headers === undefined || !c.headers["List-Unsubscribe"]).toBe(true);
    }
  });
});

describe("EmailService.sendEmail (low-level)", () => {
  it("returns success: false when Resend is not configured", async () => {
    const { service, calls } = makeService({ env: { RESEND_API_KEY: "" } });
    // The constructor will have logged a warn and left resend = null.
    (service as any).resend = null;
    const sent = await service.sendEmail({
      to: "x@y.com",
      subject: "X",
      html: "<p>X</p>",
    });
    expect(sent.success).toBe(false);
    expect(sent.error).toMatch(/not configured/);
    expect(calls).toHaveLength(0);
  });

  it("returns success: false with the Resend error message on provider failure", async () => {
    const { service, calls } = makeService({
      resendError: { message: "rate_limited" },
    });
    const sent = await service.sendEmail({
      to: "x@y.com",
      subject: "X",
      html: "<p>X</p>",
    });
    expect(sent.success).toBe(false);
    expect(sent.error).toBe("rate_limited");
    expect(calls).toHaveLength(1);
  });

  it("normalises the `to` field to an array before calling Resend", async () => {
    const { service, calls } = makeService();
    await service.sendEmail({
      to: "single@example.com",
      subject: "X",
      html: "<p>X</p>",
    });
    expect(calls[0].to).toEqual(["single@example.com"]);
  });

  it("forwards an array `to` unchanged", async () => {
    const { service, calls } = makeService();
    await service.sendEmail({
      to: ["a@example.com", "b@example.com"],
      subject: "X",
      html: "<p>X</p>",
    });
    expect(calls[0].to).toEqual(["a@example.com", "b@example.com"]);
  });

  it("never sends to a placeholder address", async () => {
    const { service, calls } = makeService();
    const sent = await service.sendEmail({
      to: "wizard-1730000000000@placeholder.local",
      subject: "X",
      html: "<p>X</p>",
    });
    expect(sent.success).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("drops placeholder addresses from a list and sends to the rest", async () => {
    const { service, calls } = makeService();
    await service.sendEmail({
      to: ["a@example.com", "[anonymized]+abcd1234@deleted.local"],
      subject: "X",
      html: "<p>X</p>",
    });
    expect(calls[0].to).toEqual(["a@example.com"]);
  });

  it("sends under a display name in front of the platform's address, cleaned of quotes and line breaks", async () => {
    const { service, calls } = makeService();
    await service.sendEmail({ to: "a@example.com", subject: "X", html: "<p>X</p>", fromName: 'Salón "Lucía"\r\nBcc: otra@example.test' });
    expect(calls[0].from).toBe('"Salón Lucía Bcc: otra@example.test" <hola@kiraroom.com>');
    await service.sendEmail({ to: "a@example.com", subject: "X", html: "<p>X</p>" });
    expect(calls[1].from).toBe("KiraRoom <hola@kiraroom.com>");
  });

  it("passes tags to Resend, and sends none when there are none", async () => {
    const { service, calls } = makeService();
    await service.sendEmail({ to: "a@example.com", subject: "X", html: "<p>X</p>", tags: [{ name: "tenant_id", value: "t1" }] });
    await service.sendEmail({ to: "a@example.com", subject: "X", html: "<p>X</p>" });
    expect(calls[0].tags).toEqual([{ name: "tenant_id", value: "t1" }]);
    expect(calls[1]).not.toHaveProperty("tags");
  });

  it("says whether a failed send is worth retrying", async () => {
    const limited = makeService({ resendError: { message: "Too many requests", statusCode: 429, name: "rate_limit_exceeded" } as any });
    expect(await limited.service.sendEmail({ to: "a@example.com", subject: "X", html: "<p>X</p>" })).toMatchObject({
      success: false,
      statusCode: 429,
      retryable: true,
    });
    const refused = makeService({ resendError: { message: "Invalid to field", statusCode: 422, name: "validation_error" } as any });
    expect(await refused.service.sendEmail({ to: "a@example.com", subject: "X", html: "<p>X</p>" })).toMatchObject({
      success: false,
      statusCode: 422,
      retryable: false,
    });
    expect(isRetryableSendError({ statusCode: 503 })).toBe(true);
    expect(isRetryableSendError({ statusCode: null })).toBe(true);
    expect(isRetryableSendError({ statusCode: 409, name: "concurrent_idempotent_requests" })).toBe(true);
    expect(isRetryableSendError({ statusCode: 409, name: "invalid_idempotent_request" })).toBe(false);
    expect(isRetryableSendError({ statusCode: 403 })).toBe(false);
  });

  it("passes the idempotency key to Resend", async () => {
    const { service, resend } = makeService();
    const send = jest.spyOn(resend.emails, "send");
    await service.sendEmail({ to: "a@example.com", subject: "X", html: "<p>X</p>", idempotencyKey: "reminder-1" });
    expect(send).toHaveBeenCalledWith(expect.anything(), { idempotencyKey: "reminder-1" });
  });

  it(`gives up on a provider that does not answer within ${EMAIL_SEND_TIMEOUT_MS / 1000} s`, async () => {
    jest.useFakeTimers();
    try {
      const { service, resend } = makeService();
      resend.emails.send = () => new Promise(() => undefined) as any; // hangs
      const pending = service.sendEmail({ to: "a@example.com", subject: "X", html: "<p>X</p>" });
      await jest.advanceTimersByTimeAsync(EMAIL_SEND_TIMEOUT_MS);
      const sent = await pending;
      expect(sent.success).toBe(false);
      expect(sent.error).toMatch(/did not answer/);
      expect(sent.retryable).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe("isPlaceholderEmail", () => {
  it("knows KiraRoom's stand-in addresses and reserved domains", () => {
    expect(isPlaceholderEmail("wizard-1@placeholder.local")).toBe(true);
    expect(isPlaceholderEmail(placeholderEmail("wizard-2"))).toBe(true);
    expect(isPlaceholderEmail("[anonymized]+abcd1234@deleted.local")).toBe(true);
    expect(isPlaceholderEmail("x@foo.invalid")).toBe(true);
    expect(isPlaceholderEmail(" Ana@Mail.LOCAL ")).toBe(true);
    expect(isPlaceholderEmail("ana@gmail.com")).toBe(false);
    expect(isPlaceholderEmail("ana@local-salon.es")).toBe(false);
    expect(isPlaceholderEmail(null)).toBe(false);
    expect(realEmail(null)).toBeNull();
    expect(realEmail("wizard-1@placeholder.local")).toBeNull();
    expect(realEmail(" ana@gmail.com ")).toBe("ana@gmail.com");
  });
});

describe("EmailService.escapeHtml (anti-XSS)", () => {
  // Cover the edge cases that aren't exercised by the templates.
  it("escapes ampersands, angle brackets, and quotes", () => {
    const svc = new EmailService(
      makeConfigMock({}),
      makeTranslationsMock(),
      makePrismaMock().prisma,
    );
    const escaped = (svc as any).escapeHtml(
      `<a href="x">'y' & "z"</a>`,
    );
    expect(escaped).toBe("&lt;a href=&quot;x&quot;&gt;&#39;y&#39; &amp; &quot;z&quot;&lt;/a&gt;");
  });

  it("returns plain text unchanged", () => {
    const svc = new EmailService(
      makeConfigMock({}),
      makeTranslationsMock(),
      makePrismaMock().prisma,
    );
    const escaped = (svc as any).escapeHtml("hello world");
    expect(escaped).toBe("hello world");
  });
});
describe("EmailService with the platform console's settings", () => {
  it("uses the key and sender set in the console, and a new key at once", async () => {
    // Built at runtime: fictitious values that only look like Resend keys.
    const [key1, key2, serverKey] = ["consoleKey0001", "consoleKey0002", "serverKey0001"].map((k) => ["re", k].join("_"));
    let settings = { apiKey: key1, from: "KiraRoom <notificaciones@kiraroom.com>", webhookSecret: null };
    const platformEmail = { current: () => settings };
    const service = new EmailService(
      makeConfigMock({ RESEND_API_KEY: serverKey, EMAIL_FROM: "noreply@kiraroom.com" }),
      makeTranslationsMock(),
      makePrismaMock().prisma,
      platformEmail as any,
    );
    expect(service.isConfigured()).toBe(true);
    expect(service.isTrackingConfigured()).toBe(false);

    const first = (service as any).client();
    expect((service as any).resendKey).toBe(key1);
    expect((service as any).fromAddress()).toBe("KiraRoom <notificaciones@kiraroom.com>");
    expect((service as any).client()).toBe(first);

    settings = { ...settings, apiKey: key2 };
    expect((service as any).client()).not.toBe(first);
    expect((service as any).resendKey).toBe(key2);

    settings = { ...settings, apiKey: null as any };
    expect(service.isConfigured()).toBe(false);
    expect((service as any).client()).toBeNull();
  });
});

describe("EmailService.sendReviewRequest: the points line", () => {
  const base = {
    to: "clienta@example.com",
    clientName: "Lucía",
    serviceName: "Corte",
    salonName: "Salón Luna",
    reviewUrl: "https://app.example.test/public/r/tok",
    optOutUrl: "https://app.example.test/public/r/tok?baja=1",
  };

  it("adds her balance and the expiry rule when given", async () => {
    const { service, calls } = makeService();
    await service.sendReviewRequest({
      ...base,
      loyalty: { balance: 1240, expiryRule: "Tus puntos caducan si pasan 12 meses sin visitas" },
    });
    expect(calls[0].text).toContain("Tienes 1240 puntos en Salón Luna.");
    expect(calls[0].text).toContain("Tus puntos caducan si pasan 12 meses sin visitas.");
    expect(calls[0].html).toContain("Tus puntos caducan si pasan 12 meses sin visitas.");
  });

  it("has no points line without them", async () => {
    const { service, calls } = makeService();
    await service.sendReviewRequest(base);
    expect(calls[0].text).not.toMatch(/puntos/);
    expect(calls[0].html).not.toMatch(/puntos/);
  });
});

describe("Appointment emails go out in the salon's name (audit 7 N5, N15)", () => {
  const data = {
    clientName: "Lucía Pérez",
    clientEmail: "lucia@mail.test",
    serviceName: "Corte",
    professionalName: "Ana",
    date: "2026-11-09",
    time: "10:00",
    salonName: "Peluquería Lucía",
  };

  it("every appointment email carries the salon's name, and its email as Reply-To", async () => {
    const { service, calls } = makeService();
    const d = { ...data, salonEmail: "hola@peluquerialucia.test" };
    await service.sendAppointmentConfirmation(d);
    await service.sendBookingNotConfirmed(d);
    await service.sendAppointmentReminder(d, 24);
    await service.sendAppointmentCancellation(d);
    await service.sendAppointmentRescheduled(d, "2026-11-08", "09:00");
    expect(calls).toHaveLength(5);
    for (const c of calls) {
      expect(c.from).toMatch(/^"?Peluquería Lucía"? <hola@kiraroom\.com>$/);
      expect(c.replyTo).toBe("hola@peluquerialucia.test");
    }
  });

  it("without a salon email there is no Reply-To", async () => {
    const { service, calls } = makeService();
    await service.sendAppointmentConfirmation({ ...data, salonEmail: null });
    expect(calls[0].replyTo).toBeUndefined();
    expect(calls[0].from).toContain("Peluquería Lucía");
  });

  it("the confirmation with a cancel link says until when, if the salon passed its deadline", async () => {
    const { service, calls } = makeService();
    await service.sendAppointmentConfirmation({ ...data, cancelUrl: "https://x.test/c/1", minCancelHours: 24 });
    expect(calls[0].html).toContain("Puedes cancelar online hasta 24 h antes.");
    expect(calls[0].text).toContain("Puedes cancelar online hasta 24 h antes.");
    await service.sendAppointmentConfirmation({ ...data, minCancelHours: 24 });
    expect(calls[1].html).not.toContain("Puedes cancelar online");
  });
});

describe("EmailService.sendSalonBookingAlert (audit 7 D12)", () => {
  const base = {
    to: "duena@salon.test",
    tenantName: "Salón <Luna>",
    clientName: "Lucía García",
    serviceName: "Corte",
    professionalName: "Marta",
    date: "2026-11-20",
    time: "10:30",
    appointmentUrl: "https://app.kiraroom.com/dashboard/appointments/apt-1",
    settingsUrl: "https://app.kiraroom.com/dashboard/settings/seguridad",
  };

  it("an online booking: who, what, when and a link to the appointment, in Spanish", async () => {
    const { service, calls } = makeService();
    await service.sendSalonBookingAlert({ ...base, kind: "booked" });
    const sent = calls[0];
    expect(sent.subject).toBe("Nueva reserva online: Lucía García, viernes, 20 de noviembre de 2026 a las 10:30");
    expect(sent.html).toContain("ha reservado online");
    expect(sent.html).toContain("Salón &lt;Luna&gt;");
    expect(sent.html).toContain(base.appointmentUrl);
    expect(sent.html).toContain("Ajustes &gt; Seguridad");
    expect(sent.text).toContain(`Ver la cita: ${base.appointmentUrl}`);
  });

  it("a cancellation by the client herself", async () => {
    const { service, calls } = makeService();
    await service.sendSalonBookingAlert({ ...base, kind: "cancelled", time: null });
    expect(calls[0].subject).toBe("Lucía García ha anulado su cita del viernes, 20 de noviembre de 2026");
    expect(calls[0].text).toContain("desde el enlace del email");
  });
});

describe("EmailService.sendOnboardingReminder (audit 7 D17)", () => {
  it("lists what is missing, one button to the panel, and carries the unsubscribe link and headers", async () => {
    const { service, calls } = makeService();
    await service.sendOnboardingReminder({
      to: "duena@salon.test",
      firstName: "Ana",
      tenantName: "Salón Luna",
      missing: [{ label: "Tu primer servicio" }, { label: "El horario de tu equipo" }],
      continueUrl: "https://app.kiraroom.com/dashboard",
      unsubscribeUrl: "https://app.kiraroom.com/public/baja-consejos/tok",
      headers: { "List-Unsubscribe": "<https://api.kiraroom.com/x>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    });
    const sent = calls[0];
    expect(sent.subject).toBe("Te faltan 2 pasos para recibir reservas en Salón Luna");
    // The setup screen covers the settings pages: the link is the panel, where it opens at the step.
    expect(sent.html).toContain('href="https://app.kiraroom.com/dashboard"');
    expect(sent.html).not.toContain("/dashboard/services/new");
    expect(sent.html).not.toContain("/dashboard/professionals");
    expect(sent.html).toContain("Terminar la configuración");
    expect(sent.html).toContain("No quiero recibir consejos de KiraRoom");
    expect(sent.text).toContain("- El horario de tu equipo");
    expect(sent.text).toContain("Terminar la configuración: https://app.kiraroom.com/dashboard");
    expect(sent.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  it("no longer says it is the only reminder: there are a few tips during the trial", async () => {
    const { service, calls } = makeService();
    await service.sendOnboardingReminder({
      to: "duena@salon.test",
      firstName: null,
      tenantName: "Salón Luna",
      missing: [{ label: "Tu primer servicio" }],
      continueUrl: "https://app.kiraroom.com/dashboard",
      unsubscribeUrl: "https://app.kiraroom.com/public/baja-consejos/tok",
      headers: {},
    });
    expect(calls[0].html).not.toContain("único recordatorio");
    expect(calls[0].html).toContain(TRIAL_TIPS_FOOTER);
    expect(calls[0].text).toContain(TRIAL_TIPS_FOOTER);
  });
});

describe("EmailService trial emails: day 1, 4 and 7", () => {
  const tips = {
    to: "duena@salon.test",
    firstName: "Ana",
    tenantName: "Salón <Luna>",
    unsubscribeUrl: "https://app.kiraroom.com/public/baja-consejos/tok",
    headers: { "List-Unsubscribe": "<https://api.kiraroom.com/x>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };

  it("day 1: confirm your email, with the fresh link and what it turns on, no unsubscribe", async () => {
    const { service, calls } = makeService();
    await service.sendVerifyEmailReminder({
      to: "duena@salon.test",
      firstName: "Ana",
      tenantName: "Salón <Luna>",
      verifyUrl: "https://app.kiraroom.com/verify-email?token=abc",
    });
    const sent = calls[0];
    // No text the person signing up typed in the subject (S7).
    expect(sent.subject).toBe("Confirma tu correo para activarlo todo en KiraRoom");
    expect(sent.html).toContain('href="https://app.kiraroom.com/verify-email?token=abc"');
    expect(sent.html).toContain("Confirmar mi correo");
    expect(sent.html).toContain(VERIFY_UNLOCKS);
    expect(sent.html).toContain("Salón &lt;Luna&gt;");
    expect(sent.text).toContain("Confirmar mi correo: https://app.kiraroom.com/verify-email?token=abc");
    expect(sent.html).not.toContain("No quiero recibir consejos");
    expect(sent.headers).toBeUndefined();
  });

  it("day 4: the link, three places to share it, a button to Compartir and the unsubscribe", async () => {
    const { service, calls } = makeService();
    await service.sendShareLinkTip({
      ...tips,
      bookingUrl: "https://app.kiraroom.com/sites/luna",
      shareUrl: "https://app.kiraroom.com/dashboard/compartir",
    });
    const sent = calls[0];
    expect(sent.subject).toBe("Comparte tu enlace y recibe tu primera reserva");
    expect(sent.html).toContain('href="https://app.kiraroom.com/sites/luna"');
    expect(sent.html).toContain('href="https://app.kiraroom.com/dashboard/compartir"');
    for (const place of SHARE_PLACES) {
      expect(sent.html).toContain(place);
      expect(sent.text).toContain(place);
    }
    expect(sent.html).toMatch(/Instagram/);
    expect(sent.html).toMatch(/WhatsApp/);
    expect(sent.html).toMatch(/Google/);
    expect(sent.html).toContain("No quiero recibir consejos de KiraRoom");
    expect(sent.html).toContain("Salón &lt;Luna&gt;");
    expect(sent.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  it("day 7: three tips, the test booking and a button to Compartir, with the unsubscribe", async () => {
    const { service, calls } = makeService();
    await service.sendFirstBookingTips({
      ...tips,
      shareUrl: "https://app.kiraroom.com/dashboard/compartir",
      testBookingUrl: "https://app.kiraroom.com/dashboard/onboarding",
    });
    const sent = calls[0];
    expect(sent.subject).toBe("¿Aún sin reservas? Así llega la primera");
    expect(FIRST_BOOKING_TIPS).toHaveLength(3);
    for (const tip of FIRST_BOOKING_TIPS) expect(sent.html).toContain(tip);
    expect(sent.html).toContain('href="https://app.kiraroom.com/dashboard/onboarding"');
    expect(sent.html).toContain("reserva de prueba");
    expect(sent.html).toContain('href="https://app.kiraroom.com/dashboard/compartir"');
    expect(sent.text).toContain("Compartir mi enlace: https://app.kiraroom.com/dashboard/compartir");
    expect(sent.html).toContain("No quiero recibir consejos de KiraRoom");
    expect(sent.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });
});

describe("EmailService.sendBugReportAck excerpt (audit 8 D2)", () => {
  it("keeps the reporter's text out of the subject and cuts it short in the body", async () => {
    const { service, calls } = makeService();
    const long = "Agenda ".repeat(40);
    await service.sendBugReportAck({ to: "user@example.com", reportId: "abc12345-6789", subject: long });
    expect(calls[0].subject).toBe("Hemos recibido tu reporte (abc12345)");
    expect(calls[0].text).not.toContain(long.trim());
    expect(bugReportExcerpt(long).length).toBeLessThanOrEqual(BUG_REPORT_ACK_EXCERPT_CHARS);
    expect(bugReportExcerpt("a\r\nb\tc")).toBe("a b c");
  });
});

describe("EmailService.sendBugReportAck response time (audit 8 D13)", () => {
  it("promises 2-3 working days, not 24 hours", async () => {
    const { service, calls } = makeService();
    await service.sendBugReportAck({ to: "user@example.com", reportId: "abc12345-6789", subject: "X" });
    expect(calls[0].html).toContain("2-3 días laborables");
    expect(calls[0].text).toContain("2-3 días laborables");
    expect(calls[0].html).not.toContain("24h");
  });
});
