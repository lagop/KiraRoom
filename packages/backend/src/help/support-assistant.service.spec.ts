import { SupportAssistantService, SUPPORT_LIMITS, supportCaseFrom } from './support-assistant.service';
import { buildSupportSystemPrompt } from './support-assistant-prompt';

/**
 * The support assistant: one model call with the help search and the case
 * proposal, nothing stored, limits per person and salon, and a case only
 * ever sent by the person.
 */

function make(opts: {
  llm?: (prompt: string, history: unknown[], tenantId: string, fb: unknown, o: any) => Promise<any>;
  counter?: () => number;
  overCap?: boolean;
} = {}) {
  let n = 0;
  const redis = { increment: jest.fn(async () => (opts.counter ? opts.counter() : ++n)) };
  const prisma = { tenant: { findUnique: jest.fn(async () => ({ name: 'Salón Aurora', subscriptionStatus: 'trialing' })) } };
  const flags = { getContext: jest.fn(async () => ({ plan: 'pro' })) };
  const llm = {
    generateResponse: jest.fn(
      opts.llm ?? (async () => ({ text: 'Respuesta', model: 'm', usage: {} })),
    ),
  };
  const bugReports = { submit: jest.fn(async () => 'report-id') };
  const tiers = {
    isOverCostCap: jest.fn(async () => !!opts.overCap),
    recordCost: jest.fn(async () => undefined),
  };
  const service = new SupportAssistantService(prisma as any, redis as any, flags as any, llm as any, bugReports as any, tiers as any);
  return { service, redis, llm, bugReports, tiers };
}

const USER = { id: 'u1', tenantId: 't1', role: 'owner', email: 'salon@example.com' };

describe('supportCaseFrom', () => {
  it('keeps subject and summary, cut to size, and a known category', () => {
    const c = supportCaseFrom({ subject: '  No cuadra la caja  ', summary: 'x'.repeat(2000), category: 'error' });
    expect(c?.subject).toBe('No cuadra la caja');
    expect(c?.summary.length).toBe(1500);
    expect(c?.category).toBe('error');
  });

  it('an unknown category becomes «otro»; no subject or summary, no case', () => {
    expect(supportCaseFrom({ subject: 'a', summary: 'b', category: 'hack' })?.category).toBe('otro');
    expect(supportCaseFrom({ subject: '', summary: 'b', category: 'error' })).toBeNull();
    expect(supportCaseFrom(null)).toBeNull();
  });
});

describe('support prompt', () => {
  it('names the salon, the plan and the trial, and the case tool', () => {
    const p = buildSupportSystemPrompt({ salonName: 'Salón Aurora', plan: 'pro', inTrial: true, role: 'staff' });
    expect(p).toContain('Salón Aurora');
    expect(p).toContain('Pro (en prueba gratuita)');
    expect(p).toContain('propose_support_case');
    expect(p).toContain('la dirección del salón');
  });
});

describe('SupportAssistantService.ask', () => {
  it('runs the model with the support prompt, the two tools and the conversation before the question', async () => {
    const { service, llm } = make();
    const res = await service.ask(USER, [
      { role: 'user', content: 'hola' },
      { role: 'assistant', content: '¿En qué te ayudo?' },
      { role: 'user', content: '¿Cómo muevo una cita?' },
    ]);
    expect(res.reply).toBe('Respuesta');
    const [prompt, history, tenantId, , options] = llm.generateResponse.mock.calls[0] as any[];
    expect(prompt).toBe('¿Cómo muevo una cita?');
    expect(history).toEqual([
      { role: 'user', content: 'hola' },
      { role: 'assistant', content: '¿En qué te ayudo?' },
    ]);
    expect(tenantId).toBe('t1');
    expect(options.tools.map((t: any) => t.name)).toEqual(['search_help', 'propose_support_case']);
    expect(options.systemPromptOverride).toContain('Salón Aurora');
  });

  // A record id like the panel sends (an obvious placeholder, not a secret).
  const CLIENT_ID = '00000000-0000-4000-8000-000000000001';

  it('adds the screen to the question only: the system prompt stays byte-identical (prompt cache)', async () => {
    const { service, llm } = make();
    const question = [{ role: 'user' as const, content: '¿Qué es esto?' }];
    await service.ask(USER, question);
    await service.ask(USER, question, {
      path: `/dashboard/clients/${CLIENT_ID}`,
      screen: 'Ficha de clienta',
      clientId: CLIENT_ID,
    });
    const [plainPrompt, , , , plain] = llm.generateResponse.mock.calls[0] as any[];
    const [prompt, history, , , withPage] = llm.generateResponse.mock.calls[1] as any[];
    expect(plainPrompt).toBe('¿Qué es esto?');
    expect(withPage.systemPromptOverride).toBe(plain.systemPromptOverride);
    expect(withPage.systemPromptOverride).not.toContain('Ficha de clienta');
    expect(prompt).toBe(
      `(La persona está en la pantalla «Ficha de clienta» (/dashboard/clients/${CLIENT_ID}), ` +
        `id de la clienta: ${CLIENT_ID}.)\n¿Qué es esto?`,
    );
    expect(prompt.split('\n')).toHaveLength(2);
    expect(history).toEqual([]);
  });

  it('search_help returns articles with their link, and the answer lists the ones it used', async () => {
    let toolResult: any;
    const { service } = make({
      llm: async (_p, _h, _t, _f, o) => {
        toolResult = await o.executeTool('search_help', { query: 'cierre de caja' });
        return { text: 'Así se hace.', model: 'm', usage: {} };
      },
    });
    const res = await service.ask(USER, [{ role: 'user', content: '¿cómo cierro la caja?' }]);
    expect(toolResult.results.length).toBeGreaterThan(0);
    expect(toolResult.results[0].url).toBe(`/dashboard/ayuda/${toolResult.results[0].slug}`);
    expect(res.articles.length).toBeGreaterThan(0);
    expect(res.supportCase).toBeNull();
  });

  it('a proposed case comes back to the panel and is NOT sent', async () => {
    const { service, bugReports } = make({
      llm: async (_p, _h, _t, _f, o) => {
        await o.executeTool('propose_support_case', { subject: 'Cobro doble', summary: 'Me habéis cobrado dos veces este mes.', category: 'cobros' });
        return { text: 'Te he preparado el caso.', model: 'm', usage: {} };
      },
    });
    const res = await service.ask(USER, [{ role: 'user', content: 'me habéis cobrado dos veces' }]);
    expect(res.supportCase).toEqual({ subject: 'Cobro doble', summary: 'Me habéis cobrado dos veces este mes.', category: 'cobros' });
    expect(bugReports.submit).not.toHaveBeenCalled();
  });

  it('the last message must be the question', async () => {
    const { service } = make();
    await expect(service.ask(USER, [{ role: 'assistant', content: 'hola' }])).rejects.toThrow();
  });

  it('over the limit: no model call, an honest reply', async () => {
    const { service, llm } = make({ counter: () => SUPPORT_LIMITS.perUserPerMinute + 1 });
    const res = await service.ask(USER, [{ role: 'user', content: 'hola' }]);
    expect(llm.generateResponse).not.toHaveBeenCalled();
    expect(res.reply).toMatch(/muchas preguntas/);
  });

  it('a failed model call answers with a message, not an error', async () => {
    const { service } = make({ llm: async () => { throw new Error('boom'); } });
    const res = await service.ask(USER, [{ role: 'user', content: 'hola' }]);
    expect(res.reply).toMatch(/ha fallado/);
  });

  it('spends from the monthly AI budget it shares with the Copilot', async () => {
    const usage = { promptTokens: 3000, completionTokens: 400 };
    const { service, tiers } = make({ llm: async () => ({ text: 'Así.', model: 'claude-haiku-5-5', usage }) });
    await service.ask(USER, [{ role: 'user', content: '¿cómo cierro la caja?' }]);
    expect(tiers.isOverCostCap).toHaveBeenCalledWith('t1');
    expect(tiers.recordCost).toHaveBeenCalledWith('t1', 'claude-haiku-5-5', usage);
  });

  it('past the shared monthly budget: no model call, and it says why', async () => {
    const { service, llm, tiers } = make({ overCap: true });
    const res = await service.ask(USER, [{ role: 'user', content: 'hola' }]);
    expect(llm.generateResponse).not.toHaveBeenCalled();
    expect(tiers.recordCost).not.toHaveBeenCalled();
    expect(res.reply).toMatch(/comparten el copiloto y el asistente de Ayuda/);
    expect(res.reply).toMatch(/día 1/);
  });

  it('what a failed call had already spent still counts', async () => {
    const usage = { promptTokens: 2000 };
    const { service, tiers } = make({
      llm: async () => { throw Object.assign(new Error('boom'), { usage, model: 'claude-haiku-5-5' }); },
    });
    await service.ask(USER, [{ role: 'user', content: 'hola' }]);
    expect(tiers.recordCost).toHaveBeenCalledWith('t1', 'claude-haiku-5-5', usage);
  });
});

describe('SupportAssistantService.sendCase', () => {
  it('files a support report with the conversation, under the signed-in account', async () => {
    const { service, bugReports } = make();
    const id = await service.sendCase(USER, {
      subject: 'No llegan los recordatorios',
      summary: 'Desde ayer no salen.',
      category: 'error',
      messages: [
        { role: 'user', content: 'no llegan' },
        { role: 'assistant', content: 'Te preparo el caso.' },
      ],
      currentUrl: 'https://app.kiraroom.com/dashboard/ayuda',
    });
    expect(id).toBe('report-id');
    const input = (bugReports.submit.mock.calls[0] as any[])[0];
    expect(input.kind).toBe('support');
    expect(input.subject).toBe('[Soporte · Algo falla] No llegan los recordatorios');
    expect(input.tenantId).toBe('t1');
    expect(input.authorId).toBe('u1');
    expect(input.accountEmail).toBe('salon@example.com');
    expect(input.context.transcript).toEqual([
      { role: 'salón', text: 'no llegan' },
      { role: 'asistente', text: 'Te preparo el caso.' },
    ]);
  });
});
