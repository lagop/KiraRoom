/**
 * What KiraRoom writes to a salon's owner (and to anyone resetting a
 * password), word by word.
 *
 * These emails had their sentences typed into email.service.ts; they are now
 * read from the catalogue (translations/locales). This file was written
 * BEFORE that move and its snapshot was taken from the old code.
 *
 * The subject and the plain-text part are compared as they are. The HTML is
 * compared with every run of whitespace turned into one space: several
 * sentences were broken over two or three source lines, with the code's own
 * indentation in the middle, and a catalogue holds a sentence in one piece. A
 * browser shows both the same; nothing else is allowed to differ.
 *
 * A change to the snapshot is a change to what owners read. Make it on
 * purpose (`jest -u`) and read the diff.
 */

import { EmailService } from "./email.service";

const NOW = new Date("2026-12-12T10:00:00.000Z");

function emailService() {
  const values: Record<string, string | undefined> = {
    RESEND_API_KEY: "re_test_key",
    EMAIL_FROM: "KiraRoom <hola@example.test>",
  };
  const config = { get: (key: string) => values[key] } as any;
  const service = new EmailService(config, { translate: () => "translated" } as any, {} as any);
  const calls: any[] = [];
  (service as any).resend = {
    emails: {
      send: async (payload: any) => {
        calls.push(payload);
        return { data: { id: `resend-${calls.length}` }, error: null };
      },
    },
  };
  (service as any).resendKey = values.RESEND_API_KEY;
  (service as any).shouldSkipBouncedUser = async () => false;
  return { service, calls };
}

function sent(calls: any[]) {
  expect(calls).toHaveLength(1);
  const { subject, html, text } = calls[0];
  return { subject, html: String(html).replace(/\s+/g, " ").trim(), text };
}

const TO = "duena@example.test";
const SALON = "Salón Lucía & Co";
const HEADERS = { "List-Unsubscribe": "<https://app.example/baja/abc>" };
const UNSUB = "https://app.example/baja/abc";

const EMAILS: Array<[string, (s: EmailService) => Promise<unknown>]> = [
  [
    "invite, with a name",
    (s) =>
      s.sendTenantInvite({
        to: TO,
        firstName: "Lucía",
        tenantName: SALON,
        inviteLink: "https://app.example/accept-invite?token=abc",
        expiresAt: new Date("2026-12-19T10:00:00.000Z"),
      } as any),
  ],
  [
    "invite, without a name",
    (s) =>
      s.sendTenantInvite({
        to: TO,
        tenantName: SALON,
        inviteLink: "https://app.example/accept-invite?token=abc",
        expiresAt: new Date("2026-12-12T20:00:00.000Z"),
      } as any),
  ],
  [
    "booking alert: booked",
    (s) =>
      s.sendSalonBookingAlert({
        to: TO,
        kind: "booked",
        tenantName: SALON,
        clientName: "Ana García",
        serviceName: "Corte & peinado",
        professionalName: "Lucía Pérez",
        date: "2026-12-15",
        time: "10:30",
        appointmentUrl: "https://app.example/dashboard/appointments?id=1",
        settingsUrl: "https://app.example/dashboard/settings/seguridad",
      }),
  ],
  [
    "booking alert: cancelled, with no service, professional or time",
    (s) =>
      s.sendSalonBookingAlert({
        to: TO,
        kind: "cancelled",
        tenantName: SALON,
        clientName: "Ana García",
        serviceName: null,
        professionalName: null,
        date: "2026-12-15",
        time: null,
        appointmentUrl: "https://app.example/dashboard/appointments?id=1",
        settingsUrl: "https://app.example/dashboard/settings/seguridad",
      }),
  ],
  [
    "onboarding reminder: one step missing",
    (s) =>
      s.sendOnboardingReminder({
        to: TO,
        firstName: "Lucía",
        tenantName: SALON,
        missing: [{ label: "Añade tus servicios" }],
        continueUrl: "https://app.example/dashboard",
        unsubscribeUrl: UNSUB,
        headers: HEADERS,
      }),
  ],
  [
    "onboarding reminder: several steps missing, no name",
    (s) =>
      s.sendOnboardingReminder({
        to: TO,
        firstName: null,
        tenantName: SALON,
        missing: [{ label: "Añade tus servicios" }, { label: "Pon tu horario" }, { label: "Añade a tu equipo" }],
        continueUrl: "https://app.example/dashboard",
        unsubscribeUrl: UNSUB,
        headers: HEADERS,
      }),
  ],
  [
    "verify-email reminder",
    (s) => s.sendVerifyEmailReminder({ to: TO, firstName: "Lucía", tenantName: SALON, verifyUrl: "https://app.example/verify-email?token=abc" }),
  ],
  [
    "verify-email reminder, no name",
    (s) => s.sendVerifyEmailReminder({ to: TO, firstName: null, tenantName: SALON, verifyUrl: "https://app.example/verify-email?token=abc" }),
  ],
  [
    "share-link tip",
    (s) =>
      s.sendShareLinkTip({
        to: TO,
        firstName: "Lucía",
        tenantName: SALON,
        bookingUrl: "https://salon-lucia.example",
        shareUrl: "https://app.example/dashboard/compartir",
        unsubscribeUrl: UNSUB,
        headers: HEADERS,
      }),
  ],
  [
    "first-booking tips",
    (s) =>
      s.sendFirstBookingTips({
        to: TO,
        firstName: null,
        tenantName: SALON,
        shareUrl: "https://app.example/dashboard/compartir",
        testBookingUrl: "https://salon-lucia.example/?prueba=1",
        unsubscribeUrl: UNSUB,
        headers: HEADERS,
      }),
  ],
  [
    "trial ends in 3 days",
    (s) =>
      s.sendTrialExpiry({
        to: TO,
        tenantName: SALON,
        daysLeft: 3,
        trialEnd: new Date("2026-12-15T09:00:00.000Z"),
        upgradeUrl: "https://app.example/dashboard/billing",
        trialDays: 14,
        timeZone: "Atlantic/Canary",
      }),
  ],
  [
    "trial ends tomorrow, a one-day trial",
    (s) =>
      s.sendTrialExpiry({
        to: TO,
        tenantName: SALON,
        daysLeft: 1,
        trialEnd: new Date("2026-12-13T09:00:00.000Z"),
        upgradeUrl: "https://app.example/dashboard/billing",
        trialDays: 1,
      }),
  ],
  [
    "trial ends tomorrow, length unknown, an invalid zone",
    (s) =>
      s.sendTrialExpiry({
        to: TO,
        tenantName: SALON,
        daysLeft: 1,
        trialEnd: new Date("2026-12-13T09:00:00.000Z"),
        upgradeUrl: "https://app.example/dashboard/billing",
        timeZone: "Nowhere/Nothing",
      }),
  ],
  [
    "trial margin started",
    (s) =>
      s.sendTrialGraceStarted({
        to: TO,
        firstName: "Lucía",
        tenantName: SALON,
        trialEnd: new Date("2026-12-12T08:00:00.000Z"),
        accessUntil: new Date("2026-12-15T08:00:00.000Z"),
        billingUrl: "https://app.example/dashboard/billing",
        timeZone: "Europe/Madrid",
      }),
  ],
  [
    "trial margin: last day, ends tomorrow",
    (s) =>
      s.sendTrialGraceLastDay({
        to: TO,
        firstName: null,
        tenantName: SALON,
        accessUntil: new Date("2026-12-13T08:00:00.000Z"),
        billingUrl: "https://app.example/dashboard/billing",
        now: NOW,
      }),
  ],
  [
    "trial margin: last day, ends today",
    (s) =>
      s.sendTrialGraceLastDay({
        to: TO,
        firstName: "Lucía",
        tenantName: SALON,
        accessUntil: new Date("2026-12-12T21:30:00.000Z"),
        billingUrl: "https://app.example/dashboard/billing",
        timeZone: "Europe/Madrid",
        now: NOW,
      }),
  ],
  [
    "payment failed, with a retry date",
    (s) =>
      s.sendPaymentFailed({
        to: TO,
        tenantName: SALON,
        amount: 49,
        currency: "EUR",
        retryDate: new Date("2026-12-16T10:00:00.000Z"),
        updatePaymentUrl: "https://app.example/dashboard/billing",
      }),
  ],
  [
    "payment failed, no retry",
    (s) => s.sendPaymentFailed({ to: TO, tenantName: SALON, amount: 98.5, currency: "EUR", updatePaymentUrl: "https://app.example/dashboard/billing" }),
  ],
  ["bug report received", (s) => s.sendBugReportAck({ to: TO, reportId: "0f8fad5b-d9cb-469f-a165-70867728950e", subject: 'La agenda "no carga" <hoy>' })],
  [
    "account suspended",
    (s) =>
      s.sendAccountSuspended({
        to: TO,
        tenantName: SALON,
        gracePeriodEndsAt: new Date("2026-12-10T10:00:00.000Z"),
        readOnlyUntil: new Date("2027-01-09T10:00:00.000Z"),
        updatePaymentUrl: "https://app.example/dashboard/billing",
      }),
  ],
  ...(["trial_ended", "cancelled", "deletion_requested", "platform_cancelled", "courtesy_ended"] as const).map(
    (reason): [string, (s: EmailService) => Promise<unknown>] => [
      `account read-only: ${reason}`,
      (s) =>
        s.sendAccountReadOnly({
          to: TO,
          tenantName: SALON,
          reason,
          readOnlyUntil: new Date("2027-01-11T10:00:00.000Z"),
          billingUrl: "https://app.example/dashboard/billing",
        }),
    ],
  ),
  ...(["contracted", "changed", "cancel_scheduled", "cancel_undone"] as const).map(
    (kind): [string, (s: EmailService) => Promise<unknown>] => [
      `plan: ${kind}`,
      (s) =>
        s.sendPlanNotice({
          to: TO,
          tenantName: SALON,
          kind,
          planName: "Pro",
          monthlyCents: 4900,
          date: new Date("2027-01-11T10:00:00.000Z"),
          billingUrl: "https://app.example/dashboard/billing",
        }),
    ],
  ),
  [
    "anonymisation warning",
    (s) =>
      s.sendAnonymizationWarning({
        to: TO,
        tenantName: SALON,
        anonymizeOn: new Date("2027-01-18T10:00:00.000Z"),
        exportUrl: "https://app.example/dashboard/settings/seguridad",
        billingUrl: "https://app.example/dashboard/billing",
      }),
  ],
  [
    "anonymisation warning, salon deleted from the console",
    (s) =>
      s.sendAnonymizationWarning({
        to: TO,
        tenantName: SALON,
        anonymizeOn: new Date("2027-01-18T10:00:00.000Z"),
        exportUrl: "https://app.example/dashboard/settings/seguridad",
        billingUrl: "https://app.example/dashboard/billing",
        deleted: true,
      }),
  ],
  [
    "courtesy period ending",
    (s) => s.sendCourtesyEnding({ to: TO, tenantName: SALON, endsOn: new Date("2026-12-15T10:00:00.000Z"), billingUrl: "https://app.example/dashboard/billing" }),
  ],
  [
    "console: longer trial and another plan",
    (s) => s.sendConsoleChange({ to: TO, tenantName: SALON, billingUrl: "https://app.example/dashboard/billing", changes: [{ kind: "trial", date: new Date("2026-12-15T10:00:00.000Z") }, { kind: "plan", plan: "empresa" }] }),
  ],
  [
    "console: courtesy given",
    (s) => s.sendConsoleChange({ to: TO, tenantName: SALON, billingUrl: "https://app.example/dashboard/billing", changes: [{ kind: "courtesy", plan: "pro", date: new Date("2026-12-15T10:00:00.000Z") }] }),
  ],
  [
    "console: reactivated on trial",
    (s) => s.sendConsoleChange({ to: TO, tenantName: SALON, billingUrl: "https://app.example/dashboard/billing", changes: [{ kind: "reactivated_trial", plan: "pro", date: new Date("2026-12-15T10:00:00.000Z") }] }),
  ],
  [
    "console: reactivated on trial, with a plan already contracted",
    (s) => s.sendConsoleChange({ to: TO, tenantName: SALON, billingUrl: "https://app.example/dashboard/billing", changes: [{ kind: "reactivated_trial", plan: "pro", date: new Date("2026-12-15T10:00:00.000Z"), contractAgain: true }] }),
  ],
  [
    "console: reactivated on courtesy",
    (s) => s.sendConsoleChange({ to: TO, tenantName: SALON, billingUrl: "https://app.example/dashboard/billing", changes: [{ kind: "reactivated_courtesy", plan: "pro", date: new Date("2026-12-15T10:00:00.000Z") }] }),
  ],
  [
    "console: reactivated after paying",
    (s) => s.sendConsoleChange({ to: TO, tenantName: SALON, billingUrl: "https://app.example/dashboard/billing", changes: [{ kind: "reactivated_margin", plan: "pro", date: new Date("2026-12-15T10:00:00.000Z") }] }),
  ],
  [
    "support session started",
    (s) =>
      s.sendSupportSessionStarted({
        to: TO,
        tenantName: SALON,
        supportName: "Marta",
        startedAt: new Date("2026-12-12T09:30:00.000Z"),
        endsAt: new Date("2026-12-12T10:30:00.000Z"),
        reason: "Revisar una factura <duplicada>",
        settingsUrl: "https://app.example/dashboard/settings/seguridad",
        timeZone: "Atlantic/Canary",
      }),
  ],
  [
    "multichannel activated",
    (s) =>
      s.sendMultichannelActivated({
        to: TO,
        tenantName: SALON,
        ownerName: "Lucía Pérez",
        channelsWizardUrl: "https://app.example/dashboard/settings/channels",
        metaDocsUrl: "https://docs.example/meta",
        telegramDocsUrl: "https://docs.example/telegram",
      }),
  ],
  [
    "multichannel activated, no name",
    (s) =>
      s.sendMultichannelActivated({
        to: TO,
        tenantName: SALON,
        channelsWizardUrl: "https://app.example/dashboard/settings/channels",
        metaDocsUrl: "https://docs.example/meta",
        telegramDocsUrl: "https://docs.example/telegram",
      }),
  ],
  [
    "welcome, with the verification link",
    (s) =>
      s.sendWelcome({
        to: TO,
        tenantName: SALON,
        ownerName: "Lucía",
        dashboardUrl: "https://app.example/dashboard",
        verifyUrl: "https://app.example/verify-email?token=abc",
      }),
  ],
  ["welcome, no name and no verification link", (s) => s.sendWelcome({ to: TO, tenantName: SALON, dashboardUrl: "https://app.example/dashboard" })],
  [
    "email verification",
    (s) =>
      s.sendEmailVerification({
        to: TO,
        tenantName: SALON,
        ownerName: "Lucía",
        verifyUrl: "https://app.example/verify-email?token=abc",
        expiresAt: new Date("2026-12-14T10:00:00.000Z"),
      }),
  ],
  [
    "email verification, no name",
    (s) =>
      s.sendEmailVerification({
        to: TO,
        tenantName: SALON,
        verifyUrl: "https://app.example/verify-email?token=abc",
        expiresAt: new Date("2026-12-12T10:10:00.000Z"),
      }),
  ],
  ["password reset, salon team", (s) => s.sendPasswordReset({ to: TO, name: "Lucía", resetUrl: "https://app.example/reset?token=abc" })],
  [
    "password reset, a salon's client, no name",
    (s) => s.sendPasswordReset({ to: "ana@example.test", salon: SALON, resetUrl: "https://app.example/reset?token=abc" }),
  ],
  ["two-step verification on", (s) => s.sendTwoFactorChanged({ to: TO, name: "Lucía", change: "on" })],
  ["two-step verification off, no name", (s) => s.sendTwoFactorChanged({ to: TO, change: "off" })],
  ["two-step verification removed by KiraRoom", (s) => s.sendTwoFactorChanged({ to: TO, name: "Lucía", change: "reset" })],
];

describe("KiraRoom's emails to the salon's owner, word by word", () => {
  beforeAll(() => {
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] }).setSystemTime(NOW);
  });
  afterAll(() => {
    jest.useRealTimers();
  });

  it.each(EMAILS)("%s", async (_label, send) => {
    const { service, calls } = emailService();
    await send(service);
    expect(sent(calls)).toMatchSnapshot();
  });
});
