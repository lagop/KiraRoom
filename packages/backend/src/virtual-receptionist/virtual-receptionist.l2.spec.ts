import { VirtualReceptionistService } from './virtual-receptionist.service';
import { ChatIntent, LLMProvider, SendMessageDto } from '@kira/shared';
import { SalonToolsService } from './tools/salon-tools';

/**
 * L-2 integration tests for the orchestrator's tool-passing flow.
 *
 * Strategy: build a `VirtualReceptionistService` instance with all
 * collaborators stubbed except the real `SalonToolsService`. We feed
 * pre-canned `LLMService.generateResponse` responses (text-only or
 * tool-call) and verify that:
 *
 *  - The orchestrator passes `SALON_TOOLS` and an `executeTool`
 *    closure to the LLM service.
 *  - The `executeTool` closure actually runs against the real
 *    `SalonToolsService` against an in-memory Prisma stub.
 *  - The final text from the LLM is what gets returned to the caller.
 *  - The assistant message is persisted to the conversation.
 *  - Tool execution failures are caught and turned into structured
 *    `tool_result` errors so the LLM can self-correct.
 */

function makePrisma(services: any[], professionals: any[], tenant: any = null) {
  return {
    service: {
      findMany: jest.fn().mockImplementation(async ({ where, orderBy, take }: any) => {
        let out = services.filter(
          (s) =>
            (!where?.tenantId || s.tenantId === where.tenantId) &&
            (where?.isActive === undefined || s.isActive === where.isActive) &&
            (!where?.category || s.category === where.category),
        );
        if (typeof take === 'number') out = out.slice(0, take);
        return out;
      }),
      findFirst: jest.fn().mockImplementation(async ({ where }: any) =>
        services.find(
          (s) =>
            // Without an id: any of the salon's (the booking-readiness check).
            (where?.id === undefined || s.id === where.id) && s.tenantId === where?.tenantId &&
            (where?.isActive === undefined || s.isActive === where.isActive),
        ) ?? null,
      ),
    },
    professional: {
      // The booking-readiness check: someone active to book with.
      findFirst: jest.fn().mockResolvedValue({ id: 'p-1' }),
      findMany: jest.fn().mockImplementation(async ({ where }: any) =>
        professionals.filter(
          (p) =>
            (!where?.tenantId || p.tenantId === where.tenantId) &&
            (where?.isActive === undefined || p.isActive === where.isActive),
        ),
      ),
    },
    tenant: {
      findUnique: jest.fn().mockImplementation(async ({ where }: any) =>
        where?.id === (tenant?.id ?? 't-1') ? tenant : null,
      ),
    },
    // The orchestrator reads the conversation's pending booking proposal.
    chatConversation: {
      findUnique: jest.fn().mockResolvedValue({ context: {} }),
    },
  } as any;
}

const TENANT_ID = 't-1';

const SAMPLE_SERVICES = [
  {
    id: 's-cut-w',
    tenantId: TENANT_ID,
    name: 'Corte de Cabello Mujer',
    description: 'Corte y peinado para mujer',
    category: 'HAIR',
    duration: 60,
    price: 45,
    currency: 'EUR',
    isActive: true,
  },
  {
    id: 's-cut-m',
    tenantId: TENANT_ID,
    name: 'Corte de Cabello Hombre',
    description: 'Corte clásico para caballero',
    category: 'HAIR',
    duration: 30,
    price: 18,
    currency: 'EUR',
    isActive: true,
  },
  {
    id: 's-massage',
    tenantId: TENANT_ID,
    name: 'Masaje Relajante',
    description: 'Masaje de 60 minutos',
    category: 'MASSAGE',
    duration: 60,
    price: 55,
    currency: 'EUR',
    isActive: true,
  },
];

const SAMPLE_TENANT = {
  id: TENANT_ID,
  name: 'Kira Room Test',
  description: null,
  email: 'salon@test.com',
  phone: '+34123456789',
  whatsapp: null,
  street: 'Calle Mayor 1',
  city: 'Madrid',
  state: null,
  postalCode: '28001',
  country: 'ES',
  timezone: 'Europe/Madrid',
  currency: 'EUR',
  openingHours: { open: '09:00', close: '20:00' },
  assistantName: 'Kira',
};

/**
 * Build a fully-stubbed `VirtualReceptionistService`. The only "real"
 * collaborator is `SalonToolsService` — everything else is mocked.
 */
function buildService({
  generateResponse,
  analysisIntent = ChatIntent.OTHER,
  conversationMessages = [],
  fairUse = { allowed: true, reason: 'ok', used: 0, cap: 500, fairUseAction: 'degrade' as const },
}: {
  generateResponse: jest.Mock;
  analysisIntent?: any;
  conversationMessages?: any[];
  fairUse?: any;
}) {
  const prismaStub = makePrisma(SAMPLE_SERVICES, [], SAMPLE_TENANT);
  const appointmentsStub = {
    getAvailableSlots: jest.fn().mockResolvedValue([{ time: '10:00' }]),
  };
  const salonTools = new SalonToolsService(prismaStub, appointmentsStub as any);

  const conversationService = {
    findOrCreateConversation: jest.fn().mockResolvedValue({
      id: 'c-1',
      salonId: TENANT_ID,
      channel: 'web',
      context: {},
      messages: conversationMessages,
    }),
    addMessage: jest.fn().mockResolvedValue(undefined),
    updateConversation: jest.fn().mockResolvedValue(undefined),
  };

  const analysisService = {
    analyzeMessage: jest.fn().mockResolvedValue({
      intent: analysisIntent,
      entities: [],
      keywords: [],
      language: 'es',
    }),
  };

  const llmService = {
    generateResponse: jest.fn().mockImplementation(generateResponse),
  };

  const channelRegistry = {
    send: jest.fn().mockResolvedValue(undefined),
  };

  const aiCounter = { evaluate: jest.fn().mockResolvedValue(fairUse), increment: jest.fn().mockResolvedValue(undefined) };
  const inbox = { flagAttention: jest.fn().mockResolvedValue(true) };

  const svc = new VirtualReceptionistService(
    prismaStub as any,
    llmService as any,
    conversationService as any,
    { suggest: jest.fn().mockResolvedValue(null) } as any,
    {} as any, // bookingService
    analysisService as any,
    {} as any, // professionalsService
    { get: jest.fn().mockImplementation((k: string) => ({ LLM_TEMPERATURE: '1', LLM_MAX_TOKENS: '1500', LLM_TOP_P: '0.95' }[k])) } as any,
    aiCounter as any,
    channelRegistry as any,
    { getContext: jest.fn().mockResolvedValue(null) } as any,
    { resolveEffectiveAiCap: jest.fn().mockReturnValue(500) } as any,
    salonTools,
    appointmentsStub as any,
    inbox as any,
  );

  return { svc, salonTools, llmService, conversationService, channelRegistry, prismaStub, aiCounter, appointmentsStub, inbox };
}

describe('VirtualReceptionistService orchestrator (L-2)', () => {
  describe('tool wiring', () => {
    it('passes SALON_TOOLS and an executeTool closure to the LLM service', async () => {
      const { svc, llmService } = buildService({
        generateResponse: jest.fn().mockResolvedValue({
          id: 'r-1',
          text: 'Hola, ¿en qué puedo ayudarte?',
          provider: LLMProvider.ANTHROPIC,
          model: 'claude-haiku-5-5',
          usage: { promptTokens: 5, completionTokens: 8, totalTokens: 13 },
          timestamp: new Date(),
          latency: 10,
          finishReason: 'stop',
        }),
        analysisIntent: ChatIntent.OTHER,
      });

      await svc.sendMessage({
        salonId: TENANT_ID,
        clientId: 'client-anon',
        channel: 'web',
        message: 'hola',
      });

      expect(llmService.generateResponse).toHaveBeenCalledTimes(1);
      const [prompt, history, salonIdArg, , options] = llmService.generateResponse.mock.calls[0];
      expect(prompt).toBeDefined();
      expect(salonIdArg).toBe(TENANT_ID);
      expect(options).toBeDefined();
      expect(Array.isArray(options.tools)).toBe(true);
      expect(options.tools.length).toBe(8);
      expect(options.tools.map((t: any) => t.name).sort()).toEqual([
        'check_availability',
        'create_appointment',
        'get_salon_info',
        'get_service',
        'list_professionals',
        'list_services',
        'propose_appointment',
        'request_salon_attention',
      ]);
      expect(typeof options.executeTool).toBe('function');
      expect(options.maxToolIterations).toBe(5);
    });

    it('executor closure runs the real SalonToolsService against the stubbed Prisma', async () => {
      const { svc, llmService } = buildService({
        generateResponse: jest.fn().mockImplementation(
          async (_p: string, _h: any, _sid: any, _fb: any, opts: any) => {
            // Simulate the LLM calling list_services once and then
            // returning text. The provider normally runs the loop,
            // but here we short-circuit by invoking executeTool
            // ourselves to verify the wiring.
            const result = await opts.executeTool('list_services', {});
            expect((result as any).services.length).toBe(3);
            return {
              id: 'r-1',
              text: 'Aquí tienes el catálogo.',
              provider: LLMProvider.ANTHROPIC,
              model: 'claude-haiku-5-5',
              usage: { promptTokens: 5, completionTokens: 8, totalTokens: 13 },
              timestamp: new Date(),
              latency: 10,
              finishReason: 'stop',
            };
          },
        ),
        analysisIntent: ChatIntent.OTHER,
      });

      const reply = await svc.sendMessage({
        salonId: TENANT_ID,
        clientId: 'client-anon',
        channel: 'web',
        message: 'Pies',
      });

      expect(reply.content).toBe('Aquí tienes el catálogo.');
      expect(reply.provider).toBe(LLMProvider.ANTHROPIC);
    });

    it('executor returns a structured error envelope when an unknown tool is called', async () => {
      const { svc, llmService } = buildService({
        generateResponse: jest.fn().mockImplementation(
          async (_p: string, _h: any, _sid: any, _fb: any, opts: any) => {
            const result = await opts.executeTool('nope_tool', {});
            expect(result).toEqual({ error: 'unknown_tool:nope_tool' });
            return {
              id: 'r-1',
              text: 'ok',
              provider: LLMProvider.ANTHROPIC,
              model: 'claude-haiku-5-5',
              usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
              timestamp: new Date(),
              latency: 0,
              finishReason: 'stop',
            };
          },
        ),
        analysisIntent: ChatIntent.OTHER,
      });

      await svc.sendMessage({
        salonId: TENANT_ID,
        clientId: 'client-anon',
        channel: 'web',
        message: 'hola',
      });
    });
  });

  describe('persistence + dispatch', () => {
    it('persists the assistant message returned by the LLM', async () => {
      const { svc, conversationService } = buildService({
        generateResponse: jest.fn().mockResolvedValue({
          id: 'r-1',
          text: 'El Corte de Cabello Hombre cuesta 18.00 EUR.',
          provider: LLMProvider.ANTHROPIC,
          model: 'claude-haiku-5-5',
          usage: { promptTokens: 5, completionTokens: 8, totalTokens: 13 },
          timestamp: new Date(),
          latency: 10,
          finishReason: 'stop',
        }),
        analysisIntent: ChatIntent.SERVICE_INFO,
      });

      const reply = await svc.sendMessage({
        salonId: TENANT_ID,
        clientId: 'client-anon',
        channel: 'web',
        message: 'precio corte de pelo hombre',
      });

      // User message first, assistant message second.
      expect(conversationService.addMessage).toHaveBeenCalledTimes(2);
      expect(conversationService.addMessage.mock.calls[1][1]).toMatchObject({
        role: 'assistant',
        content: 'El Corte de Cabello Hombre cuesta 18.00 EUR.',
        provider: LLMProvider.ANTHROPIC,
      });
      expect(reply.content).toBe('El Corte de Cabello Hombre cuesta 18.00 EUR.');
    });

    it('dispatches the reply through the channel registry', async () => {
      const { svc, channelRegistry } = buildService({
        generateResponse: jest.fn().mockResolvedValue({
          id: 'r-1',
          text: 'Hola, ¿en qué puedo ayudarte?',
          provider: LLMProvider.ANTHROPIC,
          model: 'claude-haiku-5-5',
          usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
          timestamp: new Date(),
          latency: 0,
          finishReason: 'stop',
        }),
        analysisIntent: ChatIntent.OTHER,
      });

      await svc.sendMessage({
        salonId: TENANT_ID,
        clientId: 'client-anon',
        channel: 'web',
        message: 'hola',
      });

      expect(channelRegistry.send).toHaveBeenCalledTimes(1);
      expect(channelRegistry.send.mock.calls[0][0]).toBe(TENANT_ID);
      expect(channelRegistry.send.mock.calls[0][1]).toBe('web');
    });
  });

  describe('fair-use short-circuit', () => {
    it('returns the fair-use fallback without calling the LLM when the cap is exceeded (action=degrade)', async () => {
      const { svc, llmService } = buildService({
        generateResponse: jest.fn(),
        analysisIntent: ChatIntent.OTHER,
        fairUse: {
          allowed: false,
          reason: 'cap_exceeded',
          used: 500,
          cap: 500,
          fairUseAction: 'degrade',
        },
      });

      const reply = await svc.sendMessage({
        salonId: TENANT_ID,
        clientId: 'client-anon',
        channel: 'web',
        message: 'hola',
      });

      expect(llmService.generateResponse).not.toHaveBeenCalled();
      // Fallback contains some explanation and a CTA; we don't pin the
      // exact text because it's locale-driven.
      expect(typeof reply.content).toBe('string');
      expect(reply.content.length).toBeGreaterThan(0);
    });
  });
});
/**
 * Found in an end-to-end chat on a test salon: the client said "Sí,
 * perfecto" and the model answered "Tu cita está confirmada" without calling
 * any tool -- no appointment existed. The orchestrator now checks the reply
 * against what the booking tool actually did.
 */
describe('VirtualReceptionistService orchestrator (L-2) -- no false confirmations', () => {
  const reply = (text: string) => ({
    id: 'r',
    text,
    provider: LLMProvider.ANTHROPIC,
    model: 'm',
    usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    timestamp: new Date(),
    latency: 1,
  });
  const send = (svc: any, message: string) =>
    svc.sendMessage({ clientId: 'visitor-1', salonId: TENANT_ID, message, channel: 'web' });

  it('regenerates a reply that claims a booking no tool made', async () => {
    const generateResponse = jest
      .fn()
      .mockResolvedValueOnce(reply('¡Excelente! Tu cita está confirmada.'))
      .mockResolvedValueOnce(reply('Todavía no está reservada. ¿Te propongo el resumen?'));
    const { svc, llmService } = buildService({ generateResponse });

    const out: any = await send(svc, 'Sí, perfecto');

    expect(llmService.generateResponse).toHaveBeenCalledTimes(2);
    // The correction is a server note, not text glued to the client's message.
    expect(llmService.generateResponse.mock.calls[1][0]).toBe('Sí, perfecto');
    expect(llmService.generateResponse.mock.calls[1][4].systemNotes).toContain('NO se ha creado ninguna cita');
    expect(out.content).toBe('Todavía no está reservada. ¿Te propongo el resumen?');
  });

  it('replaces it with a true answer if the model insists', async () => {
    const generateResponse = jest.fn().mockResolvedValue(reply('Tu cita está confirmada. ¡Te esperamos!'));
    const { svc } = buildService({ generateResponse });

    const out: any = await send(svc, 'Sí');

    expect(out.content).toMatch(/aún no está reservada/);
  });

  it('lets the model repeat the confirmation of the appointment it booked', async () => {
    // A second "sí" after booking: the fallback used to say it was NOT booked.
    const generateResponse = jest.fn().mockResolvedValue(reply('¡Tu cita está confirmada! Miércoles 7 a las 15:00.'));
    const { svc, llmService, prismaStub } = buildService({ generateResponse }) as any;
    prismaStub.chatConversation.findUnique.mockResolvedValue({
      context: { pendingBooking: { time: '15:00', proposedAtUserTurn: 1, bookedAppointmentId: 'apt-1' } },
    });

    const out: any = await send(svc, 'sí');

    expect(llmService.generateResponse).toHaveBeenCalledTimes(1);
    expect(out.content).toMatch(/confirmada/);
  });

  it('still catches a claim about another time once something is booked', async () => {
    const generateResponse = jest.fn().mockResolvedValue(reply('Listo, tu cita está confirmada también a las 10:00.'));
    const { svc, prismaStub } = buildService({ generateResponse }) as any;
    prismaStub.chatConversation.findUnique.mockResolvedValue({
      context: { pendingBooking: { time: '09:00', proposedAtUserTurn: 1, bookedAppointmentId: 'apt-1' } },
    });

    const out: any = await send(svc, '¿y la depilación a las 10:00?');

    expect(out.content).toMatch(/aún no está reservada/);
  });

  it('leaves an ordinary reply alone', async () => {
    const generateResponse = jest.fn().mockResolvedValue(reply('Tenemos huecos a las 10:00 y 11:00.'));
    const { svc, llmService } = buildService({ generateResponse });

    await send(svc, '¿Qué huecos tenéis?');

    expect(llmService.generateResponse).toHaveBeenCalledTimes(1);
  });

  it('forces create_appointment when the client says yes to a stored proposal', async () => {
    const generateResponse = jest.fn().mockResolvedValue(reply('Un momento.'));
    // Proposed on the client's first message; this "sí" is the second.
    const { svc, llmService, prismaStub } = buildService({
      generateResponse,
      conversationMessages: [{ role: 'user', content: 'Corte el martes a las 10' }, { role: 'assistant', content: 'Resumen…' }],
    }) as any;
    prismaStub.chatConversation.findUnique.mockResolvedValue({
      context: { pendingBooking: { time: '10:00', proposedAtUserTurn: 1, proposedAt: new Date().toISOString() } },
    });

    await send(svc, 'sí, perfecto');

    expect(llmService.generateResponse.mock.calls[0][4].toolChoice).toEqual({
      type: 'tool',
      name: 'create_appointment',
    });
  });

  it('does not book the old summary on a yes to a later question', async () => {
    // Summary on message 1, "¿hacéis uñas?" on 2, "sí" (to "¿te miro hueco?") on 3.
    const generateResponse = jest.fn().mockResolvedValue(reply('¿Para qué día miro las uñas?'));
    const { svc, llmService, prismaStub } = buildService({
      generateResponse,
      conversationMessages: [
        { role: 'user', content: 'Corte el martes a las 10' },
        { role: 'assistant', content: 'Resumen…' },
        { role: 'user', content: '¿Hacéis uñas?' },
        { role: 'assistant', content: 'Sí. ¿Te miro hueco?' },
      ],
    }) as any;
    prismaStub.chatConversation.findUnique.mockResolvedValue({
      context: { pendingBooking: { time: '10:00', proposedAtUserTurn: 1, proposedAt: new Date().toISOString() } },
    });

    await send(svc, 'sí');

    expect(llmService.generateResponse.mock.calls[0][4].toolChoice).toBe('auto');
  });

  it('does not book a summary that waited too long', async () => {
    const generateResponse = jest.fn().mockResolvedValue(reply('¿Lo miro otra vez?'));
    const { svc, llmService, prismaStub } = buildService({
      generateResponse,
      conversationMessages: [{ role: 'user', content: 'Corte el martes a las 10' }],
    }) as any;
    prismaStub.chatConversation.findUnique.mockResolvedValue({
      context: {
        pendingBooking: { time: '10:00', proposedAtUserTurn: 1, proposedAt: new Date(Date.now() - 2 * 3_600_000).toISOString() },
      },
    });

    await send(svc, 'sí');

    expect(llmService.generateResponse.mock.calls[0][4].toolChoice).toBe('auto');
  });

  it('requires propose_appointment when the model writes a summary on its own', async () => {
    const summary = '📋 Resumen de tu cita: Masaje, Carmen, viernes 16:30. ¿Es correcto? (Sí / No)';
    const generateResponse = jest.fn().mockResolvedValue(reply(summary));
    const { svc, llmService } = buildService({ generateResponse });

    await send(svc, 'Olivia Reguera, oli@example.test');

    expect(llmService.generateResponse).toHaveBeenCalledTimes(2);
    expect(llmService.generateResponse.mock.calls[1][4].toolChoice).toEqual({
      type: 'tool',
      name: 'propose_appointment',
    });
  });

  it('never shows a summary nothing recorded, even if the forced proposal fails', async () => {
    // The replay: propose_appointment failed (bad serviceId) and the model
    // showed "Profesional: Por asignar" anyway; the client's yes then had
    // nothing to book.
    const summary = '📋 Resumen de tu cita: Masaje, Por asignar, viernes 15:00. ¿Es correcto? (Sí / No)';
    const generateResponse = jest.fn().mockResolvedValue(reply(summary));
    const { svc } = buildService({ generateResponse });

    const out: any = await send(svc, 'si');

    expect(out.content).not.toMatch(/Resumen/);
    expect(out.content).toMatch(/todavía no está hecha/);
  });

  it('keeps the retry when it explains instead of summarising', async () => {
    const generateResponse = jest
      .fn()
      .mockResolvedValueOnce(reply('📋 Resumen de tu cita: ... ¿Es correcto? (Sí / No)'))
      .mockResolvedValueOnce(reply('Las 16:30 ya no están libres. ¿Te va bien a las 17:30?'));
    const { svc } = buildService({ generateResponse });

    const out: any = await send(svc, 'Clara Prueba, clara@example.test');

    expect(out.content).toBe('Las 16:30 ya no están libres. ¿Te va bien a las 17:30?');
  });

  it("does not show the visitor the provider's error", async () => {
    // The widget printed it under "Debug:" on the public chat.
    const generateResponse = jest.fn().mockRejectedValue(new Error('Your credit balance is too low'));
    const { svc } = buildService({ generateResponse });

    const out: any = await send(svc, 'hola');

    expect(out.error).toBeUndefined();
    expect(JSON.stringify(out)).not.toMatch(/credit balance/);
  });

  it('does not force it for anything but a yes', async () => {
    const generateResponse = jest.fn().mockResolvedValue(reply('Claro, ¿a qué hora?'));
    const { svc, llmService, prismaStub } = buildService({ generateResponse }) as any;
    prismaStub.chatConversation.findUnique.mockResolvedValue({
      context: { pendingBooking: { time: '10:00', proposedAtUserTurn: 1 } },
    });

    await send(svc, 'sí, pero a las 11');

    expect(llmService.generateResponse.mock.calls[0][4].toolChoice).toBe('auto');
  });
});

/** Receptionist core audit (V5, V8, V11, V17, V18). */
describe('VirtualReceptionistService orchestrator (L-2) -- failures, read-only salons, notes, the cap', () => {
  const ok = (text: string) => ({ id: 'r', text, provider: LLMProvider.ANTHROPIC, model: 'm', usage: {}, timestamp: new Date(), latency: 1 });
  const send = (svc: any, message: string, extra: Record<string, unknown> = {}) =>
    svc.sendMessage({ clientId: 'visitor-1', salonId: TENANT_ID, message, channel: 'web', ...extra });

  it('confirms the booking from the tool result when the model fails after booking', async () => {
    // create_appointment booked; the next model call (writing the reply) failed.
    const generateResponse = jest.fn().mockImplementation(async (_p: string, _h: any, _s: any, _f: any, opts: any) => {
      const result = await opts.executeTool('create_appointment', {});
      expect(result.created).toBe(true);
      throw new Error('overloaded');
    });
    const { svc, prismaStub, appointmentsStub, conversationService } = buildService({
      generateResponse,
      conversationMessages: [{ role: 'user', content: 'Corte el martes a las 10' }],
    }) as any;
    prismaStub.chatConversation.findUnique.mockResolvedValue({
      context: {
        pendingBooking: {
          serviceId: 's-cut-w', professionalId: 'p-1', date: '2026-11-10', time: '10:00',
          firstName: 'Ana', lastName: 'López', phone: '600111222',
          proposedAtUserTurn: 1, proposedAt: new Date().toISOString(),
        },
      },
    });
    prismaStub.chatConversation.update = jest.fn().mockResolvedValue(undefined);
    prismaStub.chatMessage = { count: jest.fn().mockResolvedValue(2) };
    prismaStub.appointment = { findMany: jest.fn().mockResolvedValue([]) };
    appointmentsStub.bookOnline = jest.fn().mockResolvedValue({
      id: 'apt-9', clientId: 'client-9', service: { name: 'Corte' }, professional: { firstName: 'Ana', lastName: 'García' },
    });

    const out: any = await send(svc, 'sí');

    // Booked as pending: the salon confirms online bookings itself (D1).
    expect(out.content).toBe(
      'Tu cita queda reservada, pendiente de que Kira Room Test la confirme: Corte con Ana García, el martes 10 de noviembre a las 10:00.',
    );
    expect(out.content).not.toMatch(/problemas técnicos|confirmada/);
    // The reply is stored like any other.
    expect(conversationService.addMessage.mock.calls[1][1]).toMatchObject({ role: 'assistant', content: out.content });
    // The conversation is now hers, and the proposal keeps no contact details.
    const saved = prismaStub.chatConversation.update.mock.calls[0][0].data;
    expect(saved.clientId).toBe('client-9');
    expect(saved.context.pendingBooking).toMatchObject({ bookedAppointmentId: 'apt-9', time: '10:00', firstName: '', lastName: '' });
    expect(saved.context.pendingBooking.phone).toBeUndefined();
  });

  it('gives the salon phone, not "problemas técnicos", when the model fails', async () => {
    const { svc, conversationService } = buildService({ generateResponse: jest.fn().mockRejectedValue(new Error('boom')) });

    const out: any = await send(svc, 'hola');

    expect(out.content).toBe('Ahora mismo no puedo responder. Puedes llamar al salón al +34123456789.');
    expect(conversationService.addMessage).toHaveBeenCalledTimes(2);
  });

  it('counts the message against the cap only when the model answered', async () => {
    const failed = buildService({ generateResponse: jest.fn().mockRejectedValue(new Error('boom')) });
    await send(failed.svc, 'hola');
    expect(failed.aiCounter.increment).not.toHaveBeenCalled();

    const answered = buildService({ generateResponse: jest.fn().mockResolvedValue(ok('¡Hola!')) });
    await send(answered.svc, 'hola');
    expect(answered.aiCounter.increment).toHaveBeenCalledTimes(1);
  });

  it('does not run the AI for a salon whose subscription is cancelled', async () => {
    const generateResponse = jest.fn();
    const { svc, prismaStub, conversationService, aiCounter } = buildService({ generateResponse }) as any;
    prismaStub.tenant.findUnique.mockResolvedValue({ ...SAMPLE_TENANT, subscriptionStatus: 'cancelled' });

    const out: any = await send(svc, 'Quiero una cita');

    expect(generateResponse).not.toHaveBeenCalled();
    expect(conversationService.findOrCreateConversation).not.toHaveBeenCalled();
    expect(aiCounter.evaluate).not.toHaveBeenCalled();
    expect(out.content).toBe('Ahora mismo no puedo atenderte por aquí. Puedes llamar al salón al +34123456789.');
  });

  describe('a salon not set up for bookings yet (onboarding B)', () => {
    it.each([
      ['no service it takes online', (p: any) => p.service.findFirst.mockResolvedValue(null)],
      ['nobody active to book with', (p: any) => p.professional.findFirst.mockResolvedValue(null)],
    ])('%s: a fixed reply with the phone, no model call, nothing counted', async (_label, notReady) => {
      for (const channel of ['web', 'whatsapp', 'instagram']) {
        const generateResponse = jest.fn();
        const { svc, prismaStub, conversationService, aiCounter, channelRegistry } = buildService({ generateResponse }) as any;
        notReady(prismaStub);

        const out: any = await send(svc, 'Quiero una cita', { channel });

        expect(out.content).toBe('Hola, el salón todavía está preparando sus reservas online. Puedes llamar al +34123456789.');
        expect(out.id).toBe('salon-not-ready');
        expect(generateResponse).not.toHaveBeenCalled();
        expect(aiCounter.evaluate).not.toHaveBeenCalled();
        expect(aiCounter.increment).not.toHaveBeenCalled();
        expect(conversationService.findOrCreateConversation).not.toHaveBeenCalled();
        expect(channelRegistry.send).not.toHaveBeenCalled();
      }
    });

    it('asks only about services taken online and active professionals', async () => {
      const { svc, prismaStub } = buildService({ generateResponse: jest.fn().mockResolvedValue(ok('¡Hola!')) }) as any;
      await send(svc, 'hola');
      const serviceWhere = prismaStub.service.findFirst.mock.calls[0][0].where;
      expect(serviceWhere).toMatchObject({ tenantId: TENANT_ID, isActive: true, isOnlineBookable: true });
      expect(prismaStub.professional.findFirst.mock.calls[0][0].where).toMatchObject({ tenantId: TENANT_ID, isActive: true });
    });

    it('without a phone, just the sentence', async () => {
      const generateResponse = jest.fn();
      const { svc, prismaStub } = buildService({ generateResponse }) as any;
      prismaStub.tenant.findUnique.mockResolvedValue({ ...SAMPLE_TENANT, phone: '  ' });
      prismaStub.professional.findFirst.mockResolvedValue(null);

      const out: any = await send(svc, 'hola');

      expect(out.content).toBe('Hola, el salón todavía está preparando sus reservas online.');
      expect(generateResponse).not.toHaveBeenCalled();
    });

    it('a failed readiness lookup does not silence the receptionist', async () => {
      const generateResponse = jest.fn().mockResolvedValue(ok('¡Hola!'));
      const { svc, prismaStub } = buildService({ generateResponse }) as any;
      prismaStub.professional.findFirst.mockRejectedValue(new Error('db down'));

      const out: any = await send(svc, 'hola');

      expect(generateResponse).toHaveBeenCalledTimes(1);
      expect(out.content).toBe('¡Hola!');
    });
  });

  it('sends server notes as system notes, never inside the client message', async () => {
    const generateResponse = jest.fn().mockResolvedValue(ok('¿Me dices tu nombre?'));
    const { svc, llmService } = buildService({ generateResponse });

    await send(svc, 'Quiero reservar', { channel: 'whatsapp', metadata: { clientPhone: '+34600111222' } });

    const [prompt, , , , options] = llmService.generateResponse.mock.calls[0];
    expect(prompt).toBe('Quiero reservar');
    expect(options.systemNotes).toContain('+34600111222');
  });

  it('does not promise that someone from the team will get in touch after a complaint', async () => {
    const generateResponse = jest.fn().mockResolvedValue(ok('Siento mucho lo ocurrido.'));
    const { svc, llmService } = buildService({ generateResponse, analysisIntent: ChatIntent.COMPLAINT });

    await send(svc, 'El corte quedó fatal');

    const [prompt, , , , options] = llmService.generateResponse.mock.calls[0];
    expect(prompt).toBe('El corte quedó fatal');
    expect(options.systemNotes).toContain('+34123456789');
    expect(options.systemNotes).toMatch(/No digas que alguien del equipo se pondrá en contacto/);
  });

  it('cap reached: the salon phone instead of "le paso tu mensaje al equipo"', async () => {
    const { svc } = buildService({
      generateResponse: jest.fn(),
      fairUse: { allowed: false, reason: 'cap_exceeded', used: 500, cap: 500, fairUseAction: 'degrade' },
    });

    const out: any = await send(svc, 'hola');

    expect(out.content).toBe('Ahora mismo no puedo atenderte por aquí. Puedes llamar al salón al +34123456789.');
  });
});

describe('VirtualReceptionistService orchestrator (L-2) -- the salon in the loop (D15)', () => {
  const ok = (text: string) => ({ id: 'r', text, provider: LLMProvider.ANTHROPIC, model: 'm', usage: {}, timestamp: new Date(), latency: 1 });
  const send = (svc: any, message: string, extra: Record<string, unknown> = {}) =>
    svc.sendMessage({ clientId: 'visitor-1', salonId: TENANT_ID, message, channel: 'web', ...extra });

  it('a paused conversation keeps her message and does not answer, nor call the model', async () => {
    const generateResponse = jest.fn().mockResolvedValue(ok('hola'));
    const { svc, prismaStub, conversationService, channelRegistry, aiCounter } = buildService({ generateResponse }) as any;
    prismaStub.chatConversation.findUnique.mockResolvedValue({ context: {}, assistantPausedAt: new Date() });

    const out: any = await send(svc, '¿Me llamáis?');

    expect(out).toMatchObject({ id: 'c-1', content: '', paused: true });
    expect(generateResponse).not.toHaveBeenCalled();
    expect(aiCounter.evaluate).not.toHaveBeenCalled();
    expect(channelRegistry.send).not.toHaveBeenCalled();
    expect(conversationService.addMessage).toHaveBeenCalledWith('c-1', expect.objectContaining({ role: 'user', content: '¿Me llamáis?' }));
  });

  it('tells the salon when she asks for a person, and gives the model a note without promises', async () => {
    const generateResponse = jest.fn().mockResolvedValue(ok('Puedes llamar al salón al +34123456789.'));
    const { svc, inbox } = buildService({ generateResponse }) as any;

    await send(svc, 'Quiero hablar con una persona, por favor');

    expect(inbox.flagAttention).toHaveBeenCalledWith(TENANT_ID, 'c-1', 'client_asked_person');
    const notes: string = generateResponse.mock.calls[0][4].systemNotes;
    expect(notes).toContain('Ya se ha avisado al salón');
    expect(notes).toContain('no prometas');
    expect(notes).toContain('+34123456789');
  });

  it('the model can tell the salon with request_salon_attention', async () => {
    let toolResult: any;
    const generateResponse = jest.fn().mockImplementation(async (_p: string, _h: any, _s: any, _f: any, opts: any) => {
      toolResult = await opts.executeTool('request_salon_attention', { reason: 'cannot_answer' });
      return ok('Eso no lo sé. Puedes llamar al salón al +34123456789.');
    });
    const { svc, inbox } = buildService({ generateResponse }) as any;

    await send(svc, '¿Hacéis micropigmentación de cejas con anestesia?');

    expect(inbox.flagAttention).toHaveBeenCalledWith(TENANT_ID, 'c-1', 'assistant_could_not_answer');
    expect(toolResult).toMatchObject({ notified: true });
    expect(toolResult.next).toMatch(/never promise/);
  });

  it('tells the salon when the assistant fails to answer', async () => {
    const generateResponse = jest.fn().mockRejectedValue(new Error('overloaded'));
    const { svc, inbox } = buildService({ generateResponse }) as any;

    await send(svc, 'hola');

    expect(inbox.flagAttention).toHaveBeenCalledWith(TENANT_ID, 'c-1', 'assistant_could_not_answer');
  });

  it('an ordinary question tells nobody', async () => {
    const { svc, inbox } = buildService({ generateResponse: jest.fn().mockResolvedValue(ok('Abrimos a las 9.')) }) as any;
    await send(svc, '¿A qué hora abrís?');
    expect(inbox.flagAttention).not.toHaveBeenCalled();
  });
});
