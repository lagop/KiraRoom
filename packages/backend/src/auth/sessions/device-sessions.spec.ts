import { BadRequestException, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import * as bcrypt from "bcryptjs";
import { AuthService, SUPPORT_DEVICE_LABEL } from "../auth.service";
import { AuthSessionsService } from "./auth-sessions.service";
import { DeviceSessionsService } from "./device-sessions.service";
import { deviceLabel } from "./device-label";
import { appRefreshSeconds, browserRefreshSeconds, refreshSecondsFor } from "./session-lifetime";
import { sessionRevocations } from "./session-revocations";
import { NotificationsGateway } from "../../notifications/notifications.gateway";
import { MySessionsController, TeamSessionsController } from "./device-sessions.controller";
import { NOT_DURING_SUPPORT } from "../../common/decorators/not-during-support.decorator";
import { ROLES_KEY } from "../decorators/roles.decorator";

/**
 * The phone's app keeps its session (60 days, renewed on every use) and any
 * device can be signed out from «Tus dispositivos»; the salon's management
 * can sign a team member out of hers, only within its own salon.
 */

const DAY = 24 * 60 * 60;
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const WINDOWS_CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ANDROID_CHROME_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

/** In-memory auth_sessions with the filters the services use. */
function sessionsDb() {
  const rows = new Map<string, any>();
  let n = 0;
  const pass = (r: any, where: any): boolean => {
    for (const [k, v] of Object.entries<any>(where ?? {})) {
      if (k === "OR") {
        if (!v.some((c: any) => pass(r, c))) return false;
      } else if (v && typeof v === "object" && !(v instanceof Date)) {
        if ("gt" in v && !(r[k] > v.gt)) return false;
        if ("lt" in v && !(r[k] < v.lt)) return false;
      } else if (v === null) {
        if (r[k] !== null && r[k] !== undefined) return false;
      } else if (r[k] !== v) return false;
    }
    return true;
  };
  return {
    rows,
    authSession: {
      create: jest.fn(async ({ data }: any) => {
        const row = { id: `sid-${++n}`, previousJti: null, rotatedAt: null, revokedAt: null, createdAt: new Date(), ...data };
        rows.set(row.id, row);
        return row;
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const r of rows.values()) {
          if (pass(r, where)) {
            Object.assign(r, data);
            count++;
          }
        }
        return { count };
      }),
      findUnique: jest.fn(async ({ where }: any) => rows.get(where.id) ?? null),
      findMany: jest.fn(async ({ where }: any) => [...rows.values()].filter((r) => pass(r, where))),
      update: jest.fn(async ({ where, data }: any) => Object.assign(rows.get(where.id), data)),
    },
  };
}

const OLD_ENV = { ...process.env };
beforeAll(() => {
  process.env.JWT_REFRESH_SECRET = "refresh-secret-only-for-these-tests";
  process.env.JWT_EXPIRES_IN = "15m";
  process.env.JWT_REFRESH_EXPIRES_IN = "7d";
  delete process.env.JWT_APP_REFRESH_EXPIRES_IN;
  process.env.BCRYPT_ROUNDS = "4";
});
afterAll(() => {
  process.env = OLD_ENV;
});

async function setup(user: Record<string, unknown> = {}) {
  const jwt = new JwtService({ secret: "access-secret-only-for-these-tests" });
  const db = sessionsDb();
  const account = {
    id: "u-lucia",
    email: "lucia@salon-prueba.test",
    firstName: "Lucía",
    lastName: "Prueba",
    role: "staff",
    tenantId: "t-1",
    isActive: true,
    tokenVersion: 3,
    loginAttempts: 0,
    lockedUntil: null,
    twoFactorEnabled: false,
    passwordHash: await bcrypt.hash("clave-de-prueba-1", 4),
    professional: { id: "pro-lucia" },
    tenant: { deletedAt: null, blockedAt: null },
    ...user,
  };
  const prisma: any = {
    ...db,
    user: {
      findUnique: jest.fn(async () => account),
      findMany: jest.fn(async () => []),
      update: jest.fn(async () => account),
    },
    client: { findUnique: jest.fn(async () => null) },
  };
  const sessions = new AuthSessionsService(prisma);
  const twoFactor: any = { verifyForLogin: jest.fn(async () => true) };
  const auth = new AuthService(prisma, jwt, {} as any, {} as any, {} as any, sessions, twoFactor);
  return { auth, jwt, db, prisma, account };
}

const refreshPayload = (jwt: JwtService, token: string) =>
  jwt.verify(token, { secret: process.env.JWT_REFRESH_SECRET }) as any;

function signIn(auth: AuthService, app: boolean, userAgent = IPHONE_UA) {
  return auth.login({ email: "lucia@salon-prueba.test", password: "clave-de-prueba-1", app } as any, {
    ip: "203.0.113.7",
    userAgent,
  }) as Promise<any>;
}

describe("session lifetime: the installed app vs a browser", () => {
  it("defaults: 7 days in a browser, 60 in the app; the env var changes the app's, never below a browser's", () => {
    expect(browserRefreshSeconds()).toBe(7 * DAY);
    expect(appRefreshSeconds()).toBe(60 * DAY);
    expect(refreshSecondsFor(true, { JWT_APP_REFRESH_EXPIRES_IN: "90d" })).toBe(90 * DAY);
    expect(refreshSecondsFor(true, { JWT_APP_REFRESH_EXPIRES_IN: "1d", JWT_REFRESH_EXPIRES_IN: "7d" })).toBe(7 * DAY);
    expect(refreshSecondsFor(false, { JWT_APP_REFRESH_EXPIRES_IN: "90d" })).toBe(7 * DAY);
  });

  it("a sign-in from the app lasts 60 days: the cookie, the token and the session row agree", async () => {
    const { auth, jwt, db } = await setup();
    const out = await signIn(auth, true);
    const p = refreshPayload(jwt, out.tokens.refreshToken);
    // Cookie maxAge (refreshExpiresIn) and JWT exp: the same 60 days.
    expect(out.tokens.refreshExpiresIn).toBe(60 * DAY);
    expect(p.exp - p.iat).toBe(60 * DAY);
    const row = db.rows.get(p.sid);
    expect(row).toMatchObject({ longLived: true, deviceLabel: "iPhone · app", tokenVersion: 3 });
    expect(Math.abs(row.expiresAt.getTime() - p.exp * 1000)).toBeLessThan(5_000);
    // The access token stays short, and names its session.
    const access = jwt.verify(out.tokens.accessToken) as any;
    expect(access.exp - access.iat).toBe(15 * 60);
    expect(access.sid).toBe(p.sid);
  });

  it("a browser sign-in stays as it was: 7 days", async () => {
    const { auth, jwt, db } = await setup();
    const out = await signIn(auth, false, WINDOWS_CHROME_UA);
    const p = refreshPayload(jwt, out.tokens.refreshToken);
    expect(out.tokens.refreshExpiresIn).toBe(7 * DAY);
    expect(p.exp - p.iat).toBe(7 * DAY);
    expect(db.rows.get(p.sid)).toMatchObject({ longLived: false, deviceLabel: "Windows · Chrome" });
  });

  it("the app's session slides: each refresh moves its end to 60 days from then", async () => {
    const { auth, jwt, db } = await setup();
    const first = await signIn(auth, true);
    const sid = refreshPayload(jwt, first.tokens.refreshToken).sid;
    // Pretend it was last used 50 days ago: 10 days left.
    db.rows.get(sid).expiresAt = new Date(Date.now() + 10 * DAY * 1000);
    db.rows.get(sid).lastUsedAt = new Date(Date.now() - 50 * DAY * 1000);

    const renewed = await auth.refreshToken(first.tokens.refreshToken);
    const p = refreshPayload(jwt, renewed.refreshToken!);
    expect(renewed.refreshExpiresIn).toBe(60 * DAY);
    expect(p.exp - p.iat).toBe(60 * DAY);
    const row = db.rows.get(sid);
    expect(row.expiresAt.getTime()).toBeGreaterThan(Date.now() + 59 * DAY * 1000);
    expect(Date.now() - row.lastUsedAt.getTime()).toBeLessThan(5_000);
  });

  it("a browser's refresh keeps 7 days", async () => {
    const { auth, jwt, db } = await setup();
    const first = await signIn(auth, false, WINDOWS_CHROME_UA);
    const renewed = await auth.refreshToken(first.tokens.refreshToken);
    const p = refreshPayload(jwt, renewed.refreshToken!);
    expect(renewed.refreshExpiresIn).toBe(7 * DAY);
    expect(db.rows.get(p.sid).expiresAt.getTime()).toBeLessThan(Date.now() + 7 * DAY * 1000 + 5_000);
  });

  it("with two-step verification, the code finishes the app's sign-in: still 60 days", async () => {
    const { auth, jwt, db } = await setup({ twoFactorEnabled: true });
    const step = await signIn(auth, true);
    expect(step.twoFactorRequired).toBe(true);
    const out = await auth.completeTwoFactorLogin(step.challenge, "123456", { userAgent: IPHONE_UA });
    const p = refreshPayload(jwt, out.tokens.refreshToken!);
    expect(out.tokens.refreshExpiresIn).toBe(60 * DAY);
    expect(db.rows.get(p.sid)).toMatchObject({ longLived: true, deviceLabel: "iPhone · app" });
  });

  it("a new password from the app keeps the app's long session for this device", async () => {
    const { auth, jwt } = await setup();
    const out = await auth.sessionAfterSignInChange("u-lucia", { userAgent: IPHONE_UA, app: true });
    expect(out.tokens.refreshExpiresIn).toBe(60 * DAY);
    expect(refreshPayload(jwt, out.tokens.refreshToken!).exp - refreshPayload(jwt, out.tokens.refreshToken!).iat).toBe(60 * DAY);
  });
});

describe("deviceLabel", () => {
  it("names the device and the app or browser, never more", () => {
    expect(deviceLabel(IPHONE_UA, true)).toBe("iPhone · app");
    expect(deviceLabel(IPHONE_UA, false)).toBe("iPhone · Safari");
    expect(deviceLabel(ANDROID_CHROME_UA, false)).toBe("Android · Chrome");
    expect(deviceLabel(WINDOWS_CHROME_UA, false)).toBe("Windows · Chrome");
    expect(deviceLabel(null, false)).toBe("Dispositivo · navegador");
    expect(deviceLabel("x".repeat(5000), false).length).toBeLessThanOrEqual(60);
  });
  it("a support session is named as such in the owner's list", () => {
    expect(SUPPORT_DEVICE_LABEL).toBe("Soporte de KiraRoom");
  });
});

/** DeviceSessionsService over the in-memory table, two salons' accounts. */
function deviceSetup() {
  const db = sessionsDb();
  const users: Record<string, any> = {
    "u-lucia": { id: "u-lucia", role: "staff", tenantId: "t-1", tokenVersion: 3 },
    "u-titular": { id: "u-titular", role: "owner", tenantId: "t-1", tokenVersion: 0 },
    "u-otra": { id: "u-otra", role: "staff", tenantId: "t-2", tokenVersion: 0 },
  };
  const pros: Record<string, any> = {
    "pro-lucia": { tenantId: "t-1", firstName: "Lucía", lastName: "Prueba", userId: "u-lucia" },
    "pro-titular": { tenantId: "t-1", firstName: "Marta", lastName: "Ejemplo", userId: "u-titular" },
    "pro-otra": { tenantId: "t-2", firstName: "Otra", lastName: "Salón", userId: "u-otra" },
  };
  const prisma: any = {
    ...db,
    user: {
      findUnique: jest.fn(async ({ where }: any) => users[where.id] ?? null),
      update: jest.fn(async ({ where, data }: any) => {
        if (data.tokenVersion?.increment) users[where.id].tokenVersion += data.tokenVersion.increment;
        return users[where.id];
      }),
    },
    professional: {
      findFirst: jest.fn(async ({ where }: any) => {
        const p = pros[where.id];
        if (!p || p.tenantId !== where.tenantId) return null;
        return { firstName: p.firstName, lastName: p.lastName, user: p.userId ? users[p.userId] : null };
      }),
    },
  };
  const sessions = new AuthSessionsService(prisma);
  const audit = { record: jest.fn(async () => ({ id: "audit-1" })) };
  const svc = new DeviceSessionsService(prisma, sessions, audit as any);
  const later = () => new Date(Date.now() + 7 * DAY * 1000);
  return { db, prisma, sessions, audit, svc, users, later };
}

const owner = { id: "u-titular", role: "owner", tenantId: "t-1" };

describe("«Tus dispositivos»", () => {
  afterEach(() => jest.restoreAllMocks());

  it("lists the account's open sessions, this one marked; not ended, expired or older-version ones", async () => {
    const { svc, sessions, db, later } = deviceSetup();
    const phone = await sessions.start({ id: "u-lucia", type: "user" }, later(), { longLived: true, deviceLabel: "iPhone · app", tokenVersion: 3 });
    const pc = await sessions.start({ id: "u-lucia", type: "user" }, later(), { deviceLabel: "Windows · Chrome", tokenVersion: 3 });
    const ended = await sessions.start({ id: "u-lucia", type: "user" }, later(), { tokenVersion: 3 });
    await sessions.revoke(ended.sid);
    await sessions.start({ id: "u-lucia", type: "user" }, new Date(Date.now() - 1000), { tokenVersion: 3 });
    // Before her last password change (tokenVersion 2): its tokens are dead.
    await sessions.start({ id: "u-lucia", type: "user" }, later(), { tokenVersion: 2 });
    // Another account's.
    await sessions.start({ id: "u-titular", type: "user" }, later(), { tokenVersion: 0 });
    db.rows.get(pc.sid).lastUsedAt = new Date(Date.now() - 3600_000);

    const list = await svc.listOwn({ id: "u-lucia", role: "staff", tenantId: "t-1", sessionId: pc.sid });
    expect(list.map((s) => s.id)).toEqual([phone.sid, pc.sid]);
    expect(list[0]).toMatchObject({ deviceLabel: "iPhone · app", app: true, current: false });
    expect(list[1]).toMatchObject({ deviceLabel: "Windows · Chrome", app: false, current: true });
  });

  it("ending one of mine: its refresh stops, its live sockets close, the audit log says so", async () => {
    const { svc, sessions, db, audit, later } = deviceSetup();
    const phone = await sessions.start({ id: "u-lucia", type: "user" }, later(), { deviceLabel: "iPhone · app", tokenVersion: 3 });
    const heard: any[] = [];
    const stop = sessionRevocations.on((r) => void heard.push(r));
    try {
      const out = await svc.endOwn({ id: "u-lucia", role: "staff", tenantId: "t-1", sessionId: "other" }, phone.sid);
      expect(out).toEqual({ ended: true, current: false });
    } finally {
      stop();
    }
    expect(db.rows.get(phone.sid).revokedAt).toBeInstanceOf(Date);
    await expect(sessions.rotate(phone.sid, phone.jti, later())).rejects.toBeInstanceOf(UnauthorizedException);
    expect(heard).toEqual([{ sessionId: phone.sid }]);
    expect(audit.record).toHaveBeenCalledWith(
      "auth.session_ended",
      expect.objectContaining({ actorId: "u-lucia", tenantId: "t-1", metadata: { sessionId: phone.sid, deviceLabel: "iPhone · app" } }),
    );
  });

  it("someone else's session is not mine to end (404, untouched)", async () => {
    const { svc, sessions, db, later } = deviceSetup();
    const theirs = await sessions.start({ id: "u-otra", type: "user" }, later(), { tokenVersion: 0 });
    await expect(svc.endOwn({ id: "u-lucia", role: "staff", tenantId: "t-1" }, theirs.sid)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.rows.get(theirs.sid).revokedAt).toBeNull();
  });
});

describe("the team screen: «Cerrar sesión en sus dispositivos»", () => {
  it("the salon's management sees a team member's devices", async () => {
    const { svc, sessions, later } = deviceSetup();
    await sessions.start({ id: "u-lucia", type: "user" }, later(), { deviceLabel: "Android · app", longLived: true, tokenVersion: 3 });
    const list = await svc.listMember(owner, "pro-lucia");
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ deviceLabel: "Android · app", app: true, current: false });
  });

  it("only within its own salon: another salon's professional is not found", async () => {
    const { svc, sessions, db, later } = deviceSetup();
    const theirs = await sessions.start({ id: "u-otra", type: "user" }, later(), { tokenVersion: 0 });
    await expect(svc.listMember(owner, "pro-otra")).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.endMemberSessions(owner, "pro-otra")).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.endMemberSession(owner, "pro-otra", theirs.sid)).rejects.toBeInstanceOf(NotFoundException);
    expect(db.rows.get(theirs.sid).revokedAt).toBeNull();
  });

  it("never the salon's main account (nor anyone but a team member)", async () => {
    const { svc } = deviceSetup();
    await expect(svc.listMember({ id: "u-otra-admin", role: "admin", tenantId: "t-1" }, "pro-titular")).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(svc.endMemberSessions({ id: "u-otra-admin", role: "admin", tenantId: "t-1" }, "pro-titular")).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it("a session of another member is not ended through this member's page", async () => {
    const { svc, sessions, db, later } = deviceSetup();
    const owners = await sessions.start({ id: "u-titular", type: "user" }, later(), { tokenVersion: 0 });
    await expect(svc.endMemberSession(owner, "pro-lucia", owners.sid)).rejects.toBeInstanceOf(NotFoundException);
    expect(db.rows.get(owners.sid).revokedAt).toBeNull();
  });

  it("signs her out everywhere now: every session ended, tokens dead, sockets closed, audited", async () => {
    const { svc, sessions, db, audit, users, later } = deviceSetup();
    const a = await sessions.start({ id: "u-lucia", type: "user" }, later(), { tokenVersion: 3 });
    const b = await sessions.start({ id: "u-lucia", type: "user" }, later(), { longLived: true, tokenVersion: 3 });
    const mine = await sessions.start({ id: "u-titular", type: "user" }, later(), { tokenVersion: 0 });
    const heard: any[] = [];
    const stop = sessionRevocations.on((r) => void heard.push(r));
    try {
      expect(await svc.endMemberSessions(owner, "pro-lucia")).toEqual({ ended: 2 });
    } finally {
      stop();
    }
    expect(db.rows.get(a.sid).revokedAt).toBeInstanceOf(Date);
    expect(db.rows.get(b.sid).revokedAt).toBeInstanceOf(Date);
    expect(db.rows.get(mine.sid).revokedAt).toBeNull();
    // Her access tokens stop now, not in 15 minutes.
    expect(users["u-lucia"].tokenVersion).toBe(4);
    expect(heard).toEqual([{ userId: "u-lucia" }]);
    expect(audit.record).toHaveBeenCalledWith(
      "team.sessions_ended",
      expect.objectContaining({ actorId: "u-titular", tenantId: "t-1", metadata: { professionalId: "pro-lucia", sessions: 2 } }),
    );
  });

  it("ends one device of hers", async () => {
    const { svc, sessions, db, audit, later } = deviceSetup();
    const a = await sessions.start({ id: "u-lucia", type: "user" }, later(), { tokenVersion: 3 });
    const b = await sessions.start({ id: "u-lucia", type: "user" }, later(), { tokenVersion: 3 });
    expect(await svc.endMemberSession(owner, "pro-lucia", a.sid)).toEqual({ ended: 1 });
    expect(db.rows.get(a.sid).revokedAt).toBeInstanceOf(Date);
    expect(db.rows.get(b.sid).revokedAt).toBeNull();
    expect(audit.record).toHaveBeenCalledWith("team.session_ended", expect.anything());
  });

  it("the routes: managers only for the team's, signed-in panel users for their own; never from a support session", () => {
    expect(Reflect.getMetadata(ROLES_KEY, TeamSessionsController)).toEqual(["owner", "admin"]);
    expect(Reflect.getMetadata(NOT_DURING_SUPPORT, TeamSessionsController)).toBe(true);
    expect(Reflect.getMetadata(NOT_DURING_SUPPORT, MySessionsController)).toBe(true);
  });
});

describe("revocation reaches the device", () => {
  it("a session ended from the list cannot refresh: the other device gets 401", async () => {
    const { auth, jwt, prisma } = await setup();
    const phone = await signIn(auth, true);
    const sid = refreshPayload(jwt, phone.tokens.refreshToken).sid;
    const svc = new DeviceSessionsService(prisma, new AuthSessionsService(prisma), undefined);
    await svc.endOwn({ id: "u-lucia", role: "staff", tenantId: "t-1" }, sid);
    await expect(auth.refreshToken(phone.tokens.refreshToken)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("the live-notifications gateway closes only that session's sockets", async () => {
    const disconnect = jest.fn();
    const rooms: string[] = [];
    const gateway = new NotificationsGateway({} as any, { get: () => "x" } as any, {} as any);
    gateway.server = { in: (room: string) => (rooms.push(room), { disconnectSockets: disconnect }) } as any;
    await gateway.endSessions({ sessionId: "sid-9" });
    expect(rooms).toEqual(["session:sid-9"]);
    expect(disconnect).toHaveBeenCalledWith(true);
  });
});
