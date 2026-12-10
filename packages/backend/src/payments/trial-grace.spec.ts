import {
  TRIAL_GRACE_DAYS,
  hasTrialAccess,
  inTrialGrace,
  trialAccessUntil,
} from '@kira/shared';
import { checkoutTrialEnd, liveStatusFor } from './plan-activation';
import {
  GRACE_LAST_DAY_LOG_DAYS,
  GRACE_STARTED_LOG_DAYS,
  TrialExpiryScheduler,
  graceNoticeDue,
} from './trial-expiry.scheduler';
import { SubscriptionsService } from './services/subscriptions.service';
import { FeatureFlagService } from '../common/feature-flags/feature-flag.service';
import { AiConversationCounterService } from '../virtual-receptionist/services/ai-conversation-counter.service';
import {
  AssistantTierService,
  COPILOT_DAILY_QUESTIONS,
  COPILOT_TRIAL_DAILY_QUESTIONS,
} from '../assistant/assistant-tier.service';
import { isReadOnlyStatus } from '../common/guards/read-only-tenant.guard';
import { EmailService } from '../notifications/services/email.service';

/**
 * The 3-day margin after the trial (TRIAL_GRACE_DAYS): the salon stays
 * `trialing` and keeps working exactly as in the trial until trialEnd + 3
 * days; then BillingScheduler.expireTrials makes it read-only (its spec is
 * read-only-emails.spec.ts). Two emails go out in between.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = new Date('2026-12-10T12:00:00Z');

function subscriptions(prisma: any = {}) {
  return new SubscriptionsService(prisma, { get: () => undefined } as any, { client: () => null, current: () => ({ taxEnabled: false }) } as any);
}

describe('the grace rule (@kira/shared)', () => {
  const trialEnd = new Date('2026-12-10T09:30:00Z');

  it('is 3 days', () => {
    expect(TRIAL_GRACE_DAYS).toBe(3);
  });

  it('trialAccessUntil = trialEnd + 3 days, from a Date or an ISO string; null without a valid end', () => {
    expect(trialAccessUntil(trialEnd)?.toISOString()).toBe('2026-12-13T09:30:00.000Z');
    expect(trialAccessUntil(trialEnd.toISOString())?.toISOString()).toBe('2026-12-13T09:30:00.000Z');
    expect(trialAccessUntil(null)).toBeNull();
    expect(trialAccessUntil(undefined)).toBeNull();
    expect(trialAccessUntil('not a date')).toBeNull();
  });

  it('hasTrialAccess: trialing, before the end of the margin', () => {
    expect(hasTrialAccess('trialing', trialEnd, new Date(trialEnd.getTime() - DAY))).toBe(true);
    expect(hasTrialAccess('trialing', trialEnd, new Date(trialEnd.getTime() + DAY))).toBe(true);
    expect(hasTrialAccess('trialing', trialEnd, new Date(trialEnd.getTime() + 3 * DAY - 1))).toBe(true);
    expect(hasTrialAccess('trialing', trialEnd, new Date(trialEnd.getTime() + 3 * DAY))).toBe(false);
    expect(hasTrialAccess('active', trialEnd, new Date(trialEnd.getTime() - DAY))).toBe(false);
    expect(hasTrialAccess('cancelled', trialEnd, new Date(trialEnd.getTime() + DAY))).toBe(false);
    expect(hasTrialAccess('trialing', null, NOW)).toBe(false);
  });

  it('inTrialGrace: only between trialEnd and the end of the margin', () => {
    expect(inTrialGrace('trialing', trialEnd, new Date(trialEnd.getTime() - 1))).toBe(false);
    expect(inTrialGrace('trialing', trialEnd, trialEnd)).toBe(true);
    expect(inTrialGrace('trialing', trialEnd, new Date(trialEnd.getTime() + 2 * DAY))).toBe(true);
    expect(inTrialGrace('trialing', trialEnd, new Date(trialEnd.getTime() + 3 * DAY))).toBe(false);
    expect(inTrialGrace('active', trialEnd, new Date(trialEnd.getTime() + DAY))).toBe(false);
    expect(inTrialGrace('trialing', undefined, NOW)).toBe(false);
  });
});

describe('during the margin the salon works as in the trial', () => {
  const inGrace = { plan: 'esencial', subscriptionStatus: 'trialing', trialEnd: new Date(Date.now() - DAY) };
  const pastGrace = { ...inGrace, trialEnd: new Date(Date.now() - 3 * DAY - HOUR) };

  it('is not read-only: the status stays trialing', () => {
    expect(isReadOnlyStatus('trialing')).toBe(false);
  });

  it('feature flags: Pro, in trial; past the margin, the stored plan', async () => {
    const row = (t: any) => ({ id: 't1', ...t, addons: {}, tenantAddOns: [], locations: [], aiConversationsUsed: 0, aiFairUseAction: 'degrade', aiConversationsResetAt: null });
    const prisma: any = { tenant: { findUnique: jest.fn().mockResolvedValue(row(inGrace)) } };
    const flags = new FeatureFlagService(prisma, subscriptions());
    const ctx = await flags.getContext('t1');
    expect(ctx).toMatchObject({ plan: 'pro', inTrial: true });
    prisma.tenant.findUnique.mockResolvedValue(row(pastGrace));
    expect(await flags.getContext('t1')).toMatchObject({ plan: 'esencial', inTrial: false });
  });

  it('the receptionist keeps the trial cap (500), not the stored plan\'s', async () => {
    const prisma: any = { tenant: { findUnique: jest.fn().mockResolvedValue({ ...inGrace, maxLocations: 1, tenantAddOns: [] }) } };
    const svc = new AiConversationCounterService(prisma, { get: () => undefined } as any, subscriptions(), { counter: () => ({ inc: () => undefined }) } as any);
    await expect(svc.getEffectiveCap('t1')).resolves.toBe(500);
  });

  it('the copilot keeps the trial\'s daily questions; past the margin, the normal ones', async () => {
    const prisma: any = { tenant: { findUnique: jest.fn().mockResolvedValue(inGrace) } };
    const tier = new AssistantTierService(prisma, {} as any, { get: () => undefined } as any);
    await expect(tier.dailyQuestionCap('t1')).resolves.toBe(COPILOT_TRIAL_DAILY_QUESTIONS);
    prisma.tenant.findUnique.mockResolvedValue(pastGrace);
    await expect(tier.dailyQuestionCap('t1')).resolves.toBe(COPILOT_DAILY_QUESTIONS);
  });

  it('a salon that cancelled itself during the margin goes back to the trial on reactivating', async () => {
    const update = jest.fn();
    const prisma: any = {
      tenant: { findUnique: jest.fn().mockResolvedValue({ ...inGrace, id: 't1', subscriptionStatus: 'cancelled' }), update },
    };
    const out = await subscriptions(prisma).reactivateSubscription('t1');
    expect(out).toMatchObject({ status: 'trialing', checkoutUrl: null });
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ subscriptionStatus: 'trialing' }) }));
  });
});

describe('checkout during the margin charges at once', () => {
  const tenant = { subscriptionStatus: 'trialing', trialEnd: new Date(NOW.getTime() - DAY) };

  it('no trial_end goes to Stripe (it would be in the past)', () => {
    expect(checkoutTrialEnd(tenant, NOW)).toBeUndefined();
    // On the margin's last hour too.
    expect(checkoutTrialEnd({ ...tenant, trialEnd: new Date(NOW.getTime() - 3 * DAY + HOUR) }, NOW)).toBeUndefined();
  });

  it('still delays the first charge in the trial itself, with more than 49 hours left', () => {
    const end = new Date(NOW.getTime() + 5 * DAY);
    expect(checkoutTrialEnd({ subscriptionStatus: 'trialing', trialEnd: end }, NOW)).toBe(Math.floor(end.getTime() / 1000));
  });

  it('the paid plan starts at once: the salon becomes active, not trialing', () => {
    expect(liveStatusFor(tenant, { status: 'active', trialEnd: undefined }, NOW)).toBe('active');
  });
});

describe('the margin emails: when each is due', () => {
  const trialEnd = new Date('2026-12-10T09:30:00Z');
  const at = (ms: number) => new Date(trialEnd.getTime() + ms);

  it('nothing before the trial ends', () => {
    expect(graceNoticeDue(trialEnd, at(-1))).toBeNull();
  });

  it('"started" from trialEnd, for 24 hours (whatever hour the trial ended at)', () => {
    expect(graceNoticeDue(trialEnd, at(0))).toBe('started');
    expect(graceNoticeDue(trialEnd, at(23 * HOUR))).toBe('started');
    expect(graceNoticeDue(trialEnd, at(DAY))).toBeNull();
  });

  it('"last_day" in the 24 hours before the margin ends; nothing after', () => {
    expect(graceNoticeDue(trialEnd, at(2 * DAY - 1))).toBeNull();
    expect(graceNoticeDue(trialEnd, at(2 * DAY))).toBe('last_day');
    expect(graceNoticeDue(trialEnd, at(3 * DAY - 1))).toBe('last_day');
    expect(graceNoticeDue(trialEnd, at(3 * DAY))).toBeNull();
  });

  it('logged as 0 and -3 in trial_notification_logs, apart from T-3/T-1', () => {
    expect(GRACE_STARTED_LOG_DAYS).toBe(0);
    expect(GRACE_LAST_DAY_LOG_DAYS).toBe(-3);
  });
});

describe('TrialExpiryScheduler.sendGraceNotices', () => {
  class FixedScheduler extends TrialExpiryScheduler {
    nowValue = NOW;
    protected now(): Date {
      return this.nowValue;
    }
  }

  function setup(tenants: any[], opts: { send?: jest.Mock; owner?: any } = {}) {
    const logs = new Map<string, any>();
    const prisma: any = {
      tenant: {
        findMany: jest.fn(async (args: any) => {
          const or = args.where.OR as any[];
          return tenants.filter(
            (t) =>
              t.subscriptionStatus === args.where.subscriptionStatus &&
              (t.stripeSubscriptionId ?? null) === args.where.stripeSubscriptionId &&
              (t.deletedAt ?? null) === args.where.deletedAt &&
              (t.blockedAt ?? null) === args.where.blockedAt &&
              !!t.isInternal === args.where.isInternal &&
              or.some((c) => t.trialEnd > c.trialEnd.gt && t.trialEnd <= c.trialEnd.lte),
          );
        }),
      },
      user: {
        findFirst: jest.fn(async () => ('owner' in opts ? opts.owner : { email: 'direccion@salon.test', firstName: 'Lucía' })),
      },
      trialNotificationLog: {
        create: jest.fn(async (args: any) => {
          const key = `${args.data.tenantId}|${args.data.daysLeft}|${args.data.trialEnd.toISOString()}`;
          if (logs.has(key)) throw Object.assign(new Error('unique'), { code: 'P2002' });
          const row = { id: `log-${logs.size + 1}`, key, ...args.data };
          logs.set(key, row);
          return { id: row.id };
        }),
        update: jest.fn(async (args: any) => {
          for (const row of logs.values()) if (row.id === args.where.id) Object.assign(row, args.data);
        }),
        delete: jest.fn(async (args: any) => {
          for (const [k, row] of logs) if (row.id === args.where.id) logs.delete(k);
        }),
      },
    };
    const sendStarted = opts.send ?? jest.fn(async () => ({ success: true, id: 'resend-1' }));
    const sendLastDay = jest.fn(async () => ({ success: true, id: 'resend-2' }));
    const email: any = { sendTrialGraceStarted: sendStarted, sendTrialGraceLastDay: sendLastDay };
    const config: any = { get: (k: string) => (k === 'APP_BASE_URL' ? 'https://app.test' : undefined) };
    const scheduler = new FixedScheduler(prisma, email, config);
    return { scheduler, prisma, logs, sendStarted, sendLastDay };
  }

  const salon = (over: any = {}) => ({
    id: 't1',
    name: 'Salón Lucía',
    subscriptionStatus: 'trialing',
    trialEnd: new Date(NOW.getTime() - 2 * HOUR),
    timezone: 'Europe/Madrid',
    ...over,
  });

  it('sends "started" once to a salon whose trial ended 2 hours ago, with the dates and the billing link', async () => {
    const { scheduler, sendStarted, logs } = setup([salon()]);
    await scheduler.sendGraceNotices();
    expect(sendStarted).toHaveBeenCalledTimes(1);
    expect(sendStarted).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'direccion@salon.test',
        tenantName: 'Salón Lucía',
        accessUntil: new Date(NOW.getTime() - 2 * HOUR + 3 * DAY),
        billingUrl: 'https://app.test/dashboard/billing',
        timeZone: 'Europe/Madrid',
      }),
    );
    expect([...logs.values()][0]).toMatchObject({ daysLeft: 0, resendId: 'resend-1' });

    // The next hour: already claimed, nothing more.
    await scheduler.sendGraceNotices();
    expect(sendStarted).toHaveBeenCalledTimes(1);
  });

  it('a trial that ended at any hour gets it in the next hourly run', async () => {
    const { scheduler, sendStarted } = setup([salon({ trialEnd: new Date(NOW.getTime() - 59 * 60_000) })]);
    await scheduler.sendGraceNotices();
    expect(sendStarted).toHaveBeenCalledTimes(1);
  });

  it('sends "last_day" once, about 24 hours before the margin ends', async () => {
    const { scheduler, sendStarted, sendLastDay, logs } = setup([salon({ trialEnd: new Date(NOW.getTime() - 2 * DAY - HOUR) })]);
    await scheduler.sendGraceNotices();
    await scheduler.sendGraceNotices();
    expect(sendStarted).not.toHaveBeenCalled();
    expect(sendLastDay).toHaveBeenCalledTimes(1);
    expect([...logs.values()][0]).toMatchObject({ daysLeft: -3 });
  });

  it('nothing in the middle of the margin, before the trial ends or after the margin', async () => {
    const { scheduler, sendStarted, sendLastDay } = setup([
      salon({ id: 'a', trialEnd: new Date(NOW.getTime() - 36 * HOUR) }),
      salon({ id: 'b', trialEnd: new Date(NOW.getTime() + HOUR) }),
      salon({ id: 'c', trialEnd: new Date(NOW.getTime() - 3 * DAY - HOUR) }),
    ]);
    await scheduler.sendGraceNotices();
    expect(sendStarted).not.toHaveBeenCalled();
    expect(sendLastDay).not.toHaveBeenCalled();
  });

  it('skips salons that chose a plan, are blocked, deleted or internal', async () => {
    const { scheduler, sendStarted, prisma } = setup([
      salon({ id: 'paid', stripeSubscriptionId: 'sub_1' }),
      salon({ id: 'blocked', blockedAt: new Date() }),
      salon({ id: 'deleted', deletedAt: new Date() }),
      salon({ id: 'internal', isInternal: true }),
      salon({ id: 'active', subscriptionStatus: 'active' }),
    ]);
    await scheduler.sendGraceNotices();
    expect(sendStarted).not.toHaveBeenCalled();
    expect(prisma.tenant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          subscriptionStatus: 'trialing',
          stripeSubscriptionId: null,
          deletedAt: null,
          blockedAt: null,
          isInternal: false,
        }),
      }),
    );
  });

  it('a failed send releases the claim, so the next hour retries', async () => {
    const send = jest
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'resend down' })
      .mockResolvedValueOnce({ success: true, id: 'resend-9' });
    const { scheduler, logs } = setup([salon()], { send });
    await scheduler.sendGraceNotices();
    expect(logs.size).toBe(0);
    await scheduler.sendGraceNotices();
    expect(send).toHaveBeenCalledTimes(2);
    expect(logs.size).toBe(1);
  });

  it('a bounced address is not retried every hour', async () => {
    const send = jest.fn().mockResolvedValue({ success: false, skipped: true, error: 'email_bounced' });
    const { scheduler, logs } = setup([salon()], { send });
    await scheduler.sendGraceNotices();
    await scheduler.sendGraceNotices();
    expect(send).toHaveBeenCalledTimes(1);
    expect(logs.size).toBe(1);
  });

  it('no owner email: nothing sent, nothing claimed', async () => {
    const { scheduler, sendStarted, logs } = setup([salon()], { owner: null });
    await scheduler.sendGraceNotices();
    expect(sendStarted).not.toHaveBeenCalled();
    expect(logs.size).toBe(0);
  });
});

describe('the margin emails: texts', () => {
  function emailService() {
    const sent: any[] = [];
    const svc: any = Object.create(EmailService.prototype);
    svc.shouldSkipBouncedUser = async () => false;
    svc.sendEmail = async (opts: any) => {
      sent.push(opts);
      return { success: true, id: 'e1' };
    };
    return { svc: svc as EmailService, sent };
  }

  it('"started": subject, the two dates in the salon\'s zone, bookings keep coming, one «Elegir plan» button', async () => {
    const { svc, sent } = emailService();
    await svc.sendTrialGraceStarted({
      to: 'direccion@salon.test',
      firstName: 'Lucía',
      tenantName: 'Salón <Lucía>',
      trialEnd: new Date('2026-12-10T09:30:00Z'),
      accessUntil: new Date('2026-12-13T09:30:00Z'),
      billingUrl: 'https://app.test/dashboard/billing',
      timeZone: 'Europe/Madrid',
    });
    const m = sent[0];
    expect(m.subject).toBe('Tu prueba ha terminado: tienes 3 días para elegir plan');
    expect(m.html).toContain('terminó el <strong>10 de diciembre de 2026</strong>');
    expect(m.html).toContain('Hasta el <strong>13 de diciembre de 2026 a las 10:30</strong> todo sigue funcionando');
    expect(m.html).toContain('sigue aceptando reservas');
    expect(m.html).toContain('modo lectura');
    expect(m.html).toContain('Salón &lt;Lucía&gt;');
    expect(m.html.match(/href=/g)).toHaveLength(1);
    expect(m.html).toContain('href="https://app.test/dashboard/billing"');
    expect(m.html).toContain('Elegir plan');
    expect(m.text).toContain('Elegir plan: https://app.test/dashboard/billing');
  });

  it('"last_day": «Mañana tu cuenta pasa a modo lectura», or «Hoy» when the margin ends the same day', async () => {
    const { svc, sent } = emailService();
    const base = {
      to: 'direccion@salon.test',
      tenantName: 'Salón Lucía',
      accessUntil: new Date('2026-12-13T09:30:00Z'),
      billingUrl: 'https://app.test/dashboard/billing',
      timeZone: 'Europe/Madrid',
    };
    await svc.sendTrialGraceLastDay({ ...base, now: new Date('2026-12-12T10:00:00Z') });
    expect(sent[0].subject).toBe('Mañana tu cuenta pasa a modo lectura');
    expect(sent[0].html).toContain('El <strong>13 de diciembre de 2026 a las 10:30</strong> tu cuenta pasará a modo lectura');
    expect(sent[0].html).toContain('Elegir plan');
    await svc.sendTrialGraceLastDay({ ...base, accessUntil: new Date('2026-12-12T22:30:00Z'), now: new Date('2026-12-12T00:10:00Z') });
    expect(sent[1].subject).toBe('Hoy tu cuenta pasa a modo lectura');
  });

  it('T-3 and T-1 mention the margin instead of read-only the next day', async () => {
    const { svc, sent } = emailService();
    await svc.sendTrialExpiry({
      to: 'direccion@salon.test',
      tenantName: 'Salón Lucía',
      daysLeft: 1,
      trialEnd: new Date('2026-12-11T09:30:00Z'),
      upgradeUrl: 'https://app.test/dashboard/billing',
    });
    expect(sent[0].subject).toBe('Mañana termina tu prueba gratuita en KiraRoom');
    expect(sent[0].html).toContain('Después tendrás 3 días de margen para elegir plan');
    expect(sent[0].html).not.toContain('Mañana tu cuenta pasará a modo lectura');
  });

  it('the read-only email after the margin says the margin is over too', async () => {
    const { svc, sent } = emailService();
    await svc.sendAccountReadOnly({
      to: 'direccion@salon.test',
      tenantName: 'Salón Lucía',
      reason: 'trial_ended',
      readOnlyUntil: new Date('2027-01-12T09:30:00Z'),
      billingUrl: 'https://app.test/dashboard/billing',
    });
    expect(sent[0].html).toContain('Tu prueba gratuita y los 3 días de margen han terminado sin un plan elegido');
  });
});
