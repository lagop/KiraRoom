import { AppointmentSource } from "@prisma/client";
import {
  CLIENT_BOOKING_SOURCES,
  salonLocalHour,
  TrialLifecycleEmailsService,
  withinSendingHours,
} from "./trial-lifecycle-emails.service";
import { OnboardingNudgeService } from "./onboarding-nudge.service";
import { hashVerificationToken } from "../auth/email-verification-token";

/**
 * The trial's day 1, 4 and 7 emails: who gets each, when (window and the
 * salon's hours), once per salon, and the claim given back on a failure.
 */
const SECRET = ["fake", "jwt", "secret", "for", "tests"].join("-");
// 11:00 in Madrid (CET, UTC+1), 10:00 in the Canaries.
const NOW = new Date("2026-12-09T10:00:00.000Z");
const H = 3_600_000;

type Opts = {
  ageHours?: number;
  status?: string;
  isInternal?: boolean;
  blocked?: boolean;
  deleted?: boolean;
  trialEnd?: Date | null;
  timezone?: string;
  verified?: boolean;
  optedOut?: boolean;
  finished?: boolean;
  shared?: boolean;
  clientBooking?: boolean;
  email?: "ok" | "fail" | "bounced";
};

function harness(opts: Opts = {}) {
  const tenant: any = {
    id: "t1",
    name: "Salón Luna",
    slug: "luna",
    timezone: opts.timezone ?? "Europe/Madrid",
    customDomain: null,
    createdAt: new Date(NOW.getTime() - (opts.ageHours ?? 30) * H),
    subscriptionStatus: opts.status ?? "trialing",
    trialEnd: opts.trialEnd === undefined ? new Date(NOW.getTime() + 7 * 24 * H) : opts.trialEnd,
    isInternal: opts.isInternal ?? false,
    blockedAt: opts.blocked ? new Date() : null,
    deletedAt: opts.deleted ? new Date() : null,
    onboardingState: { finishedAt: opts.finished === false ? null : new Date(NOW.getTime() - 20 * H) },
  };
  const user: any = {
    id: "u1",
    email: "duena@salon.test",
    firstName: "Ana",
    isEmailVerified: opts.verified ?? false,
    productTipsOptOutAt: opts.optedOut ? new Date() : null,
    emailVerificationToken: null,
  };
  const rows: Array<{ id: string; tenantId: string; kind: string; sentAt: Date }> = [];
  let seq = 0;

  const matchesWhere = (where: any) => {
    const c = where.createdAt;
    if (!(tenant.createdAt > c.gt && tenant.createdAt <= c.lte)) return false;
    if (tenant.subscriptionStatus !== where.subscriptionStatus) return false;
    if (where.deletedAt === null && tenant.deletedAt) return false;
    if (where.blockedAt === null && tenant.blockedAt) return false;
    if (where.isInternal === false && tenant.isInternal) return false;
    const trialOk = where.OR.some((o: any) =>
      o.trialEnd === null ? tenant.trialEnd === null : tenant.trialEnd && tenant.trialEnd > o.trialEnd.gt,
    );
    if (!trialOk) return false;
    const kind = where.lifecycleEmails.none.kind;
    return !rows.some((r) => r.tenantId === tenant.id && r.kind === kind);
  };

  const prisma: any = {
    tenant: {
      findMany: jest.fn(async ({ where }: any) =>
        matchesWhere(where)
          ? [
              {
                id: tenant.id,
                name: tenant.name,
                slug: tenant.slug,
                timezone: tenant.timezone,
                customDomain: tenant.customDomain,
                onboardingState: tenant.onboardingState,
              },
            ]
          : [],
      ),
    },
    user: {
      findFirst: jest.fn(async () => ({ ...user })),
      update: jest.fn(async ({ where, data }: any) => {
        if (where.id === user.id) Object.assign(user, data);
        return { ...user };
      }),
    },
    appointment: {
      findFirst: jest.fn(async () => (opts.clientBooking ? { id: "a1" } : null)),
    },
    tenantLifecycleEmail: {
      create: jest.fn(async ({ data }: any) => {
        if (rows.some((r) => r.tenantId === data.tenantId && r.kind === data.kind)) {
          throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
        }
        const row = { id: `r${++seq}`, ...data };
        rows.push(row);
        return { id: row.id };
      }),
      deleteMany: jest.fn(async ({ where }: any) => {
        const i = rows.findIndex((r) => r.id === where.id);
        if (i >= 0) rows.splice(i, 1);
        return { count: i >= 0 ? 1 : 0 };
      }),
    },
  };
  const detector = { hasSharedBookingLink: jest.fn(async () => !!opts.shared) };
  let emailMode = opts.email ?? "ok";
  const answer = async () =>
    emailMode === "fail"
      ? { success: false, error: "down" }
      : emailMode === "bounced"
        ? { success: false, skipped: true, error: "email_bounced" }
        : { success: true };
  const email = {
    sendVerifyEmailReminder: jest.fn(answer),
    sendShareLinkTip: jest.fn(answer),
    sendFirstBookingTips: jest.fn(answer),
  };
  const env: Record<string, string> = {
    JWT_SECRET: SECRET,
    APP_BASE_URL: "https://app.kiraroom.test",
    API_BASE_URL: "https://api.kiraroom.test",
  };
  const config = { get: (k: string) => env[k] };
  const nudges = new OnboardingNudgeService(prisma, {} as any, email as any, config as any);
  const service = new TrialLifecycleEmailsService(prisma, detector as any, nudges, email as any, config as any);
  return {
    service,
    tenant,
    user,
    rows,
    email,
    prisma,
    detector,
    setEmail: (m: "ok" | "fail" | "bounced") => (emailMode = m),
  };
}

const at = (hours: number) => new Date(NOW.getTime() + hours * H);

describe("the salon's clock", () => {
  it("reads the hour in the salon's zone, Madrid when the zone is unknown", () => {
    expect(salonLocalHour(NOW, "Europe/Madrid")).toBe(11);
    expect(salonLocalHour(NOW, "Atlantic/Canary")).toBe(10);
    expect(salonLocalHour(NOW, "Not/AZone")).toBe(11);
    expect(salonLocalHour(NOW, null)).toBe(11);
  });

  it("sends from 09:00 to 19:59 only", () => {
    expect(withinSendingHours(new Date("2026-12-09T08:00:00Z"), "Europe/Madrid")).toBe(true); // 09:00
    expect(withinSendingHours(new Date("2026-12-09T07:59:00Z"), "Europe/Madrid")).toBe(false); // 08:59
    expect(withinSendingHours(new Date("2026-12-09T18:59:00Z"), "Europe/Madrid")).toBe(true); // 19:59
    expect(withinSendingHours(new Date("2026-12-09T19:00:00Z"), "Europe/Madrid")).toBe(false); // 20:00
    // 08:30 UTC: 09:30 in Madrid, 08:30 in the Canaries.
    expect(withinSendingHours(new Date("2026-12-09T08:30:00Z"), "Atlantic/Canary")).toBe(false);
  });
});

describe("day 1: confirm your email", () => {
  it("an owner not verified gets a fresh link (stored hashed) once, in the 24-48 h window", async () => {
    const t = harness({ ageHours: 30 });
    expect(await t.service.run(NOW)).toBe(1);
    const sent = (t.email.sendVerifyEmailReminder.mock.calls as any[])[0][0];
    expect(sent).toMatchObject({ to: "duena@salon.test", firstName: "Ana", tenantName: "Salón Luna" });
    const token = new URL(sent.verifyUrl).searchParams.get("token")!;
    expect(sent.verifyUrl).toBe(`https://app.kiraroom.test/verify-email?token=${token}`);
    expect(t.user.emailVerificationToken).toBe(hashVerificationToken(token));
    expect(t.user.emailVerificationExpires).toEqual(new Date(NOW.getTime() + 48 * H));
    expect(t.rows).toEqual([expect.objectContaining({ tenantId: "t1", kind: "verify_email", sentAt: NOW })]);
    // Once: an hour later, nothing.
    expect(await t.service.run(at(1))).toBe(0);
    expect(t.email.sendVerifyEmailReminder).toHaveBeenCalledTimes(1);
  });

  it("goes even to an owner who opted out of tips (it is about the account)", async () => {
    const t = harness({ ageHours: 30, optedOut: true });
    expect(await t.service.run(NOW)).toBe(1);
  });

  it("not to a verified owner, and outside 24-48 h nothing", async () => {
    const verified = harness({ ageHours: 30, verified: true });
    expect(await verified.service.run(NOW)).toBe(0);
    expect(verified.prisma.user.update).not.toHaveBeenCalled();
    expect(verified.rows).toHaveLength(0);
    expect(await harness({ ageHours: 23 }).service.run(NOW)).toBe(0);
    expect(await harness({ ageHours: 49 }).service.run(NOW)).toBe(0);
  });
});

describe("day 4: share your link", () => {
  it("setup finished and link not shared: the link, Compartir and the unsubscribe", async () => {
    const t = harness({ ageHours: 100, verified: true });
    expect(await t.service.run(NOW)).toBe(1);
    const sent = (t.email.sendShareLinkTip.mock.calls as any[])[0][0];
    expect(sent.bookingUrl).toMatch(/\/sites\/luna$/);
    expect(sent.shareUrl).toBe("https://app.kiraroom.test/dashboard/compartir");
    expect(sent.unsubscribeUrl).toMatch(/^https:\/\/app\.kiraroom\.test\/public\/baja-consejos\//);
    expect(sent.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(t.detector.hasSharedBookingLink).toHaveBeenCalledWith("t1");
    expect(t.rows.map((r) => r.kind)).toEqual(["share_link"]);
  });

  it("not when the link was shared, the setup is not finished, or the owner opted out", async () => {
    for (const opts of [{ shared: true }, { finished: false }, { optedOut: true }]) {
      const t = harness({ ageHours: 100, verified: true, ...opts });
      expect(await t.service.run(NOW)).toBe(0);
      expect(t.email.sendShareLinkTip).not.toHaveBeenCalled();
      expect(t.rows).toHaveLength(0);
    }
  });

  it("only in the 96-120 h window", async () => {
    expect(await harness({ ageHours: 95, verified: true }).service.run(NOW)).toBe(0);
    expect(await harness({ ageHours: 121, verified: true }).service.run(NOW)).toBe(0);
  });
});

describe("day 7: no bookings yet", () => {
  it("no booking made by a client: three tips, the test booking and Compartir", async () => {
    const t = harness({ ageHours: 170, verified: true });
    expect(await t.service.run(NOW)).toBe(1);
    const sent = (t.email.sendFirstBookingTips.mock.calls as any[])[0][0];
    expect(sent.shareUrl).toBe("https://app.kiraroom.test/dashboard/compartir");
    expect(sent.testBookingUrl).toBe("https://app.kiraroom.test/dashboard/onboarding");
    expect(sent.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    // Only real (not test) bookings a client made count.
    const where = (t.prisma.appointment.findFirst.mock.calls as any[])[0][0].where;
    expect(where).toEqual({ tenantId: "t1", isTest: false, source: { in: [...CLIENT_BOOKING_SOURCES] } });
    expect(CLIENT_BOOKING_SOURCES).toEqual(
      expect.arrayContaining([AppointmentSource.online, AppointmentSource.widget, AppointmentSource.instagram]),
    );
    expect(CLIENT_BOOKING_SOURCES).not.toContain(AppointmentSource.staff);
    expect(CLIENT_BOOKING_SOURCES).not.toContain(AppointmentSource.phone);
    expect(CLIENT_BOOKING_SOURCES).not.toContain(AppointmentSource.walk_in);
  });

  it("not when a client has booked, or the owner opted out", async () => {
    for (const opts of [{ clientBooking: true }, { optedOut: true }]) {
      const t = harness({ ageHours: 170, verified: true, ...opts });
      expect(await t.service.run(NOW)).toBe(0);
      expect(t.email.sendFirstBookingTips).not.toHaveBeenCalled();
    }
  });

  it("only in the 168-192 h window", async () => {
    expect(await harness({ ageHours: 167, verified: true }).service.run(NOW)).toBe(0);
    expect(await harness({ ageHours: 193, verified: true }).service.run(NOW)).toBe(0);
  });
});

describe("rules for all three", () => {
  it("salons in their trial only: not active, blocked, deleted, internal or past the trial's end", async () => {
    for (const opts of [
      { status: "active" },
      { status: "cancelled" },
      { blocked: true },
      { deleted: true },
      { isInternal: true },
      { trialEnd: new Date(NOW.getTime() - H) },
    ]) {
      for (const ageHours of [30, 100, 170]) {
        const t = harness({ ageHours, ...opts });
        expect(await t.service.run(NOW)).toBe(0);
      }
    }
    // A trial with no end date set still counts.
    expect(await harness({ ageHours: 30, trialEnd: null }).service.run(NOW)).toBe(1);
  });

  it("outside 09:00-20:00 on the salon's clock nothing goes; the next slot in the window does", async () => {
    const night = new Date("2026-12-09T21:30:00Z"); // 22:30 in Madrid
    const t = harness({ ageHours: 30 });
    // Same salon age relative to `night`.
    t.tenant.createdAt = new Date(night.getTime() - 30 * H);
    expect(await t.service.run(night)).toBe(0);
    expect(t.rows).toHaveLength(0);
    const morning = new Date("2026-12-10T08:10:00Z"); // 09:10 in Madrid, 40.7 h after signup
    expect(await t.service.run(morning)).toBe(1);
  });

  it("a failed email gives the claim back and the next hour retries; a bounced address keeps it", async () => {
    const t = harness({ ageHours: 30, email: "fail" });
    expect(await t.service.run(NOW)).toBe(0);
    expect(t.rows).toHaveLength(0);
    t.setEmail("ok");
    expect(await t.service.run(at(1))).toBe(1);
    expect(t.rows).toHaveLength(1);

    const bounced = harness({ ageHours: 30, email: "bounced" });
    expect(await bounced.service.run(NOW)).toBe(0);
    expect(bounced.rows).toHaveLength(1);
    expect(await bounced.service.run(at(1))).toBe(0);
    expect(bounced.email.sendVerifyEmailReminder).toHaveBeenCalledTimes(1);
  });

  it("a claim another run already holds: nothing sent", async () => {
    const t = harness({ ageHours: 30 });
    // Another instance claimed it between the query and the claim.
    t.prisma.tenant.findMany.mockImplementationOnce(async () => {
      t.rows.push({ id: "other", tenantId: "t1", kind: "verify_email", sentAt: NOW });
      return [{ id: "t1", name: "Salón Luna", slug: "luna", timezone: "Europe/Madrid", customDomain: null, onboardingState: null }];
    });
    expect(await t.service.run(NOW)).toBe(0);
    expect(t.email.sendVerifyEmailReminder).not.toHaveBeenCalled();
    expect(t.prisma.user.update).not.toHaveBeenCalled();
  });
});
