import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ChatConversation, ChatMessage, IntentHistoryItem, ClientProfile, Tenant } from '@prisma/client';
import { clientText as t } from '../../translations/client-texts';

/** The web chat starts over after this long without a message (audit D19). */
export const WEB_CHAT_SESSION_MINUTES = 30;

@Injectable()
export class ConversationMemoryRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The salon a conversation belongs to: its id, or its exact slug (the
   * salon site and the embed send one or the other). Nothing else.
   *
   * It used to fall back to a salon whose name *contained* the text, then to
   * the first salon in the database, and when there was none it created a
   * sample "Kira Room" salon. The chat endpoint is public, so any visitor
   * sending a wrong or empty salon got another salon's receptionist: its
   * services and prices, bookings in its agenda, and its AI allowance spent.
   */
  private async resolveTenantId(raw: string | undefined): Promise<string> {
    const value = (raw ?? "").trim();
    if (value) {
      const tenant = this.isValidUUID(value)
        ? await this.prisma.tenant.findUnique({ where: { id: value }, select: { id: true } })
        : await this.prisma.tenant.findFirst({ where: { slug: value.toLowerCase() }, select: { id: true } });
      if (tenant) return tenant.id;
    }
    throw new NotFoundException(t("receptionist.error.salonNotFound"));
  }

  /**
   * Create a new chat conversation
   */
  async createConversation(data: Partial<ChatConversation>): Promise<ChatConversation> {
    const tenantId = await this.resolveTenantId(data.tenantId);
    // salonId is the same salon (multi-location salons share the tenant).
    const validSalonId = data.salonId && this.isValidUUID(data.salonId) ? data.salonId : tenantId;

    // ChatConversation.clientId has a FK to Client. The chat widget
    // sends "anonymous" (or any non-UUID) for unauthenticated visitors,
    // and even a valid UUID that doesn't match a Client row will fail
    // the FK. Only attach `clientId` when it points to an existing
    // Client; otherwise leave the FK null.
    let validClientId: string | undefined = undefined;
    if (data.clientId && this.isValidUUID(data.clientId)) {
      const client = await this.prisma.client.findUnique({
        where: { id: data.clientId },
        select: { id: true },
      });
      if (client) {
        validClientId = client.id;
      }
    }

    return this.prisma.chatConversation.create({
      data: {
        tenantId: tenantId!,
        clientId: validClientId,
        salonId: validSalonId,
        conversationId: data.conversationId,
        channel: data.channel || 'web',
        status: data.status || 'active',
        totalMessages: data.totalMessages || 0,
        hasHandoff: data.hasHandoff || false,
        handoffUserId: data.handoffUserId,
        handoffAt: data.handoffAt,
        lastActivityAt: data.lastActivityAt || new Date(),
        context: {
          ...((data.context as Record<string, unknown>) || {}),
          // Not a client of the salon: remember who this is so the next
          // message finds the conversation (see findActiveConversationByClientId).
          ...(!validClientId && data.clientId && data.clientId !== 'anonymous'
            ? { visitorKey: data.clientId }
            : {}),
        } as any,
      },
    });
  }

  private isValidUUID(str: string): boolean {
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    return uuidPattern.test(str);
  }

  /**
   * Find a conversation by ID
   */
  async findConversationById(id: string): Promise<ChatConversation | null> {
    return this.prisma.chatConversation.findFirst({
      where: { id },
      include: {
        messages: true,
        intentHistory: true,
      },
    });
  }

  /**
   * The visitor's active conversation (last activity within the hour).
   *
   * A conversation's clientId is a foreign key to Client, so it is left null
   * for anyone who is not a client of the salon -- every anonymous visitor.
   * Looking those up by `clientId` never matched, and each message opened a
   * new conversation with no memory of the previous one. Their key is now
   * kept in context.visitorKey and matched there. "anonymous" is not a key:
   * it was shared by every visitor, so it never resumes a conversation.
   *
   * The salon may arrive as its slug (the client portal sends one); the
   * conversation is stored under the tenant's id.
   */
  async findActiveConversationByClientId(
    clientId: string,
    tenantId: string,
    opts: { channel?: string } = {},
  ): Promise<ChatConversation | null> {
    if (!clientId || clientId === 'anonymous') return null;

    let resolvedTenantId = tenantId;
    if (!tenantId || !this.isValidUUID(tenantId)) {
      const tenant = await this.prisma.tenant.findFirst({
        where: { slug: tenantId?.toLowerCase() },
        select: { id: true },
      });
      if (!tenant) return null;
      resolvedTenantId = tenant.id;
    }

    // The web chat's session ends after WEB_CHAT_SESSION_MINUTES idle (a
    // shared computer at the salon, a visitor who left); the other channels
    // are one person's own thread, kept for an hour.
    const idleMinutes = opts.channel === 'web' ? WEB_CHAT_SESSION_MINUTES : 60;
    const since = new Date(Date.now() - idleMinutes * 60_000);

    return this.prisma.chatConversation.findFirst({
      where: {
        tenantId: resolvedTenantId,
        // A conversation marked for a human keeps its memory: until someone
        // at the salon picks it up, the receptionist is still the one
        // answering, and starting over lost everything the client had said.
        status: { in: ['active', 'handoff'] },
        AND: [
          {
            OR: [
              ...(this.isValidUUID(clientId) ? [{ clientId }] : []),
              { context: { path: ['visitorKey'], equals: clientId } },
            ],
          },
          // A conversation paused from the panel stays the one her messages
          // go to, however long she waits: the pause must hold.
          { OR: [{ lastActivityAt: { gte: since } }, { assistantPausedAt: { not: null } }] },
        ],
      },
      orderBy: { lastActivityAt: 'desc' },
      include: {
        messages: true,
        intentHistory: true,
      },
    });
  }

  /**
   * "Nueva conversación" in the web chat: her open conversations end, so the
   * next message starts one with no memory. A paused one is left as it is.
   */
  async closeActiveConversations(clientId: string, tenantId: string): Promise<number> {
    if (!clientId || clientId === 'anonymous' || !this.isValidUUID(tenantId)) return 0;
    const res = await this.prisma.chatConversation.updateMany({
      where: {
        tenantId,
        status: { in: ['active', 'handoff'] },
        assistantPausedAt: null,
        OR: [
          ...(this.isValidUUID(clientId) ? [{ clientId }] : []),
          { context: { path: ['visitorKey'], equals: clientId } },
        ],
      },
      data: { status: 'completed' },
    });
    return res.count;
  }

  /**
   * Update a conversation
   */
  async updateConversation(id: string, data: Partial<ChatConversation>): Promise<ChatConversation> {
    return this.prisma.chatConversation.update({
      where: { id },
      data: {
        ...data,
        updatedAt: new Date(),
      },
      include: {
        messages: true,
        intentHistory: true,
      },
    });
  }

  /**
   * Add a message to a conversation
   */
  async addMessage(conversationId: string, message: Partial<ChatMessage>): Promise<ChatMessage> {
    const messageData = await this.prisma.chatMessage.create({
      data: {
        conversationId,
        role: message.role || 'user',
        content: message.content,
        provider: message.provider,
        model: message.model,
        responseTime: message.responseTime,
        intent: message.intent,
        requiresHandoff: message.requiresHandoff || false,
        metadata: message.metadata || {},
      },
    });

    // Update conversation message count and last activity time
    await this.prisma.chatConversation.update({
      where: { id: conversationId },
      data: {
        totalMessages: {
          increment: 1,
        },
        lastActivityAt: new Date(),
        updatedAt: new Date(),
      },
    });

    return messageData;
  }

  /**
   * Add an intent to conversation history
   */
  async addIntentHistory(conversationId: string, intent: Partial<IntentHistoryItem>): Promise<IntentHistoryItem> {
    return this.prisma.intentHistoryItem.create({
      data: {
        conversationId,
        intent: intent.intent!,
        confidence: intent.confidence || 0.8,
        context: intent.context || {},
      },
    });
  }

  /**
   * Create or update client profile
   */
  async upsertClientProfile(
    tenantId: string,
    clientId: string,
    data: Partial<ClientProfile>,
  ): Promise<ClientProfile> {
    return this.prisma.clientProfile.upsert({
      where: { tenantId_clientId: { tenantId, clientId } },
      update: {
        ...data,
        updatedAt: new Date(),
      },
      create: {
        tenantId,
        clientId,
        name: data.name!,
        email: data.email,
        phone: data.phone,
        preferences: data.preferences || {},
        interactionHistory: data.interactionHistory || [],
        bookingHistory: data.bookingHistory || [],
        servicePreferences: data.servicePreferences || [],
        communicationPreferences: data.communicationPreferences || {},
      },
    });
  }

  /**
   * Find client profile
   */
  async findClientProfile(tenantId: string, clientId: string): Promise<ClientProfile | null> {
    return this.prisma.clientProfile.findFirst({
      where: { tenantId, clientId },
    });
  }

  /**
   * Update client profile interaction history
   */
  async addInteractionToClientProfile(
    tenantId: string,
    clientId: string,
    interaction: any,
  ): Promise<ClientProfile | null> {
    const profile = await this.findClientProfile(tenantId, clientId);
    if (!profile) return null;

    // Ensure interactionHistory is an array before modifying
    const interactionHistory = Array.isArray(profile.interactionHistory) 
      ? [...profile.interactionHistory] 
      : [];
    
    interactionHistory.push({
      id: Date.now().toString(),
      type: interaction.type,
      details: interaction.details,
      timestamp: new Date().toISOString(),
    });

    return this.prisma.clientProfile.update({
      where: { tenantId_clientId: { tenantId, clientId } },
      data: {
        interactionHistory,
        updatedAt: new Date(),
      },
    });
  }

  /**
   * Get all conversations for a tenant
   */
  async getConversationsByTenantId(
    tenantId: string,
    filters?: { status?: string; channel?: string; dateRange?: { start: Date; end: Date } },
  ): Promise<ChatConversation[]> {
    const where: any = { tenantId };

    if (filters?.status) {
      where.status = filters.status;
    }

    if (filters?.channel) {
      where.channel = filters.channel;
    }

    if (filters?.dateRange) {
      where.createdAt = {
        gte: filters.dateRange.start,
        lte: filters.dateRange.end,
      };
    }

    return this.prisma.chatConversation.findMany({
      where,
      include: {
        messages: true,
        intentHistory: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });
  }

  /**
   * Get conversation statistics for a tenant
   */
  async getConversationStatistics(tenantId: string): Promise<{
    total: number;
    active: number;
    completed: number;
    handoff: number;
    byChannel: { web: number; whatsapp: number };
    avgMessages: number;
  }> {
    const [total, active, completed, handoff, byChannel, avgMessages] = await Promise.all([
      this.prisma.chatConversation.count({ where: { tenantId } }),
      this.prisma.chatConversation.count({
        where: { tenantId, status: 'active', lastActivityAt: { gte: new Date(Date.now() - 60 * 60 * 1000) } },
      }),
      this.prisma.chatConversation.count({ where: { tenantId, status: 'completed' } }),
      this.prisma.chatConversation.count({ where: { tenantId, status: 'handoff' } }),
      this.prisma.chatConversation.groupBy({
        by: ['channel'],
        where: { tenantId },
        _count: { id: true },
      }),
      this.prisma.$queryRaw`
        SELECT AVG(totalMessages) as avgMessages
        FROM chat_conversations
        WHERE tenantId = ${tenantId}
      `,
    ]);

    const channelStats = { web: 0, whatsapp: 0 };
    byChannel.forEach((stat) => {
      if (stat.channel === 'web') {
        channelStats.web = stat._count.id;
      } else if (stat.channel === 'whatsapp') {
        channelStats.whatsapp = stat._count.id;
      }
    });

    return {
      total,
      active,
      completed,
      handoff,
      byChannel: channelStats,
      avgMessages: Array.isArray(avgMessages) && avgMessages.length > 0 ? Number(avgMessages[0].avgMessages) : 0,
    };
  }

  // deleteOldConversations(30) used to be here: nobody called it, and it only
  // looked at "completed" conversations, a status the code almost never sets.
  // ConversationRetentionScheduler deletes by last activity, any status.
}
