import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { AssistantService } from './assistant.service';

/**
 * I3: the panel sends to POST /assistant/messages with the conversation it
 * shows. The conversation must be the caller's own; "Nueva conversación"
 * starts an empty thread; the thumbs under a reply are stored.
 */

const USER = { id: 'u-1', tenantId: 't-1', role: 'owner' };

function conv(over: Partial<any> = {}) {
  return {
    id: 'c-1',
    tenantId: 't-1',
    userId: 'u-1',
    sessionId: null,
    title: null,
    createdAt: new Date('2026-11-03T08:00:00Z'),
    updatedAt: new Date('2026-11-03T08:00:00Z'),
    ...over,
  };
}

function setup(opts: { conversations?: any[]; messages?: any[]; feedback?: any[]; overCap?: boolean } = {}) {
  const conversations = opts.conversations ?? [conv()];
  const messages = opts.messages ?? [];
  const feedback = opts.feedback ?? [];
  const prisma: any = {
    assistantConversation: {
      // The first question names the conversation.
      updateMany: jest.fn(async ({ where, data }: any) => {
        const c = conversations.find((x) => x.id === where.id && !x.title);
        if (c) Object.assign(c, data);
        return { count: c ? 1 : 0 };
      }),
      findFirst: jest.fn(async ({ where }: any) =>
        conversations.find(
          (c) =>
            (where.id === undefined || c.id === where.id) &&
            c.userId === where.userId &&
            c.tenantId === where.tenantId &&
            (where.sessionId === undefined || c.sessionId === where.sessionId),
        ) ?? null,
      ),
      create: jest.fn(async ({ data }: any) => {
        const row = conv({ id: `c-${conversations.length + 1}`, ...data });
        conversations.push(row);
        return row;
      }),
      update: jest.fn(async () => ({})),
    },
    assistantMessage: {
      create: jest.fn(async ({ data }: any) => ({
        id: 'm-new',
        toolName: null,
        toolInput: null,
        toolResult: null,
        pendingActionId: null,
        createdAt: new Date(),
        ...data,
      })),
      findFirst: jest.fn(async ({ where }: any) =>
        messages.find(
          (m) =>
            m.id === where.id &&
            m.role === where.role &&
            m.conversation.userId === where.conversation.userId &&
            m.conversation.tenantId === where.conversation.tenantId,
        ) ?? null,
      ),
    },
    copilotFeedback: {
      findFirst: jest.fn(async ({ where }: any) =>
        feedback.find((f) => f.messageId === where.messageId && f.userId === where.userId) ?? null,
      ),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: `f-${feedback.length + 1}`, createdAt: new Date(), ...data };
        feedback.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const row = feedback.find((f) => f.id === where.id);
        Object.assign(row, data);
        return row;
      }),
    },
  };
  // Over the cap by default: the reply is stored without calling the model.
  const tiers: any = {
    claimQuestion: jest.fn(async () =>
      opts.overCap ?? true ? { ok: false, reason: 'monthly', message: 'Límite del mes.' } : { ok: true },
    ),
    releaseQuestion: jest.fn(async () => undefined),
    recordCost: jest.fn(async () => undefined),
    allowedReadTools: jest.fn(async () => []),
    allowedWriteTools: jest.fn(async () => []),
  };
  // The model fails: B6's honest reply.
  const llm: any = {
    generateResponse: jest.fn(async () => {
      throw Object.assign(new Error('overloaded'), { usage: { promptTokens: 1000 }, model: 'claude-haiku-5-5' });
    }),
  };
  prisma.assistantMessage.findMany = jest.fn(async () => []);
  prisma.tenant = { findUnique: jest.fn(async () => ({ name: 'Salón', timezone: 'Europe/Madrid' })) };
  prisma.user = { findUnique: jest.fn(async () => ({ firstName: 'Ana' })) };
  prisma.appointment = { findMany: jest.fn(async () => []) };
  const svc = new AssistantService(prisma, llm, {} as any, {} as any, tiers);
  return { svc, prisma, conversations, feedback, tiers, llm };
}

describe('AssistantService: limits and failures (Copilot audit M2, B5, B6)', () => {
  it('a limit reached is answered in the thread without calling the model', async () => {
    const { svc, llm } = setup();
    const res: any = await svc.sendMessage(USER, { content: 'hola' });
    expect(res.message.content).toBe('Límite del mes.');
    expect(res.costCapReached).toBe(true);
    expect(llm.generateResponse).not.toHaveBeenCalled();
  });

  it('a model failure gives an honest reply, the question back, and counts what it spent', async () => {
    const { svc, tiers } = setup({ overCap: false });
    const res: any = await svc.sendMessage({ ...USER, id: 'u-fail' }, { content: 'hola' });
    expect(res.message.content).toMatch(/servicio de IA ha fallado/);
    expect(tiers.releaseQuestion).toHaveBeenCalledWith('t-1');
    expect(tiers.recordCost).toHaveBeenCalledWith('t-1', 'claude-haiku-5-5', { promptTokens: 1000 });
  });

  it('one person is limited per minute, not the whole salon behind one address', async () => {
    const { svc, tiers } = setup();
    for (let i = 0; i < 20; i++) await svc.sendMessage({ ...USER, id: 'u-fast' }, { content: 'hola' });
    const res: any = await svc.sendMessage({ ...USER, id: 'u-fast' }, { content: 'hola' });
    expect(res.message.content).toMatch(/espera un minuto/);
    expect(tiers.claimQuestion).toHaveBeenCalledTimes(20);
    // A colleague is not affected.
    await svc.sendMessage({ ...USER, id: 'u-other' }, { content: 'hola' });
    expect(tiers.claimQuestion).toHaveBeenCalledTimes(21);
  });
});

describe('AssistantService: the screen she asks from (pageContext)', () => {
  const PAGE = {
    path: '/dashboard/appointments/0b7e2a52-5c1e-4c8e-9a51-0d8d3f0e1a2b',
    screen: 'Ficha de cita',
    appointmentId: '0b7e2a52-5c1e-4c8e-9a51-0d8d3f0e1a2b',
  };

  it('goes on the user turn only: same system prompt, raw question stored', async () => {
    const { svc, llm, prisma } = setup({ overCap: false });
    await svc.sendMessage(USER, { content: '¿Cómo cobro esto?' });
    await svc.sendMessage(USER, { content: '¿Cómo cobro esto?', pageContext: PAGE });
    const [plainPrompt, , , , plain] = llm.generateResponse.mock.calls[0];
    const [prompt, , , , withPage] = llm.generateResponse.mock.calls[1];
    expect(plainPrompt).toBe('¿Cómo cobro esto?');
    // Byte-identical system prompt: the cached prefix does not move.
    expect(withPage.systemPromptOverride).toBe(plain.systemPromptOverride);
    expect(withPage.systemNotes).toBe(plain.systemNotes);
    expect(withPage.tools).toEqual(plain.tools);
    expect(prompt).toBe(
      '(La persona está en la pantalla «Ficha de cita» (' + PAGE.path + '), id de la cita: ' + PAGE.appointmentId + '.)\n¿Cómo cobro esto?',
    );
    // What is stored is what she wrote.
    const stored = prisma.assistantMessage.create.mock.calls
      .map((c: any) => c[0].data)
      .filter((d: any) => d.role === 'user')
      .map((d: any) => d.content);
    expect(stored).toEqual(['¿Cómo cobro esto?', '¿Cómo cobro esto?']);
  });
});

describe('AssistantService: the conversation a message goes to', () => {
  it('uses the conversation the panel names, when it is the caller\'s', async () => {
    const { svc, prisma } = setup({ conversations: [conv(), conv({ id: 'c-2' })] });
    // Over the cost cap: the reply is stored without calling the LLM.
    const res = await svc.sendMessage(USER, { content: 'hola', conversationId: 'c-2' });
    expect(res.conversation.id).toBe('c-2');
    expect(prisma.assistantMessage.create.mock.calls[0][0].data.conversationId).toBe('c-2');
  });

  it('refuses a conversation of another user', async () => {
    const { svc, prisma } = setup({ conversations: [conv({ id: 'c-9', userId: 'u-2' })] });
    await expect(svc.sendMessage(USER, { content: 'hola', conversationId: 'c-9' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.assistantMessage.create).not.toHaveBeenCalled();
  });

  it('refuses a conversation of another salon', async () => {
    const { svc } = setup({ conversations: [conv({ id: 'c-9', tenantId: 't-2' })] });
    await expect(svc.sendMessage(USER, { content: 'hola', conversationId: 'c-9' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('without an id, the persistent thread as before', async () => {
    const { svc } = setup();
    const res = await svc.sendMessage(USER, { content: 'hola' });
    expect(res.conversation.id).toBe('c-1');
  });

  it('"Nueva conversación" starts an empty thread', async () => {
    const { svc } = setup();
    const fresh = await svc.startConversation('u-1', 't-1');
    expect(fresh.id).not.toBe('c-1');
  });
});

describe('AssistantService.submitFeedback', () => {
  const reply = { id: 'm-1', role: 'assistant', conversation: { userId: 'u-1', tenantId: 't-1' } };

  it('stores a rating on the caller\'s own reply', async () => {
    const { svc, feedback } = setup({ messages: [reply] });
    const res = await svc.submitFeedback(USER, { messageId: 'm-1', rating: -1, comment: '  no era eso ' });
    expect(res.rating).toBe(-1);
    expect(feedback).toHaveLength(1);
    expect(feedback[0]).toMatchObject({ tenantId: 't-1', userId: 'u-1', messageId: 'm-1', comment: 'no era eso' });
  });

  it('a second vote replaces the first', async () => {
    const { svc, feedback } = setup({ messages: [reply] });
    await svc.submitFeedback(USER, { messageId: 'm-1', rating: -1 });
    await svc.submitFeedback(USER, { messageId: 'm-1', rating: 1 });
    expect(feedback).toHaveLength(1);
    expect(feedback[0].rating).toBe(1);
  });

  it('not found for someone else\'s reply', async () => {
    const other = { ...reply, conversation: { userId: 'u-2', tenantId: 't-1' } };
    const { svc } = setup({ messages: [other] });
    await expect(svc.submitFeedback(USER, { messageId: 'm-1', rating: 1 })).rejects.toBeInstanceOf(NotFoundException);
  });
});
