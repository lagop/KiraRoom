import {
  Injectable,
  Logger,
  UnauthorizedException,
  ConflictException,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  Optional,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { appBaseUrl } from "../common/app-base-url";
import {
  SUPPORT_ACCESS_SETTINGS_PATH,
  supportAccessAllowed,
  supportAccessOffException,
} from "./support-access/support-access";
import * as bcrypt from "bcryptjs";
import { PrismaService } from "../common/prisma/prisma.service";
import { ProductEventsService, PRODUCT_EVENTS } from "../common/telemetry/product-events.service";
import { RegisterDto } from "./dto/register.dto";
import { LoginDto } from "./dto/login.dto";
import { Prisma, UserRole } from "@prisma/client";
import {
  availableTenantSlug,
  createTenantWithOwner,
  getActiveTenant,
  hashPassword,
  TENANT_SLUG_UNAVAILABLE,
} from "../saas/saas.helpers";
import { normalizeEmail } from "./email-normalize";
import { hashVerificationToken, mintEmailVerificationToken } from "./email-verification-token";
import { tenantOwnerEmailVerified } from "./email-verified/owner-email-verified";
import { TERMS_LAST_UPDATED_LABEL, TERMS_VERSION } from "./legal-terms";
import { normalizeWebAddress, WEB_ADDRESS_MESSAGES, webAddressShapeProblem } from "../web-address/web-address-rules";
import { webAddressTaken } from "../web-address/web-address.service";

import { AuditLogService } from "../saas/audit-log.service";
import { EmailService } from "../notifications/services/email.service";
import { randomBytes } from "crypto";
import { tellPasswordChanged } from "./password-notice";
import { countryOfTimezone, isKnownSalonTimezone, normalizePlan, suggestedSalonTimezone } from "@kira/shared";
import { parseJwtDuration, DEFAULT_ACCESS_TOKEN_SECONDS } from "../common/jwt-duration";
import { AuthSessionsService, SessionStartMeta } from "./sessions/auth-sessions.service";
import { appRefreshSeconds, browserRefreshSeconds, refreshSecondsFor } from "./sessions/session-lifetime";
import { deviceLabel } from "./sessions/device-label";
import { AuthRateLimitsService } from "./abuse/auth-rate-limits.service";
import {
  normalizeWorkingHours,
  weekFromOpeningPair,
  workingHoursProblem,
} from "../professionals/working-hours-input";
import { TwoFactorService } from "./two-factor/two-factor.service";
import { failedAttemptUpdate, lockedMessage } from "./account-lock";
import { sessionRevocations } from "./sessions/session-revocations";
import { forgetPushForSession } from "../push/push-sessions";
import { SALON_BLOCKED_MESSAGE, SALON_DELETED_MESSAGE } from "./salon-deleted";
import { fiscalSettingsForTerritory, territoryTaxRegime } from "../invoices/salon-tax-settings";
import {
  ACCESS_TOKEN_TYPE,
  REFRESH_TOKEN_TYPE,
  SUPPORT_SESSION_MAX_SECONDS,
  isRefreshTokenPayload,
  supportClaims,
  supportReasonProblem,
  type SupportSessionClaims,
} from "./session-token";
import { clientText as t } from "../translations/client-texts";
import { signupChannel, signupOrigin } from "../growth/signup-origin";
import { normalizeReferralCode, REFERRER_WHERE } from "../growth/referral-code";

/** D4: the chosen web address cannot be used (the form shows the message next to it). */
export const WEB_ADDRESS_UNAVAILABLE_CODE = "WEB_ADDRESS_UNAVAILABLE";

/** Audience of the short-lived token that stands between password and code. */
const TWO_FACTOR_AUDIENCE = "kira-2fa-login";
const TWO_FACTOR_CHALLENGE_SECONDS = 5 * 60;
/**
 * Wrong passwords lock the address they come from after 5 (the account's
 * owner still gets in elsewhere). The account itself locks only at this many,
 * which is guessing spread over many addresses: a stranger who knows the email
 * cannot shut the owner out with 5 bad passwords (audit 2026-11-06).
 */
const ACCOUNT_LOCK_ATTEMPTS = 20;

/** The password was right and the account asks for a code next. */
export interface TwoFactorChallenge {
  twoFactorRequired: true;
  /** Signed, 5 minutes; sent back with the code to POST /auth/2fa/verify. */
  challenge: string;
}

export interface TokenResponse {
  accessToken: string;
  /** Absent when a refresh inside the rotation grace window only renews access. */
  refreshToken?: string;
  /** Lifetime of refreshToken, for the cookie that carries it. */
  refreshExpiresIn?: number;
  expiresIn: number;
  tokenType: string;
}

/**
 * What the panel gets of its own salon, from GET and PATCH /auth/tenant.
 * Never the Stripe keys, the channel credentials (features), the Stripe
 * customer/subscription ids or the fiscal and accounting settings: PATCH used
 * to answer the whole row, so every save on General sent them to the browser.
 */
export const TENANT_SETTINGS_SELECT = {
  id: true,
  name: true,
  slug: true,
  timezone: true,
  // Not dateFormat or timeFormat: the product is DD/MM/YYYY and 24 h, and
  // those settings changed nothing in the panel.
  country: true,
  // Read only (the salon cannot change it here, see UpdateTenantDto): the
  // panel writes money in it, with the country's locale (moneyFormatOf).
  currency: true,
  language: true,
  // Plan / subscription status (consumed by /dashboard/settings/channels
  // to branch the upgrade CTA: Esencial → buy multichannel add-on,
  // other plans → upgrade plan).
  plan: true,
  subscriptionStatus: true,
  // Identity (consumed by /dashboard/settings/salon and the
  // onboarding wizard's "workspace_business" step).
  description: true,
  street: true,
  city: true,
  postalCode: true,
  state: true,
  phone: true,
  logo: true,
  coverImage: true,
  // Consumed by /dashboard/settings, which used to show invented
  // values for all of these and save none of them.
  email: true,
  // Informational: the receptionist explains them, nothing is charged.
  minCancelHours: true,
  cancellationPolicy: true,
  openingHours: true,
  instagram: true,
  facebook: true,
  // The public page's links (Ajustes > Salón).
  website: true,
  whatsapp: true,
  privacyPolicyUrl: true,
  bookingSlotMinutes: true,
  autoConfirmOnlineBookings: true,
  timeOffEmailNotices: true,
  // Ajustes > Recepcionista "Chat en mi web".
  webChatEnabled: true,
  // Tax identifiers (consumed by /dashboard/settings/fiscal).
  taxId: true,
  taxIdType: true,
  legalName: true,
} as const satisfies Prisma.TenantSelect;

/**
 * Two salons may share a name; the slug is what must be unique. Nothing on
 * the settings pages changes the slug (the DTO has no slug), but a caller
 * that skips the DTO gets a 409 for a clash, not a 500.
 */
export const TENANT_SLUG_TAKEN = t("auth.error.slugTaken");

/**
 * How a new token pair relates to the sign-in it continues: a refresh
 * continues its session (`session`, with whether it is the installed app's
 * long one) or, inside the rotation grace, only renews the access token of
 * session `sid`; a sign-in starts one, described by `start`.
 */
type SessionOptions = {
  session?: { sid: string; jti: string; longLived?: boolean };
  accessOnly?: boolean;
  sid?: string;
  start?: Omit<SessionStartMeta, "tokenVersion">;
};

/** Where a sign-in comes from: the browser's User-Agent and whether it is the installed app. */
export interface SignInDevice {
  userAgent?: string | null;
  /** Sent by the panel when it runs as the installed app (display-mode: standalone). */
  app?: boolean;
}

/** A support session (the platform owner inside the salon) in the owner's list of devices. */
export const SUPPORT_DEVICE_LABEL = "Soporte de KiraRoom";

/** The session a sign-in from this device starts. */
export function sessionStartFor(device: SignInDevice | undefined): Omit<SessionStartMeta, "tokenVersion"> {
  const app = device?.app === true;
  return { longLived: app, deviceLabel: deviceLabel(device?.userAgent, app) };
}

export interface AuthUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  tenantId: string;
  // Impersonation claims. Populated only when AuthService.impersonate
  // minted this session; absent for normal logins and refreshes.
  impersonatedBy?: string;
  impersonationId?: string;
  impersonatedTenantId?: string;
}

/** Whether a Prisma unique-constraint error (P2002) is about this column. */
function targetIncludes(e: any, column: string): boolean {
  const target = e?.meta?.target;
  if (Array.isArray(target)) return target.includes(column);
  // Postgres reports the index name ("tenants_slug_key") on some paths.
  return typeof target === "string" ? target.includes(column) : true;
}

/** A sign-in with a wrong password, or with an address that has no account. */
export const INVALID_CREDENTIALS = t("auth.error.invalidCredentials");

/**
 * Signup with an address that already has an account, maybe as part of
 * another salon's team: the email is unique across KiraRoom (S11).
 */
export const EMAIL_ALREADY_REGISTERED = t("auth.error.emailAlreadyRegistered");

/** Machine-readable code with EMAIL_ALREADY_REGISTERED, for the form's links. */
export const EMAIL_ALREADY_REGISTERED_CODE = "EMAIL_ALREADY_REGISTERED";

function emailAlreadyRegistered(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    message: EMAIL_ALREADY_REGISTERED,
    code: EMAIL_ALREADY_REGISTERED_CODE,
  });
}

// Kept exported from here for the callers and specs that import it.
export { hashVerificationToken, failedAttemptUpdate, lockedMessage };

/**
 * A bcrypt hash with the configured cost, for a sign-in with an unknown
 * address: comparing against it takes as long as a real wrong password.
 */
let timingHashPromise: Promise<string> | null = null;
function timingHash(): Promise<string> {
  timingHashPromise ??= hashPassword(randomBytes(16).toString("hex"));
  return timingHashPromise;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly auditLog: AuditLogService,
    private readonly events: ProductEventsService,
    private readonly email: EmailService,
    private readonly sessions: AuthSessionsService,
    private readonly twoFactor: TwoFactorService,
    // The platform owner's per-address lockout (C12). Optional so the specs
    // that build this service by hand keep working; Nest always injects it.
    @Optional() private readonly limits?: AuthRateLimitsService,
  ) {}

  async register(
    registerDto: RegisterDto,
    context: { ip?: string | null; userAgent?: string | null } = {},
  ): Promise<{ user: AuthUser; tokens: TokenResponse }> {
    // The DTO lower-cases the email; older rows may still have capitals
    // (the lower-casing migration leaves case-insensitive duplicates as
    // they were), so the check ignores case.
    const email = normalizeEmail(registerDto.email);
    const salonName = registerDto.salonName.trim();
    const existingUser = await this.prisma.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      select: { id: true },
    });

    if (existingUser) {
      throw emailAlreadyRegistered();
    }
    // Only a language the panel has (es, en); anything else is Spanish.
    const language = registerDto.language === "en" ? "en" : "es";
    const phone = registerDto.phone?.trim() || null;

    // Tenant+owner creation goes through the SaaS helpers so the three
    // creation paths (signup form / SaaS-admin createTenant / invite
    // acceptance) stay in lockstep. Single source of truth for trial
    // length + bcrypt cost lives in saas.constants.ts.
    //
    // Two salons may share a name, so a name that is taken no longer stops
    // the signup ("Salon name already exists"): the salon gets the next free
    // address, "peluqueria-lucia-2". A signup that loses the race for that
    // address to another one at the same moment takes the next.

    // Parse ownerName into firstName and lastName (RegisterDto uses a
    // single ownerName field; CreateTenantDto uses ownerFirstName +
    // ownerLastName. auth.service.register handles the marketing-form path.)
    const nameParts = registerDto.ownerName.trim().split(/\s+/);
    const firstName = nameParts[0] || "";
    const lastName = nameParts.slice(1).join(" ") || "";

    // D4: the address the owner chose on the form, when she changed it.
    const chosenSlug = registerDto.slug?.trim() ? normalizeWebAddress(registerDto.slug) : null;
    if (chosenSlug) {
      const problem = webAddressShapeProblem(chosenSlug) ?? ((await webAddressTaken(this.prisma, chosenSlug)) ? "taken" : null);
      if (problem) {
        throw new BadRequestException({ statusCode: 400, code: WEB_ADDRESS_UNAVAILABLE_CODE, message: WEB_ADDRESS_MESSAGES[problem] });
      }
    }

    // Where she came from, and the salon that recommends KiraRoom to her when
    // the link carries its code. An unknown code is simply not a referral.
    const referralCode = normalizeReferralCode(registerDto.referralCode);
    const referrer = referralCode
      ? await this.prisma.tenant.findFirst({ where: { referralCode, ...REFERRER_WHERE }, select: { id: true } })
      : null;
    const origin = {
      ...signupOrigin(
        {
          source: registerDto.utmSource,
          medium: registerDto.utmMedium,
          campaign: registerDto.utmCampaign,
          heardFrom: registerDto.heardFrom,
        },
        { referred: !!referrer },
      ),
      referredByTenantId: referrer?.id ?? null,
    };

    const lostRace = new Set<string>();
    let created: Awaited<ReturnType<typeof createTenantWithOwner>> | undefined;
    for (let attempt = 0; !created; attempt++) {
      const slug = chosenSlug ?? (await availableTenantSlug(this.prisma, salonName, lostRace));
      try {
        created = await createTenantWithOwner(this.prisma, {
          name: salonName,
          slug,
          plan: "esencial",
          // The form asks for it (required): it is the salon's phone, which
          // the public page, reminders and invoices show and the "datos del
          // salón" checklist step looks for. It used to be dropped.
          phone,
          // The panel speaks Spanish and English; the owner's choice is the
          // salon's language and hers.
          language,
          ownerLanguage: language,
          ownerEmail: email,
          ownerPassword: registerDto.password,
          ownerFirstName: firstName,
          ownerLastName: lastName,
          // The browser's zone at sign-up, when it is one a salon can be in: a
          // salon signing up from Las Palmas starts on Canary time instead of
          // Madrid's. Onboarding's address step corrects the rest.
          timezone: isKnownSalonTimezone(registerDto.timezone) ? registerDto.timezone : undefined,
          // The country that zone is in, when a pack has it: it decides the
          // salon's currency. No zone, or one of no country we are in: the
          // default country.
          country: countryOfTimezone(registerDto.timezone) ?? undefined,
          // The terms (with the art. 28 processing agreement) and the privacy
          // policy, accepted on the form: recorded with the salon, atomically.
          legalAcceptance: { termsVersion: TERMS_VERSION, ip: context.ip ?? null, source: "signup" },
          origin,
        });
      } catch (e: any) {
        if (e?.code !== "P2002") throw e;
        // The owner's email, registered by a signup a moment ago.
        const target = e?.meta?.target;
        if (Array.isArray(target) ? target.includes("email") : String(target ?? "").includes("email")) {
          throw emailAlreadyRegistered();
        }
        if (!targetIncludes(e, "slug")) throw e;
        if (chosenSlug) {
          throw new ConflictException({ statusCode: 409, code: WEB_ADDRESS_UNAVAILABLE_CODE, message: WEB_ADDRESS_MESSAGES.taken });
        }
        if (attempt >= 4) throw new ConflictException(TENANT_SLUG_UNAVAILABLE);
        lostRace.add(slug);
      }
    }
    const { tenant: createdTenant, user } = created;

    // Funnel entry point: everything else in the activation funnel is
    // measured relative to this event.
    this.events.record(PRODUCT_EVENTS.TENANT_SIGNED_UP, createdTenant.id, {
      language,
      channel: signupChannel(origin),
    });

    // Welcome email with the verification link folded in (A3 + A4).
    // Registration used to send nothing: the first email a new salon ever
    // got was the trial-expiry warning on day 11, so a signup that did not
    // come back the next day received no nudge at all. The email columns for
    // verification already existed in the schema and the flow was never
    // built, so the token is minted here.
    //
    // Never blocks the signup: a bounced address or an unconfigured mail
    // provider must not stop a salon from getting into the product.
    void this.sendActivationEmail({
      userId: user.id,
      email: user.email,
      tenantName: salonName,
      ownerName: firstName || null,
    }).catch((err: Error) => {
      this.logger.warn(`welcome email not sent: ${err.message}`);
    });

    // Signing up is the first access: the console said "Nunca" of whoever
    // had been in since that day.
    await this.touchLastAccess(user.id, null);

    // A browser session, named after the device in «Tus dispositivos».
    const tokens = await this.generateTokens(
      user.id,
      user.email,
      user.role,
      createdTenant.id,
      undefined,
      undefined,
      { start: sessionStartFor({ userAgent: context.userAgent ?? undefined }) },
    );

    return {
      user: {
        id: user.id,
        email: user.email,
        firstName,
        lastName,
        role: user.role,
        tenantId: createdTenant.id,
      },
      tokens,
    };
  }

  /** A new verification link for this user (email-verification-token.ts). */
  private mintEmailVerificationToken(userId: string): Promise<{ token: string; expiresAt: Date }> {
    return mintEmailVerificationToken(this.prisma, userId);
  }

  private frontendUrl(): string {
    return (process.env.FRONTEND_URL || "http://localhost:3000").replace(/\/$/, "");
  }

  private async sendActivationEmail(args: {
    userId: string;
    email: string;
    tenantName: string;
    ownerName: string | null;
  }): Promise<void> {
    const { token } = await this.mintEmailVerificationToken(args.userId);
    const frontendUrl = this.frontendUrl();

    await this.email.sendWelcome({
      to: args.email,
      tenantName: args.tenantName,
      ownerName: args.ownerName,
      dashboardUrl: `${frontendUrl}/dashboard`,
      verifyUrl: `${frontendUrl}/verify-email?token=${token}`,
    });
  }

  /**
   * D3: whether the panel must ask this user to accept the current terms.
   * Only an owner is asked (not support signed in as the salon), and only
   * while the salon has no acceptance of TERMS_VERSION: salons from before
   * acceptances were recorded, and all of them again when the version moves.
   */
  async termsStatus(user: {
    id: string;
    role: string;
    impersonatedBy?: string;
  }): Promise<{ required: boolean; version: string; lastUpdated: string }> {
    const answer = (required: boolean) => ({ required, version: TERMS_VERSION, lastUpdated: TERMS_LAST_UPDATED_LABEL });
    if (user.role !== "owner" || user.impersonatedBy) return answer(false);
    const row = await this.prisma.user.findUnique({ where: { id: user.id }, select: { tenantId: true } });
    if (!row) return answer(false);
    const accepted = await this.prisma.legalAcceptance.count({
      where: { tenantId: row.tenantId, termsVersion: TERMS_VERSION },
    });
    return answer(accepted === 0);
  }

  /** D3: records the owner's acceptance of the current terms. Once per version. */
  async acceptCurrentTerms(userId: string, ip: string | null): Promise<{ accepted: true; version: string }> {
    const row = await this.prisma.user.findUnique({ where: { id: userId }, select: { tenantId: true, role: true } });
    if (!row || row.role !== "owner") {
      throw new ForbiddenException(t("auth.error.onlyOwnerAcceptsTerms"));
    }
    // One at a time per salon: accepted twice at once (a double press, two
    // tabs), each found none yet and left its own record.
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`terms:${row.tenantId}`}))`;
      const already = await tx.legalAcceptance.count({
        where: { tenantId: row.tenantId, termsVersion: TERMS_VERSION },
      });
      if (already > 0) return;
      await tx.legalAcceptance.create({
        data: {
          tenantId: row.tenantId,
          acceptedByUserId: userId,
          termsVersion: TERMS_VERSION,
          ip,
          source: "login_prompt",
        },
      });
    });
    return { accepted: true, version: TERMS_VERSION };
  }

  /**
   * Whether the signed-in user's email is confirmed (for the panel's notice),
   * and whether the salon has an owner with a confirmed email: until it has,
   * campaigns, mass sends and Stripe are blocked (D1, VerifiedOwnerEmailGuard).
   */
  async emailVerificationStatus(
    userId: string,
  ): Promise<{ verified: boolean; email: string | null; salonVerified: boolean }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isEmailVerified: true, email: true, tenantId: true },
    });
    const salonVerified = user ? await tenantOwnerEmailVerified(this.prisma, user.tenantId) : false;
    return { verified: Boolean(user?.isEmailVerified), email: user?.email ?? null, salonVerified };
  }

  /**
   * POST /auth/resend-verification: a new link for the signed-in user (the
   * controller limits how often). The old link stops working, since only
   * one token is kept. Already confirmed: nothing is sent.
   */
  async resendVerificationEmail(userId: string): Promise<{ sent: boolean; alreadyVerified: boolean }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        isEmailVerified: true,
        isActive: true,
        tenant: { select: { name: true } },
      },
    });
    if (!user || !user.isActive) throw new NotFoundException();
    if (user.isEmailVerified) return { sent: false, alreadyVerified: true };

    const { token, expiresAt } = await this.mintEmailVerificationToken(user.id);
    const result = await this.email.sendEmailVerification({
      to: user.email,
      tenantName: user.tenant?.name ?? "KiraRoom",
      ownerName: user.firstName || null,
      verifyUrl: `${this.frontendUrl()}/verify-email?token=${token}`,
      expiresAt,
    });
    if (!result?.success) {
      this.logger.warn(`verification email not sent: ${result?.error ?? "unknown"}`);
      return { sent: false, alreadyVerified: false };
    }
    return { sent: true, alreadyVerified: false };
  }

  /**
   * Confirms an email address from the link in the welcome email.
   *
   * Returns a boolean rather than throwing on a bad token: the caller is a
   * public endpoint, and telling an anonymous caller whether a token exists
   * is free information about who signed up.
   *
   * The link's token is looked up by its sha256. Links sent before tokens
   * were hashed stored the token itself; they are still matched as they are
   * until they expire (48 hours after they were sent), so nobody's welcome
   * link breaks on the deploy. After that window the plain-token branch
   * matches nothing new and can be removed.
   */
  async verifyEmail(token: string): Promise<boolean> {
    if (!token || token.length < 32 || token.length > 128) return false;

    const user = await this.prisma.user.findFirst({
      where: {
        emailVerificationToken: { in: [hashVerificationToken(token), token] },
        emailVerificationExpires: { gt: new Date() },
      },
      select: { id: true },
    });
    if (!user) return false;

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        isEmailVerified: true,
        emailVerificationToken: null,
        emailVerificationExpires: null,
      },
    });
    return true;
  }

  /**
   * The account a sign-in names. Emails are stored lower-case (the DTO
   * normalises them and a migration lower-cased the old rows), so an exact
   * match is the rule. The migration left alone the rows whose lower-case
   * form would collide with another account's; those are found ignoring
   * case, and when there are several the password decides which it is.
   */
  private async loginCandidates(email: string) {
    const exact = await this.prisma.user.findUnique({
      where: { email },
      include: { professional: true, tenant: { select: { deletedAt: true, blockedAt: true } } },
    });
    if (exact) return [exact];
    return (
      (await this.prisma.user.findMany({
        where: { email: { equals: email, mode: "insensitive" } },
        include: { professional: true, tenant: { select: { deletedAt: true, blockedAt: true } } },
        orderBy: { lastLoginAt: { sort: "desc", nulls: "last" } },
        take: 5,
      })) ?? []
    );
  }

  async login(
    loginDto: LoginDto,
    context: { ip?: string | null; userAgent?: string | null } = {},
  ): Promise<{ user: AuthUser; tokens: TokenResponse } | TwoFactorChallenge> {
    const device: SignInDevice = { userAgent: context.userAgent, app: loginDto.app === true };
    const email = normalizeEmail(loginDto.email);
    const candidates = await this.loginCandidates(email);

    // The password is checked before anything about the account is said
    // (deactivated, locked): with a wrong password the answer is the same as
    // for an address with no account, so a stranger learns nothing.
    let user = candidates[0];
    let isPasswordValid = false;
    for (const candidate of candidates) {
      if (await bcrypt.compare(loginDto.password ?? "", candidate.passwordHash)) {
        user = candidate;
        isPasswordValid = true;
        break;
      }
    }

    if (user) {
      const now = new Date();
      // SEC-8: the lockout is honoured (it used to be written and never
      // read). A lock still running stops even the right password, below.
      const accountLocked = Boolean(user.lockedUntil && user.lockedUntil > now);
      // C12: wrong passwords lock the address they come from, not the account
      // (audit 2026-11-06: for every role, not only the platform owner), so a
      // stranger who knows the email cannot shut the owner out. (Wrong 2FA
      // codes, which need the password, still count towards the account's lock.)
      const perAddress = Boolean(this.limits);
      const addressLocked = perAddress ? await this.limits!.platformOwnerLockedFrom(user.id, context.ip) : false;
      const lockRunning = accountLocked || addressLocked;

      if (!isPasswordValid) {
        if (perAddress) {
          if (!addressLocked && user.isActive) {
            await this.limits!.platformOwnerFailedFrom(user.id, context.ip);
            // Salons also count towards a high account-wide cap: guessing
            // from many addresses at once. The console's owner has none.
            if (user.role !== UserRole.saas_owner && !accountLocked) {
              await this.prisma.user.update({
                where: { id: user.id },
                data: failedAttemptUpdate(user, now.getTime(), ACCOUNT_LOCK_ATTEMPTS),
              });
            }
          }
          throw new UnauthorizedException(INVALID_CREDENTIALS);
        }
        // A locked or deactivated account does not count more failures: a
        // caller cannot extend a lock by guessing on during it.
        if (!lockRunning && user.isActive) {
          // A lock that has run out starts the count again (S10): the next
          // wrong password used to lock the account straight away, since the
          // attempts stayed at 5 after the 30 minutes.
          await this.prisma.user.update({
            where: { id: user.id },
            data: failedAttemptUpdate(user, now.getTime()),
          });
        }
        throw new UnauthorizedException(INVALID_CREDENTIALS);
      }

      // The password is right: now the account's state can be told.
      // A salon deleted from the platform console: nobody in it signs in.
      if (user.tenant?.deletedAt && user.role !== UserRole.saas_owner) {
        throw new UnauthorizedException(SALON_DELETED_MESSAGE);
      }
      // Blocked from the console (audit 8 D4): nobody signs in.
      if (user.tenant?.blockedAt && user.role !== UserRole.saas_owner) {
        throw new UnauthorizedException(SALON_BLOCKED_MESSAGE);
      }
      if (!user.isActive) {
        throw new UnauthorizedException(t("auth.error.accountDisabled"));
      }
      if (accountLocked) {
        throw new UnauthorizedException(lockedMessage(user.lockedUntil!));
      }
      if (addressLocked) {
        throw new UnauthorizedException(t("auth.error.addressLocked"));
      }
      if (perAddress) await this.limits!.platformOwnerSignedInFrom(user.id, context.ip);

      // Two-step sign-in: the password was right, now the code. The failed
      // attempts are not reset here, so someone who has the password cannot
      // alternate it with code guesses: wrong codes count towards the same
      // lockout (see completeTwoFactorLogin).
      if (user.twoFactorEnabled) {
        return {
          twoFactorRequired: true,
          challenge: this.jwtService.sign(
            // `app`: the code step finishes the installed app's sign-in, so
            // its session is the long one too.
            { sub: user.id, purpose: "2fa-login", ...(device.app ? { app: true } : {}) },
            { audience: TWO_FACTOR_AUDIENCE, expiresIn: TWO_FACTOR_CHALLENGE_SECONDS },
          ),
        };
      }

      // Reset login attempts on successful login
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          loginAttempts: 0,
          lockedUntil: null,
          lastLoginAt: new Date(),
        },
      });

      // Generate tokens
      const tokens = await this.generateTokens(
        user.id,
        user.email,
        user.role,
        user.tenantId,
        user.professional?.id,
        undefined,
        { start: sessionStartFor(device) },
      );

      return {
        user: {
          id: user.id,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          role: user.role,
          tenantId: user.tenantId,
        },
        tokens,
      };
    }

    // Clients have no accounts: the salon's site has no sign-in any more and
    // nothing signs a client in, whatever password her record may still
    // hold from before. (Their data stays; only the sign-in went.)
    // Same time as a wrong password, so the answer does not say whether the
    // address has an account.
    await bcrypt.compare(loginDto.password ?? "", await timingHash());
    throw new UnauthorizedException(INVALID_CREDENTIALS);
  }

  /**
   * Renews a session from its refresh token. `expect.supportTenantId` is set
   * when the refresh comes from a support session's own cookie (C10): the
   * token must then be that salon's support session, and a token from the
   * normal cookie must not be one, so the two never stand in for each other.
   */
  async refreshToken(
    refreshToken: string,
    expect: { supportTenantId?: string } = {},
  ): Promise<TokenResponse> {
    try {
      const payload = this.jwtService.verify(refreshToken, {
        secret: process.env.JWT_REFRESH_SECRET,
      });
      // Only a refresh token renews a session (C11).
      if (!isRefreshTokenPayload(payload)) throw new UnauthorizedException("Invalid refresh token");

      if (payload.role === "client") {
        // Client sessions from before client accounts were removed end here.
        throw new UnauthorizedException("Invalid refresh token");
      } else {
        // Find user by id
        const user = await this.prisma.user.findUnique({
          where: { id: payload.sub },
          include: { professional: true },
        });

        // A token minted before a logout or password change carries an
        // older tv and stops refreshing.
        if (!user || !user.isActive || (payload.tv ?? 0) !== user.tokenVersion) {
          throw new UnauthorizedException("Invalid refresh token");
        }

        // A support session carries its claims forward, so the banner stays
        // and its audit rows keep naming the platform owner; but only until
        // its cap, and only while the platform owner's own sessions stand
        // (C2, C13). One from before the cap existed ends here.
        const support = payload.impersonatedBy ? supportClaims(payload) : null;
        if (payload.impersonatedBy && !support) throw new UnauthorizedException("Invalid refresh token");
        if (Boolean(expect.supportTenantId) !== Boolean(support)) {
          throw new UnauthorizedException("Invalid refresh token");
        }
        if (support) {
          if (support.impersonatedTenantId !== expect.supportTenantId) {
            throw new UnauthorizedException("Invalid refresh token");
          }
          await this.assertImpersonatorLive(support);
        } else {
          await this.touchLastAccess(user.id, user.lastLoginAt);
        }

        return this.generateTokens(
          user.id,
          user.email,
          user.role,
          user.tenantId,
          user.professional?.id,
          support ?? undefined,
          await this.continueSession(
            payload,
            support ? new Date(support.impersonationEndsAt * 1000) : undefined,
          ),
        );
      }
    } catch {
      throw new UnauthorizedException("Invalid refresh token");
    }
  }

  /**
   * "Último acceso" follows the sessions that stay open too: with 60 days of
   * session, a salon in every day read as gone for weeks (round 5, 7). Once
   * an hour at most, and never in the way of the session itself. A support
   * session is not the salon coming in.
   */
  private async touchLastAccess(userId: string, last: Date | null | undefined): Promise<void> {
    const now = new Date();
    if (last && now.getTime() - last.getTime() < 60 * 60 * 1000) return;
    try {
      await this.prisma.user.update({ where: { id: userId }, data: { lastLoginAt: now } });
    } catch (err) {
      this.logger.warn(`last access of ${userId} not saved: ${(err as Error).message}`);
    }
  }

  /**
   * A support session stands while it is within its cap and the platform
   * owner who opened it is still an active saas_owner with the same session
   * version (logout everywhere and a password change raise it).
   */
  private async assertImpersonatorLive(support: SupportSessionClaims): Promise<void> {
    if (support.impersonationEndsAt * 1000 <= Date.now()) {
      throw new UnauthorizedException("La sesión de soporte ha terminado.");
    }
    // D2: the owner turned support access off: the session is over.
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: support.impersonatedTenantId },
      select: { allowSupportAccess: true },
    });
    if (!supportAccessAllowed(tenant)) {
      throw new UnauthorizedException("La sesión de soporte ha terminado.");
    }
    const impersonator = await this.prisma.user.findUnique({
      where: { id: support.impersonatedBy },
      select: { role: true, isActive: true, tokenVersion: true },
    });
    if (
      !impersonator ||
      !impersonator.isActive ||
      impersonator.role !== UserRole.saas_owner ||
      impersonator.tokenVersion !== support.impersonatorTv
    ) {
      throw new UnauthorizedException("La sesión de soporte ha terminado.");
    }
  }

  /**
   * Rotates the session a refresh token belongs to. A token issued before
   * sessions existed has no sid: it starts one, so the browsers signed in at
   * deploy time move to the cookie on their next refresh.
   */
  private async continueSession(
    payload: { sid?: string; jti?: string },
    endsAt?: Date,
  ): Promise<SessionOptions> {
    if (!payload.sid || !payload.jti) return {};
    const now = Date.now();
    const capped = (seconds: number) => {
      const expiry = new Date(now + seconds * 1000);
      return endsAt && endsAt < expiry ? endsAt : expiry;
    };
    // A browser's session moves its end to 7 days from now; the installed
    // app's to 60 (sliding): the row says which it is.
    const outcome = await this.sessions.rotate(
      payload.sid,
      payload.jti,
      capped(browserRefreshSeconds()),
      new Date(now),
      endsAt ? undefined : capped(appRefreshSeconds()),
    );
    return outcome.kind === "rotated"
      ? { session: { sid: payload.sid, jti: outcome.jti, longLived: outcome.longLived === true && !endsAt } }
      : { accessOnly: true, sid: payload.sid };
  }

  /**
   * Ends every session of this account. It used to update the user with an
   * empty change -- revoking nothing, so a stolen token stayed valid until
   * it expired -- and failed outright for a client, whose id is not a user.
   * Bumping tokenVersion makes every token issued so far (access and
   * refresh, on every device) stop working.
   */
  /**
   * The second step of a sign-in with two-step verification: the challenge
   * from login plus a code from the app or a recovery code. Wrong codes count
   * as failed attempts, with the password's lockout (5, then 30 minutes).
   */
  async completeTwoFactorLogin(
    challenge: string,
    code: string,
    context: { userAgent?: string | null } = {},
  ): Promise<{ user: AuthUser; tokens: TokenResponse }> {
    let payload: { sub?: string; purpose?: string; app?: boolean };
    try {
      payload = this.jwtService.verify(challenge ?? "", { audience: TWO_FACTOR_AUDIENCE });
    } catch {
      throw new UnauthorizedException(t("auth.twoFactor.challengeExpired"));
    }
    if (payload.purpose !== "2fa-login" || !payload.sub) {
      throw new UnauthorizedException(t("auth.twoFactor.retypePassword"));
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { professional: true },
    });
    if (!user || !user.isActive || !user.twoFactorEnabled) {
      throw new UnauthorizedException(t("auth.twoFactor.retypePassword"));
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new UnauthorizedException(lockedMessage(user.lockedUntil));
    }

    if (!(await this.twoFactor.verifyForLogin(user.id, code))) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          ...failedAttemptUpdate(user),
        },
      });
      throw new UnauthorizedException(t("auth.twoFactor.codeWrong"));
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { loginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
    });
    const tokens = await this.generateTokens(
      user.id,
      user.email,
      user.role,
      user.tenantId,
      user.professional?.id,
      undefined,
      { start: sessionStartFor({ userAgent: context.userAgent, app: payload.app === true }) },
    );
    return {
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role,
        tenantId: user.tenantId,
      },
      tokens,
    };
  }

  async logout(id: string, role?: string): Promise<void> {
    return this.logoutEverywhere(id, role);
  }

  /**
   * Ends the session of the browser that holds this refresh token (its
   * cookie), leaving the account's other devices signed in. Its access
   * token, already removed from the page, expires within minutes.
   */
  /** Whether this refresh token's session is the installed app's (long) one. */
  async isAppSession(refreshToken: string | undefined): Promise<boolean> {
    if (!refreshToken) return false;
    try {
      const payload = this.jwtService.verify(refreshToken, { secret: process.env.JWT_REFRESH_SECRET });
      return payload?.sid ? await this.sessions.isLongLived(payload.sid) : false;
    } catch {
      return false;
    }
  }

  async endSession(refreshToken: string | undefined): Promise<{ longLived: boolean } | null> {
    if (!refreshToken) return null;
    try {
      const payload = this.jwtService.verify(refreshToken, { secret: process.env.JWT_REFRESH_SECRET });
      if (!payload?.sid) return null;
      // What the next session of this device keeps (renewSession): the
      // installed app stays the installed app after a new password.
      const longLived = await this.sessions.isLongLived(payload.sid);
      await this.sessions.revoke(payload.sid);
      // That browser's appointment notices stop with it (src/push).
      await forgetPushForSession(this.prisma as any, payload.sid);
      return { longLived };
    } catch {
      // An expired or forged token has no session worth ending.
      return null;
    }
  }

  /**
   * "Salir del modo soporte": ends this support session (its refresh cookie's
   * session) and records the end next to the start (audit 8, C4). The row is
   * written on the support session's own request, so AuditLogService names
   * the platform owner as the actor.
   */
  /** D2's email to the owner; a failure is logged, never thrown. */
  private async notifySupportSessionStarted(data: {
    to: string;
    tenantName: string;
    supportName: string;
    startedAt: Date;
    endsAt: Date;
    reason: string;
    timeZone?: string | null;
  }): Promise<void> {
    try {
      const result = await this.email.sendSupportSessionStarted({
        ...data,
        timeZone: data.timeZone || undefined,
        settingsUrl: `${appBaseUrl()}${SUPPORT_ACCESS_SETTINGS_PATH}`,
      });
      if (result && !result.success && !result.skipped) {
        this.logger.warn(`Support session email not sent: ${result.error ?? "unknown error"}`);
      }
    } catch (err) {
      this.logger.error(`Support session email failed: ${(err as Error).message}`);
    }
  }

  async endSupportSession(
    refreshToken: string | undefined,
    user: { id: string; role: string; impersonatedTenantId?: string; impersonationId?: string },
  ): Promise<void> {
    await this.endSession(refreshToken);
    try {
      await this.auditLog.record("saas.impersonate.end", {
        actorId: user.id,
        actorRole: user.role as UserRole,
        tenantId: user.impersonatedTenantId,
        metadata: { impersonationId: user.impersonationId ?? null, endedBy: "exit" },
      });
    } catch (err) {
      this.logger.error(`Audit log of the end of support session ${user.impersonationId} failed: ${(err as Error).message}`);
    }
  }

  /**
   * A panel user (owner, admin or professional) changing their own
   * password. There was no way to: a professional kept the first password
   * the owner chose and handed over.
   *
   * It takes the current password, so a borrowed session is not enough to
   * lock the owner of the account out; wrong guesses count towards the
   * sign-in lockout. Every session ends (tokenVersion), as with a reset, and
   * this browser gets a new one, so the person changing it stays signed in.
   */
  async changeOwnPassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    device?: SignInDevice,
  ): Promise<{ user: AuthUser; tokens: TokenResponse }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { professional: { select: { id: true } } },
    });
    if (!user || !user.isActive) throw new UnauthorizedException();
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new BadRequestException(lockedMessage(user.lockedUntil));
    }
    if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          ...failedAttemptUpdate(user),
        },
      });
      // 400, not 401: the panel treats a 401 as an expired session and signs
      // out, which would punish a typo.
      throw new BadRequestException(t("auth.error.currentPasswordWrong"));
    }
    if (currentPassword === newPassword) {
      throw new BadRequestException(t("auth.error.newPasswordSame"));
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: await bcrypt.hash(newPassword, Number(process.env.BCRYPT_ROUNDS) || 12),
        // A reset link asked for before stops working: it would undo this.
        passwordResetToken: null,
        passwordResetExpires: null,
        tokenVersion: { increment: 1 },
        loginAttempts: 0,
        lockedUntil: null,
      },
    });
    // The other sessions' live sockets close now; this browser reconnects
    // with the tokens below.
    sessionRevocations.revoke({ userId: user.id });
    tellPasswordChanged(this.email, user, "self", this.logger);
    return this.sessionAfterSignInChange(user.id, device);
  }

  /**
   * A new session for the browser that just changed how the account signs in
   * (its password, two-step verification). The caller has already raised
   * tokenVersion, which ended every session, this browser's included; this
   * one goes on with the tokens answered here.
   */
  async sessionAfterSignInChange(
    userId: string,
    device?: SignInDevice,
  ): Promise<{ user: AuthUser; tokens: TokenResponse }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { professional: { select: { id: true } } },
    });
    if (!user || !user.isActive) throw new UnauthorizedException();
    const tokens = await this.generateTokens(
      user.id,
      user.email,
      user.role,
      user.tenantId,
      user.professional?.id,
      undefined,
      device ? { start: sessionStartFor(device) } : {},
    );
    return {
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role,
        tenantId: user.tenantId,
      },
      tokens,
    };
  }

  async logoutEverywhere(id: string, role?: string): Promise<void> {
    if (role === "client") {
      await this.prisma.client.update({ where: { id }, data: { tokenVersion: { increment: 1 } } });
      sessionRevocations.revoke({ clientId: id });
      return;
    }
    await this.prisma.user.update({ where: { id }, data: { tokenVersion: { increment: 1 } } });
    sessionRevocations.revoke({ userId: id });
  }

  /**
   * Exchange a SaaS-owner-issued impersonation token for a real session
   * as the tenant owner. Writes an AuditLog row so the impersonation is
   * forever attributable.
   *
   * One-shot semantics: the token's `jti` is atomically inserted into
   * `used_impersonation_tokens`. Any subsequent consume with the same
   * `jti` is rejected with 401.
   *
   * Ordering: validate first, consume last. A failed validation (tenant
   * soft-deleted, owner deactivated) MUST NOT burn the jti — otherwise
   * a flaky mid-call network error would render the token unplayable
   * with no path to retry.
   */
  async impersonate(
    token: string,
    expectedAudience: string,
  ): Promise<{ user: AuthUser; tokens: TokenResponse; support: { tenantId: string; endsAt: string } }> {
    if (!token) {
      throw new UnauthorizedException("Missing impersonation token");
    }

    let payload: any;
    try {
      payload = this.jwtService.verify(token, { ignoreExpiration: false });
    } catch {
      throw new UnauthorizedException("Invalid or expired impersonation token");
    }

    if (
      payload?.aud !== expectedAudience ||
      !payload?.impersonate?.tenantId ||
      !payload?.impersonate?.ownerId ||
      !payload?.jti
    ) {
      throw new UnauthorizedException("Invalid impersonation token payload");
    }

    const { tenantId, ownerId } = payload.impersonate;
    const jti: string = payload.jti;
    // C17: the reason is the one the platform owner typed in the console,
    // signed into the token; nothing the browser sends at redeem replaces it.
    const reason = supportReasonProblem(payload.impersonate.reason) ? null : String(payload.impersonate.reason).trim();
    if (!reason) {
      throw new UnauthorizedException("Invalid impersonation token payload");
    }

    // C13: the platform owner who asked for the token must still be one, with
    // the same session version (logout everywhere and a password change end
    // the console's sessions, and so the way into a salon too).
    const impersonator = await this.prisma.user.findUnique({
      where: { id: String(payload.sub) },
      select: { id: true, role: true, isActive: true, tokenVersion: true, firstName: true, lastName: true },
    });
    if (
      !impersonator ||
      !impersonator.isActive ||
      impersonator.role !== UserRole.saas_owner ||
      (typeof payload.tv === "number" && payload.tv !== impersonator.tokenVersion)
    ) {
      throw new UnauthorizedException("Invalid impersonation token payload");
    }

    // (1) Validate FIRST. If the target went away since the token was
    // minted, we want to fail-fast without burning the one-shot jti so
    // the SaaS owner can re-launch and try again.
    const tenant = await getActiveTenant(this.prisma, tenantId);
    // D2: the owner may have turned support access off since the launch.
    if (!supportAccessAllowed(tenant)) throw supportAccessOffException();

    const owner = await this.prisma.user.findFirst({
      where: { id: ownerId, tenantId, role: "owner" },
      include: { professional: true },
    });
    if (!owner || !owner.isActive) {
      throw new UnauthorizedException(
        "Target tenant owner is not available for impersonation",
      );
    }

    // (2) Atomic consume + audit. The PK on used_impersonation_tokens.jti
    // means a duplicate insert raises P2002 → 401 (replay protection).
    // Wrapping in $transaction ensures either both rows commit or neither
    // does — an audit_log row without a consumed token, or vice versa,
    // would be a forensic inconsistency. AuditLogService.record() takes
    // the same transaction client so the shape stays canonical with the
    // rest of the platform.
    // C2: a support session lasts at most this long, refreshes included.
    const endsAt = Math.floor(Date.now() / 1000) + SUPPORT_SESSION_MAX_SECONDS;
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.usedImpersonationToken.create({
          data: {
            jti,
            tenantId,
            consumedBy: payload.sub as string,
          },
        });
        await this.auditLog.record(
          "saas.impersonate",
          {
            actorId: payload.sub as string,
            actorRole: UserRole.saas_owner,
            tenantId,
            // The owner's id, not her email (C15): the row is kept, and
            // personal data in it would outlive the salon's anonymisation.
            metadata: {
              reason,
              targetOwnerId: owner.id,
              impersonationId: jti,
              endsAt: new Date(endsAt * 1000).toISOString(),
            },
          },
          tx,
        );
      });
    } catch (e: any) {
      if (e?.code === "P2002") {
        throw new UnauthorizedException(
          "Impersonation token already consumed — a one-shot token cannot be replayed",
        );
      }
      throw e;
    }

    // D2: the owner hears of every support session, by email, in Spanish.
    // Not awaited past a failure: the session is open either way.
    void this.notifySupportSessionStarted({
      to: owner.email,
      tenantName: tenant.name,
      supportName: `${impersonator.firstName ?? ""} ${impersonator.lastName ?? ""}`.trim() || "Soporte de KiraRoom",
      startedAt: new Date(),
      endsAt: new Date(endsAt * 1000),
      reason,
      timeZone: tenant.timezone,
    });

    // (3) Mint real owner session with impersonation claims baked in so the
    // dashboard can render the persistent "you are being impersonated"
    // banner across refreshes and in-app navigations, and so any
    // future server-side logging can key off `impersonatedBy`.
    const tokens = await this.generateTokens(
      owner.id,
      owner.email,
      owner.role,
      owner.tenantId,
      owner.professional?.id,
      {
        impersonatedBy: impersonator.id,
        impersonationId: jti,
        impersonatedTenantId: tenantId,
        impersonationEndsAt: endsAt,
        impersonatorTv: impersonator.tokenVersion,
      },
      // How the owner's «Tus dispositivos» names it while it lasts.
      { start: { deviceLabel: SUPPORT_DEVICE_LABEL } },
    );

    return {
      user: {
        id: owner.id,
        email: owner.email,
        firstName: owner.firstName,
        lastName: owner.lastName,
        role: owner.role,
        tenantId: owner.tenantId,
      },
      tokens,
      support: { tenantId, endsAt: new Date(endsAt * 1000).toISOString() },
    };
  }

  async getTenant(tenantId: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: TENANT_SETTINGS_SELECT,
    });

    if (!tenant) {
      throw new UnauthorizedException("Tenant not found");
    }

    return tenant;
  }

  async updateTenant(tenantId: string, updateData: any) {
    const data = { ...updateData };
    // The salon's own week, in the list format of a professional's
    // workingHours. The DTO already normalised and validated it
    // (@IsWorkingHours); done again here for callers that skip the DTO. A
    // legacy { open, close } becomes that window every day. It replaces the
    // whole value: the old merge kept the onboarding wizard's day keys next
    // to { open, close }, which nothing reads once the week itself is here.
    if (updateData.openingHours === undefined || updateData.openingHours === null) {
      delete data.openingHours;
    } else {
      const week = normalizeWorkingHours(weekFromOpeningPair(updateData.openingHours));
      const problem = workingHoursProblem(week);
      if (problem) throw new BadRequestException(problem);
      data.openingHours = week;
    }
    const timezone = await this.timezoneForAddressChange(tenantId, updateData);
    if (timezone) data.timezone = timezone;
    const fiscalSettings = await this.fiscalSettingsForAddressChange(tenantId, updateData, data.timezone);
    if (fiscalSettings) data.fiscalSettings = fiscalSettings;
    try {
      // The same shape as GET /auth/tenant, never the whole row (secrets).
      return await this.prisma.tenant.update({
        where: { id: tenantId },
        data,
        select: TENANT_SETTINGS_SELECT,
      });
    } catch (e: any) {
      if (e?.code === "P2002" && targetIncludes(e, "slug")) throw new ConflictException(TENANT_SLUG_TAKEN);
      throw e;
    }
  }

  /**
   * Canary time for a salon whose new address is in the Canary Islands while
   * it is still on Madrid's, the zone every sign-up started on; else null.
   * A zone sent in the same request, or any other zone, is left alone.
   */
  private async timezoneForAddressChange(
    tenantId: string,
    update: { timezone?: string; street?: string; city?: string; postalCode?: string; state?: string },
  ): Promise<string | null> {
    if (update.timezone !== undefined) return null;
    if ([update.street, update.city, update.postalCode, update.state].every((v) => v === undefined)) return null;
    const current = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { timezone: true, street: true, city: true, postalCode: true, state: true, country: true },
    });
    if (!current) return null;
    const suggested = suggestedSalonTimezone(current.timezone, {
      street: update.street ?? current.street,
      city: update.city ?? current.city,
      postalCode: update.postalCode ?? current.postalCode,
      state: update.state ?? current.state,
      country: current.country,
    });
    if (suggested) this.logger.log(`tenant ${tenantId}: address in the Canary Islands, timezone set to ${suggested}`);
    return suggested;
  }

  /**
   * IGIC 7 % for a salon whose new address is in the Canary Islands (or that
   * moved to Canary time), IPSI for Ceuta and Melilla, while it is still on
   * another regime and has issued no invoice yet: its invoices would say
   * 21 % "IVA" otherwise (audit 7 N6). With invoices issued the regime is
   * the owner's to change in Ajustes fiscales; the panel says so
   * (GET /invoices/settings/fiscal territoryTaxRegime). Else null.
   */
  private async fiscalSettingsForAddressChange(
    tenantId: string,
    update: { timezone?: string; street?: string; city?: string; postalCode?: string; state?: string; fiscalSettings?: unknown },
    newTimezone: string | undefined,
  ): Promise<Record<string, unknown> | null> {
    if (update.fiscalSettings !== undefined) return null;
    if ([update.street, update.city, update.postalCode, update.state, newTimezone].every((v) => v === undefined)) return null;
    const current = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { timezone: true, street: true, city: true, postalCode: true, state: true, country: true, fiscalSettings: true },
    });
    if (!current) return null;
    const regime = territoryTaxRegime(
      {
        street: update.street ?? current.street,
        city: update.city ?? current.city,
        postalCode: update.postalCode ?? current.postalCode,
        state: update.state ?? current.state,
        country: current.country,
      },
      newTimezone ?? current.timezone,
    );
    // Only when the territory itself changes: an owner who chose another
    // regime in Ajustes fiscales keeps it when she saves her address again.
    const before = territoryTaxRegime(current, current.timezone);
    if (regime === before) return null;
    const next = fiscalSettingsForTerritory(current.fiscalSettings, regime);
    if (!next) return null;
    const invoices = await this.prisma.invoice.count({ where: { tenantId } });
    if (invoices > 0) {
      this.logger.log(`tenant ${tenantId}: address in an ${regime} territory, but it has invoices: regime left as it is`);
      return null;
    }
    this.logger.log(`tenant ${tenantId}: address in an ${regime} territory, tax regime set to ${regime}`);
    return next;
  }

  private async generateTokens(
    userId: string,
    email: string,
    role: string,
    tenantId: string,
    professionalId?: string,
    extraClaims?: SupportSessionClaims,
    sessionOptions: SessionOptions = {},
  ): Promise<TokenResponse> {
    // The account's session version, so logout and a password change can
    // end every token issued before them (see logout and JwtStrategy).
    const owner =
      role === "client"
        ? await this.prisma.client.findUnique({ where: { id: userId }, select: { tokenVersion: true } })
        : await this.prisma.user.findUnique({ where: { id: userId }, select: { tokenVersion: true } });

    const payload: Record<string, unknown> = {
      sub: userId,
      email,
      role,
      tenantId,
      tv: owner?.tokenVersion ?? 0,
      ...(professionalId && { professionalId }),
      // A support session's claims (impersonation), on its access and
      // refresh tokens alike, so a refresh carries them forward.
      ...(extraClaims ?? {}),
    };

    // Parse expiresIn values. Accepts both seconds ("3600") and
    // stringified durations as the Nest JWT module does: "15m", "1h",
    // "7d", "30s". Defaults: 15m access, 7d refresh (long enough that a
    // legitimate actively-used user never sees a forced re-login).
    let accessTokenExpiresIn = parseJwtDuration(
      process.env.JWT_EXPIRES_IN,
      DEFAULT_ACCESS_TOKEN_SECONDS,
    );
    // The installed app's session lasts longer (session-lifetime.ts); its
    // cookie and its token end together, at the row's expiresAt.
    const longLived = sessionOptions.session
      ? sessionOptions.session.longLived === true
      : sessionOptions.start?.longLived === true && !extraClaims;
    let refreshTokenExpiresIn = refreshSecondsFor(longLived);
    // A support session never outlives its cap (C2): neither token is
    // valid past impersonationEndsAt.
    if (extraClaims) {
      const left = Math.max(1, extraClaims.impersonationEndsAt - Math.floor(Date.now() / 1000));
      accessTokenExpiresIn = Math.min(accessTokenExpiresIn, left);
      refreshTokenExpiresIn = Math.min(refreshTokenExpiresIn, left);
    }

    // The access token names its session (sid), so the devices list can
    // mark "this device" and ending one session closes its live sockets.
    const accessFor = (sid: string | undefined) =>
      this.jwtService.sign(
        { ...payload, typ: ACCESS_TOKEN_TYPE, ...(sid ? { sid } : {}) },
        { expiresIn: accessTokenExpiresIn },
      );

    if (sessionOptions.accessOnly) {
      return { accessToken: accessFor(sessionOptions.sid), expiresIn: accessTokenExpiresIn, tokenType: "Bearer" };
    }

    // A new sign-in starts a session; a refresh continues its own.
    const session =
      sessionOptions.session ??
      (await this.sessions.start(
        { id: userId, type: role === "client" ? "client" : "user" },
        new Date(Date.now() + refreshTokenExpiresIn * 1000),
        {
          longLived,
          deviceLabel: sessionOptions.start?.deviceLabel ?? null,
          tokenVersion: owner?.tokenVersion ?? 0,
        },
      ));
    const accessToken = accessFor(session.sid);

    const refreshToken = this.jwtService.sign(
      { ...payload, typ: REFRESH_TOKEN_TYPE, sid: session.sid, jti: session.jti },
      {
        secret: process.env.JWT_REFRESH_SECRET,
        expiresIn: refreshTokenExpiresIn,
      },
    );

    return {
      accessToken,
      refreshToken,
      refreshExpiresIn: refreshTokenExpiresIn,
      expiresIn: accessTokenExpiresIn,
      tokenType: "Bearer",
    };
  }
}

/**
 * Convert a Nest-compatible JWT duration string to seconds. Accepts:
 *   - plain digits (e.g. "3600") → seconds as-is.
 *   - suffixed strings ("30s", "15m", "1h", "7d") → seconds.
 *   - undefined / blank → fallback default.
 */
