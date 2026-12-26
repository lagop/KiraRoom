import { createHash, randomBytes } from "node:crypto";
import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import type { VoiceKeyPublic } from "@kira/shared";
import { PrismaService } from "../common/prisma/prisma.service";
import { bindActor, bindTenant } from "../common/tenancy/tenant.context";
import { clientText as t } from "../translations/client-texts";
import { VoiceUsageService } from "./voice-usage.service";

const PREFIX = "kvk_";
/** Enough for a phone, a watch and a spare; more is a key forgotten somewhere. */
const MAX_KEYS = 5;
const LAST_USED_STEP_MS = 60_000;

const hashOf = (key: string) => createHash("sha256").update(key).digest("hex");

/**
 * The personal keys of the Siri shortcut. Siri cannot sign in to KiraRoom,
 * so a shortcut carries a key of the person who made it: it opens the one
 * route /voice/siri, as that person, and nothing else.
 */
@Injectable()
export class VoiceKeysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: VoiceUsageService,
  ) {}

  async list(user: { id: string; tenantId: string }): Promise<VoiceKeyPublic[]> {
    const [rows, owner] = await Promise.all([
      this.prisma.voiceKey.findMany({
        where: { userId: user.id, tenantId: user.tenantId, revokedAt: null },
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.user.findUnique({ where: { id: user.id }, select: { tokenVersion: true } }),
    ]);
    return rows.filter((row) => row.tokenVersion === owner?.tokenVersion).map(toPublic);
  }

  /** The key itself is told once, here: only its hash is kept. */
  async create(user: { id: string; tenantId: string }, name: string): Promise<VoiceKeyPublic & { key: string }> {
    if ((await this.usage.access(user.tenantId)) !== "ready") {
      throw new ForbiddenException({ code: "VOICE_NOT_AVAILABLE", message: t("voice.error.notAvailable") });
    }
    const owner = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { tokenVersion: true } });
    if ((await this.list(user)).length >= MAX_KEYS) {
      throw new BadRequestException(t("voice.key.tooMany", { max: MAX_KEYS }));
    }
    const key = PREFIX + randomBytes(24).toString("base64url");
    const row = await this.prisma.voiceKey.create({
      data: {
        tenantId: user.tenantId,
        userId: user.id,
        name: name.trim().slice(0, 60) || t("voice.key.defaultName"),
        keyHash: hashOf(key),
        hint: key.slice(-4),
        tokenVersion: owner.tokenVersion,
      },
    });
    return { ...toPublic(row), key };
  }

  async revoke(user: { id: string; tenantId: string }, id: string): Promise<void> {
    const { count } = await this.prisma.voiceKey.updateMany({
      where: { id, userId: user.id, tenantId: user.tenantId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (count === 0) throw new NotFoundException(t("voice.key.notFound"));
  }

  /** Whose key it is, under the same rules as a session (JwtStrategy); null when it opens nothing. */
  async resolve(key: string): Promise<{ id: string; tenantId: string; role: string } | null> {
    if (!key.startsWith(PREFIX) || key.length > 80) return null;
    const row = await this.prisma.voiceKey.findUnique({
      where: { keyHash: hashOf(key) },
      include: {
        user: {
          select: {
            id: true,
            role: true,
            tenantId: true,
            isActive: true,
            tokenVersion: true,
            tenant: { select: { deletedAt: true, blockedAt: true } },
          },
        },
      },
    });
    const user = row?.user;
    if (!row || !user || row.revokedAt || !user.isActive || !user.tenantId || user.tenantId !== row.tenantId) return null;
    if (user.tokenVersion !== row.tokenVersion || !user.tenant || user.tenant.deletedAt || user.tenant.blockedAt) return null;
    if (!["owner", "admin", "staff"].includes(user.role)) return null;
    if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > LAST_USED_STEP_MS) {
      await this.prisma.voiceKey.updateMany({ where: { id: row.id }, data: { lastUsedAt: new Date() } });
    }
    return { id: user.id, tenantId: user.tenantId, role: user.role };
  }
}

/** Opens /voice/siri with the key of a shortcut, and binds the request to its owner's salon as a session does. */
@Injectable()
export class VoiceKeyGuard implements CanActivate {
  constructor(private readonly keys: VoiceKeysService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const [scheme, key] = String(req.headers?.authorization ?? "").trim().split(/\s+/);
    const user = scheme?.toLowerCase() === "bearer" && key ? await this.keys.resolve(key) : null;
    if (!user) {
      // `reply` is what the shortcut reads out.
      throw new UnauthorizedException({ code: "VOICE_KEY_INVALID", message: t("voice.key.invalid"), reply: t("voice.key.invalid") });
    }
    bindTenant(user.tenantId, user.role);
    bindActor({ userId: user.id, role: user.role });
    req.voiceUser = user;
    return true;
  }
}

function toPublic(row: { id: string; name: string; hint: string; createdAt: Date; lastUsedAt: Date | null }): VoiceKeyPublic {
  return {
    id: row.id,
    name: row.name,
    hint: row.hint,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  };
}
