/**
 * What signing in and signing up answer with, word by word: the messages of
 * the sign-in, sign-up, password, terms and salon-settings forms when
 * something is typed wrong, and the reasons a sign-in, a password change, a
 * two-step code or closing a team member's session are refused.
 *
 * These texts were typed into the code; they are now read from the catalogue
 * (translations/locales/auth.es.json). This file was written BEFORE that
 * move and its snapshot was taken from the old code, so the move cannot
 * change a word without this failing.
 *
 * Several of these sentences are the same on purpose (a wrong email and a
 * wrong password, a bad link and an expired one): the snapshot holds them as
 * they are answered, cause by cause.
 *
 * A change to the snapshot is a change to what a salon reads. Make it on
 * purpose (`jest -u`) and read the diff.
 */
import "reflect-metadata";
import * as bcrypt from "bcryptjs";
import { plainToInstance } from "class-transformer";
import { getMetadataStorage, validateSync, ValidationError } from "class-validator";
import * as acceptTermsDtos from "./dto/accept-terms.dto";
import * as loginDtos from "./dto/login.dto";
import * as passwordDtos from "./dto/password-reset.dto";
import * as registerDtos from "./dto/register.dto";
import * as sessionDtos from "./dto/session-bodies.dto";
import * as tenantDtos from "./dto/update-tenant.dto";
import * as twoFactorDtos from "./two-factor/two-factor.dto";
import { TENANT_PHONE_INVALID } from "./dto/update-tenant.dto";
import { CAPTCHA_MESSAGE } from "./abuse/turnstile.service";
import { noLimits, noTurnstile } from "./abuse/abuse-checks.testing";
import {
  AuthController,
  DISPOSABLE_EMAIL_MESSAGE,
  TOO_MANY_SIGNUPS_MESSAGE,
  TOO_MANY_VERIFICATION_EMAILS,
} from "./auth.controller";
import {
  AuthService,
  EMAIL_ALREADY_REGISTERED,
  INVALID_CREDENTIALS,
  lockedMessage,
  TENANT_SLUG_TAKEN,
} from "./auth.service";
import { EMAIL_NOT_VERIFIED_MESSAGE } from "./email-verified/owner-email-verified";
import { VerifiedOwnerEmailGuard } from "./email-verified/verified-owner-email.guard";
import { PasswordResetService } from "./password-reset.service";
import { SALON_BLOCKED_MESSAGE, SALON_DELETED_MESSAGE } from "./salon-deleted";
import {
  DeviceSessionsService,
  MEMBER_NOT_FOUND,
  MEMBER_NOT_TEAM,
  SESSION_NOT_FOUND,
} from "./sessions/device-sessions.service";
import { TwoFactorService } from "./two-factor/two-factor.service";

process.env.BCRYPT_ROUNDS = "4";
const PASSWORD = "clave-actual-2026";
const HASH = bcrypt.hashSync(PASSWORD, 4);

/** Every message a DTO can answer with, whatever is typed into its fields. */
const JUNK: unknown[] = [
  undefined,
  null,
  "",
  "   ",
  "x".repeat(5000) + " ñ!",
  "x".repeat(40),
  "no es una fecha",
  "corta",
  "fr",
  "http://sin-candado.test",
  -5,
  0,
  1000.12345,
  1e12,
  true,
  false,
  [],
  [{}],
  {},
];

function messagesOf(cls: new () => object): string[] {
  const fields = [
    ...new Set(
      getMetadataStorage()
        .getTargetValidationMetadatas(cls, "", false, false)
        .map((m) => m.propertyName),
    ),
  ];
  const found = new Set<string>();
  const collect = (errors: ValidationError[]) => {
    for (const e of errors) {
      for (const message of Object.values(e.constraints ?? {})) found.add(message);
      collect(e.children ?? []);
    }
  };
  for (const junk of JUNK) {
    const payload = Object.fromEntries(fields.map((f) => [f, junk]));
    collect(validateSync(plainToInstance(cls, payload) as object));
  }
  return [...found].sort();
}

/** What a call refuses with: the body of its exception, or what it answered. */
async function answer(run: () => unknown): Promise<unknown> {
  try {
    return await run();
  } catch (err) {
    const e = err as { getResponse?: () => unknown; message?: string };
    return e.getResponse ? e.getResponse() : `threw: ${e.message}`;
  }
}

describe("sign-in and sign-up forms, message by message", () => {
  const classes = Object.entries({
    ...acceptTermsDtos,
    ...loginDtos,
    ...passwordDtos,
    ...registerDtos,
    ...sessionDtos,
    ...tenantDtos,
    ...twoFactorDtos,
  }).filter(([name, value]) => typeof value === "function" && /Dto$/.test(name)) as Array<[string, new () => object]>;

  it("there are forms to check", () => {
    expect(classes.length).toBeGreaterThan(10);
  });

  for (const [name, cls] of classes) {
    it(name, () => {
      expect(messagesOf(cls)).toMatchSnapshot();
    });
  }
});

describe("the sentences other files answer with", () => {
  it("as they are exported", () => {
    expect({
      CAPTCHA_MESSAGE,
      DISPOSABLE_EMAIL_MESSAGE,
      TOO_MANY_SIGNUPS_MESSAGE,
      TOO_MANY_VERIFICATION_EMAILS,
      TENANT_SLUG_TAKEN,
      INVALID_CREDENTIALS,
      EMAIL_ALREADY_REGISTERED,
      EMAIL_NOT_VERIFIED_MESSAGE,
      SALON_DELETED_MESSAGE,
      SALON_BLOCKED_MESSAGE,
      SESSION_NOT_FOUND,
      MEMBER_NOT_FOUND,
      MEMBER_NOT_TEAM,
      TENANT_PHONE_INVALID,
    }).toMatchSnapshot();
  });

  it("a locked account, by the minutes left", () => {
    const now = Date.UTC(2026, 11, 13, 10, 0, 0);
    const until = (ms: number) => new Date(now + ms);
    expect([
      lockedMessage(until(1), now),
      lockedMessage(until(60_000), now),
      lockedMessage(until(60_001), now),
      lockedMessage(until(30 * 60_000), now),
      lockedMessage(until(-5000), now),
    ]).toMatchSnapshot();
  });
});

function userRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "u-ana",
    email: "ana@salon.test",
    firstName: "Ana",
    lastName: "P",
    role: "owner",
    tenantId: "t1",
    isActive: true,
    passwordHash: HASH,
    loginAttempts: 0,
    lockedUntil: null,
    tokenVersion: 3,
    twoFactorEnabled: false,
    twoFactorSecret: null,
    twoFactorPendingSecret: null,
    twoFactorLastStep: null,
    twoFactorRecoveryCodes: [],
    professional: null,
    tenant: { deletedAt: null, blockedAt: null },
    ...overrides,
  };
}

function buildAuth(user: Record<string, unknown> | null, opts: { limits?: any; verify?: () => unknown; codeOk?: boolean } = {}) {
  const prisma: any = {
    user: {
      findUnique: jest.fn().mockResolvedValue(user),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue({}),
    },
    client: { findUnique: jest.fn().mockResolvedValue(null) },
    tenant: { findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn().mockResolvedValue(null) },
    legalAcceptance: { count: jest.fn().mockResolvedValue(0) },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  const jwtService: any = {
    sign: jest.fn().mockReturnValue("signed-jwt"),
    verify: jest.fn(
      opts.verify ??
        (() => {
          throw new Error("jwt expired");
        }),
    ),
  };
  const twoFactor: any = { verifyForLogin: jest.fn(async () => opts.codeOk === true) };
  const auth = new AuthService(
    prisma,
    jwtService,
    { record: jest.fn() } as any,
    { record: jest.fn(), recordOnce: jest.fn().mockResolvedValue(undefined) } as any,
    {} as any,
    { start: jest.fn(async () => ({ sid: "sid-1", jti: "jti-1" })), rotate: jest.fn() } as any,
    twoFactor,
    opts.limits,
  );
  return { auth, prisma };
}

describe("why a sign-in is refused", () => {
  const form = { email: "ana@salon.test", password: PASSWORD };

  it("a wrong password and an address with no account read the same", async () => {
    expect([
      await answer(() => buildAuth(userRow()).auth.login({ ...form, password: "otra-cosa-2026" })),
      await answer(() => buildAuth(null).auth.login(form)),
    ]).toMatchSnapshot();
  });

  it("the right password on an account that cannot enter", async () => {
    const soon = new Date(Date.now() + 10 * 60_000 - 5000);
    const addressLocked = {
      platformOwnerLockedFrom: jest.fn(async () => true),
      platformOwnerFailedFrom: jest.fn(),
      platformOwnerSignedInFrom: jest.fn(),
    };
    expect([
      await answer(() => buildAuth(userRow({ tenant: { deletedAt: new Date(), blockedAt: null } })).auth.login(form)),
      await answer(() => buildAuth(userRow({ tenant: { deletedAt: null, blockedAt: new Date() } })).auth.login(form)),
      await answer(() => buildAuth(userRow({ isActive: false })).auth.login(form)),
      await answer(() => buildAuth(userRow({ lockedUntil: soon })).auth.login(form)),
      await answer(() => buildAuth(userRow(), { limits: addressLocked }).auth.login(form, { ip: "203.0.113.9" })),
    ]).toMatchSnapshot();
  });

  it("the second step: the code after the password", async () => {
    const challenge = () => ({ sub: "u-ana", purpose: "2fa-login" });
    const on = userRow({ twoFactorEnabled: true });
    const soon = new Date(Date.now() + 60_000 - 5000);
    expect([
      await answer(() => buildAuth(on).auth.completeTwoFactorLogin("caducado", "123456")),
      await answer(() => buildAuth(on, { verify: () => ({ sub: "u-ana", purpose: "otro" }) }).auth.completeTwoFactorLogin("x", "123456")),
      await answer(() => buildAuth(null, { verify: challenge }).auth.completeTwoFactorLogin("x", "123456")),
      await answer(() => buildAuth(userRow(), { verify: challenge }).auth.completeTwoFactorLogin("x", "123456")),
      await answer(() => buildAuth({ ...on, lockedUntil: soon }, { verify: challenge }).auth.completeTwoFactorLogin("x", "123456")),
      await answer(() => buildAuth(on, { verify: challenge }).auth.completeTwoFactorLogin("x", "123456")),
    ]).toMatchSnapshot();
  });
});

describe("why a password is not changed", () => {
  it("from the panel", async () => {
    const soon = new Date(Date.now() + 10 * 60_000 - 5000);
    expect([
      await answer(() => buildAuth(userRow()).auth.changeOwnPassword("u-ana", "otra-cosa", "nueva-clave-2026")),
      await answer(() => buildAuth(userRow()).auth.changeOwnPassword("u-ana", PASSWORD, PASSWORD)),
      await answer(() => buildAuth(userRow({ lockedUntil: soon })).auth.changeOwnPassword("u-ana", PASSWORD, "nueva-clave-2026")),
    ]).toMatchSnapshot();
  });

  it("with the emailed link", async () => {
    const prisma: any = { user: { findFirst: jest.fn().mockResolvedValue(null) }, client: { findFirst: jest.fn().mockResolvedValue(null) } };
    const service = new PasswordResetService(prisma, {} as any);
    expect([
      await answer(() => service.reset("", "nueva-clave-2026")),
      await answer(() => service.reset("corto", "nueva-clave-2026")),
      await answer(() => service.reset("a".repeat(64), "corta")),
      await answer(() => service.reset("a".repeat(64), "")),
    ]).toMatchSnapshot();
  });

  it("what the forgotten-password forms answer", async () => {
    const passwordReset: any = { request: jest.fn(async () => undefined), reset: jest.fn(async () => undefined) };
    const controller = new AuthController({} as any, passwordReset, {} as any, noTurnstile(), noLimits());
    const robot = new AuthController({} as any, passwordReset, {} as any, { ...noTurnstile(), verify: jest.fn(async () => "failed") }, noLimits());
    expect([
      await answer(() => controller.forgotPassword({ email: "ana@salon.test" } as any)),
      await answer(() => controller.resetPassword({ token: "a".repeat(64), password: "nueva-clave-2026" } as any)),
      await answer(() => robot.forgotPassword({ email: "ana@salon.test" } as any)),
    ]).toMatchSnapshot();
  });
});

describe("why a sign-up or a confirmation email is refused", () => {
  const form = {
    email: "duena@salon-ficticio.test",
    password: "contraseña-de-prueba",
    salonName: "Peluquería Lucía",
    phone: "+34 600 000 000",
    ownerName: "Ana Prueba",
    acceptTerms: true,
  };
  const res: any = { cookie: jest.fn() };

  it("the robot check, a throwaway address, too many accounts", async () => {
    const build = (turnstile: any, limits: any) => new AuthController({} as any, {} as any, {} as any, turnstile, limits);
    expect([
      await answer(() => build({ ...noTurnstile(), verify: jest.fn(async () => "failed") }, noLimits()).register(form as any, res)),
      await answer(() => build(noTurnstile(), noLimits()).register({ ...form, email: "x@mailinator.com" } as any, res)),
      await answer(() => build(noTurnstile(), { ...noLimits(), signupAttempt: jest.fn(async () => "ip") }).register(form as any, res)),
    ]).toMatchSnapshot();
  });

  it("too many confirmation emails in an hour", async () => {
    const auth: any = { emailVerificationStatus: jest.fn(async () => ({ verified: false })) };
    const limits = { ...noLimits(), allowVerificationResend: jest.fn(async () => false) };
    const controller = new AuthController(auth, {} as any, {} as any, noTurnstile(), limits);
    expect(await answer(() => controller.resendVerification({ id: "u-ana", role: "owner" }))).toMatchSnapshot();
  });

  it("the salon's email is not confirmed yet", async () => {
    const guard = new VerifiedOwnerEmailGuard({ user: { count: jest.fn(async () => 0) } } as any);
    const ctx: any = { switchToHttp: () => ({ getRequest: () => ({ user: { tenantId: "t1" } }) }) };
    expect(await answer(() => guard.canActivate(ctx))).toMatchSnapshot();
  });

  it("the updated terms, accepted by someone who is not the owner", async () => {
    expect(
      await answer(() => buildAuth({ tenantId: "t1", role: "admin" }).auth.acceptCurrentTerms("u-ana", null)),
    ).toMatchSnapshot();
  });
});

describe("why two-step verification answers no", () => {
  function build(user: Record<string, unknown>, codeOk = false) {
    const prisma: any = { user: { findUnique: jest.fn().mockResolvedValue(user), update: jest.fn().mockResolvedValue({}) } };
    const service = new TwoFactorService(prisma, { encrypt: (s: string) => s, decrypt: (s: string) => s } as any);
    jest.spyOn(service, "verifyForLogin").mockResolvedValue(codeOk);
    return service;
  }
  const off = userRow();
  const on = userRow({ twoFactorEnabled: true, twoFactorSecret: "JBSWY3DPEHPK3PXP" });

  it("turning it on", async () => {
    expect([
      await answer(() => build(on).setup("u-ana", PASSWORD)),
      await answer(() => build(on).enable("u-ana", "123456")),
      await answer(() => build(off).enable("u-ana", "123456")),
      await answer(() => build(userRow({ twoFactorPendingSecret: "JBSWY3DPEHPK3PXP" })).enable("u-ana", "no-code")),
    ]).toMatchSnapshot();
  });

  it("turning it off, and new recovery codes", async () => {
    expect([
      await answer(() => build(on).disable("u-ana", "otra-cosa", "123456")),
      await answer(() => build(on).disable("u-ana", PASSWORD, "123456")),
      await answer(() => build(off).regenerateRecoveryCodes("u-ana", "123456")),
      await answer(() => build(on).regenerateRecoveryCodes("u-ana", "123456")),
    ]).toMatchSnapshot();
  });
});

describe("why a session is not closed", () => {
  const actor = { id: "u-ana", tenantId: "t1", role: "owner" } as never as Parameters<DeviceSessionsService["endOwn"]>[0];

  function build(professional: unknown) {
    const prisma: any = {
      user: { findUnique: jest.fn().mockResolvedValue({ tokenVersion: 1 }) },
      professional: { findFirst: jest.fn().mockResolvedValue(professional) },
    };
    const sessions: any = { listForUser: jest.fn(async () => []), revokeForUser: jest.fn(async () => false) };
    return new DeviceSessionsService(prisma, sessions);
  }
  const member = (user: unknown) => ({ firstName: "Marta", lastName: "Ruiz", user });

  it("one of mine, or a team member's", async () => {
    expect([
      await answer(() => build(null).endOwn(actor, "sid-9")),
      await answer(() => build(null).listMember(actor, "p-1")),
      await answer(() => build(member(null)).listMember(actor, "p-1")),
      await answer(() => build(member({ id: "u-2", role: "staff", tenantId: "otro" })).listMember(actor, "p-1")),
      await answer(() => build(member({ id: "u-2", role: "owner", tenantId: "t1" })).listMember(actor, "p-1")),
      await answer(() => build(member({ id: "u-2", role: "staff", tenantId: "t1" })).endMemberSession(actor, "p-1", "sid-9")),
    ]).toMatchSnapshot();
  });
});
