import { isSalonLocalHour } from '../common/salon-clock';
import { formatMoney } from '@kira/shared';
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../common/prisma/prisma.service';
import { clientsWhoRefusedMarketing } from "../consent/marketing-consent";
import { escapeHtml } from '../common/html-escape';
import { EmailService } from '../notifications/services/email.service';
import { CampaignType } from './dto';
import { EmailSuppressionService } from './email-suppression.service';
import { EmailUnsubscribeService } from './email-unsubscribe.service';
import { EmailPacer } from './email-pacer';
import { campaignSender } from './email-campaign-sender.service';
import { EmailQuotaService } from './email-quota.service';
import {
  plainTextPart,
  promotionUsable,
  subjectWithoutPromotion,
  withPreheader,
  withoutPromotion,
} from './campaign-content';
import { MonitoredJob } from "../common/ops-alerts/ops-alert-sink";
import { MARKETING_SENDS_TENANT_WHERE } from "../common/tenancy/send-policy";

/** The hour, on the salon's clock, its re-engagement emails go out. */
export const REENGAGEMENT_LOCAL_HOUR = 8;

@Injectable()
export class EmailCampaignsScheduler {
  private readonly logger = new Logger(EmailCampaignsScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    private readonly suppressions: EmailSuppressionService,
    private readonly unsubscribes: EmailUnsubscribeService,
    private readonly pacer: EmailPacer,
    private readonly quota: EmailQuotaService,
  ) {}

  // Scheduled one-shot campaigns are started by EmailCampaignSender, which
  // sends every campaign in the background, in batches and at a pace.

  /**
   * Cleanup old campaign data
   * Runs daily to clean up analytics data older than 90 days
   */
  @Cron(CronExpression.EVERY_DAY_AT_2AM)
  @MonitoredJob("EmailCampaignsScheduler.cleanupOldCampaignData")
  async cleanupOldCampaignData() {
    this.logger.log('Cleaning up old campaign data...');

    try {
      const ninetyDaysAgo = new Date();
      ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);

      // Delete old analytics
      const analyticsResult = await this.prisma.emailCampaignAnalytics.deleteMany({
        where: {
          createdAt: { lt: ninetyDaysAgo },
        },
      });

      this.logger.log(`Deleted ${analyticsResult.count} old campaign analytics records`);
    } catch (error) {
      this.logger.error(`Campaign cleanup job failed: ${error.message}`);
    }
  }

  /**
   * Re-engagement Campaigns Cron Job
   * Sends re-engagement emails to inactive clients, once a day per salon at
   * REENGAGEMENT_LOCAL_HOUR on the salon's own clock: it runs every hour and
   * takes the salons for which it is that hour. (It used to run once at
   * 06:00 UTC for everyone: 07:00 or 08:00 in Madrid, midnight in Mexico.)
   * Finds clients who haven't visited in X days and sends them personalized emails
   */
  @Cron(CronExpression.EVERY_HOUR)
  @MonitoredJob("EmailCampaignsScheduler.processReengagementCampaigns")
  async processReengagementCampaigns() {
    try {
      // Find all active re-engagement campaigns
      const campaigns = await this.prisma.emailCampaign.findMany({
        where: {
          campaignType: 'reengagement' as CampaignType,
          status: 'active', // Campaigns must be activated manually
          // Not for a deleted, blocked or read-only salon (audit 7 N7, audit 8 D5).
          tenant: MARKETING_SENDS_TENANT_WHERE,
        },
        include: {
          linkedPromotion: true,
          tenant: true,
        },
      });

      const now = new Date();
      const due = campaigns.filter((c) => isSalonLocalHour(now, c.tenant?.timezone, REENGAGEMENT_LOCAL_HOUR));
      if (due.length === 0) return;
      this.logger.log(`Found ${due.length} active re-engagement campaigns due this hour`);

      let totalSent = 0;
      let totalErrors = 0;

      for (const campaign of due) {
        try {
          const result = await this.processReengagementCampaign(campaign);
          totalSent += result.sent;
          totalErrors += result.errors;
        } catch (error) {
          totalErrors++;
          this.logger.error(`Failed to process re-engagement campaign ${campaign.id}: ${error.message}`);
        }
      }

      this.logger.log(`Re-engagement campaigns job completed: ${totalSent} sent, ${totalErrors} errors`);
    } catch (error) {
      this.logger.error(`Re-engagement campaigns job failed: ${error.message}`);
    }
  }

  /**
   * Process a single re-engagement campaign
   * Finds inactive clients and sends them personalized emails
   */
  private async processReengagementCampaign(campaign: any) {
    const inactiveDays = campaign.inactiveDaysThreshold || 30; // Default to 30 days
    const thresholdDate = new Date();
    thresholdDate.setDate(thresholdDate.getDate() - inactiveDays);

    // Find clients who:
    // 1. Are from the same tenant
    // 2. Came at least once (a completed visit) and not in the last X days.
    //    A client who never came is not one to win back: the owner's rule
    //    is that campaigns go only to clients with a completed visit. (A
    //    null lastVisit used to count as inactive, and since nothing filled
    //    it in, every client was.)
    // 3. Have an email address
    // 4. Haven't received a re-engagement email in the last 30 days
    const clients = await this.prisma.client.findMany({
      where: {
        tenantId: campaign.tenantId,
        email: { not: null },
        status: 'active',
        isTest: false,
        lastVisit: { lt: thresholdDate },
      },
    });

    // Not the ones emailed in the last 30 days, not the clients who said no to
    // promotions in their account, and not the addresses that hard-bounced or
    // complained. (The loop below used to walk `clients` instead of this
    // list, so the 30-day rule was computed and ignored.)
    const refused = await clientsWhoRefusedMarketing(this.prisma, campaign.tenantId);
    const suppressed = await this.suppressions.suppressedAmong(
      campaign.tenantId,
      clients.map((c) => c.email),
    );
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const eligibleClients = clients.filter(
      (client) =>
        !refused.has(client.id) &&
        !suppressed.has(String(client.email).toLowerCase()) &&
        (!client.lastReengagementSent || client.lastReengagementSent < thirtyDaysAgo),
    );

    this.logger.log(
      `Campaign ${campaign.id}: ${clients.length} inactive clients, ${eligibleClients.length} eligible`,
    );

    let sent = 0;
    let errors = 0;
    let newRecipients = 0;
    // Re-engagement emails are marketing emails: each takes one of the
    // salon's month (or of its bono). None left: the campaign shows why and
    // tries again at its next daily run; those not written to today are
    // still away and are picked up then.
    const limits = await this.quota.limits(campaign.tenantId);
    let capped = false;

    for (const client of eligibleClients) {
      const slot = await this.quota.reserve(limits);
      if (!slot.ok) {
        await this.quota.pause(campaign.id, limits);
        capped = true;
        break;
      }
      let delivered = false;
      try {
        // Build personalized email content
        const personalization = this.buildReengagementEmailContent(campaign, client);

        // Send the email, with the client's unsubscribe link (LSSI art. 21.2),
        // under the salon's name, replies to the salon, at the shared pace.
        const unsubscribe = this.unsubscribes.link({ kind: 'c', id: client.id });
        const withFooter = this.unsubscribes.withFooter(
          personalization.html,
          campaign.tenant?.name || 'el salón',
          unsubscribe.pageUrl,
        );
        const sender = campaignSender(campaign, campaign.tenant);
        await this.pacer.wait();
        const result = await this.emailService.sendEmail({
          to: client.email,
          subject: personalization.subject,
          html: withPreheader(withFooter, campaign.previewText),
          text: plainTextPart(withFooter),
          fromName: sender.fromName || undefined,
          replyTo: sender.replyTo,
          headers: unsubscribe.headers,
          tags: [
            { name: 'tenant_id', value: campaign.tenantId },
            { name: 'campaign_id', value: campaign.id },
          ],
        });

        if (result.success) {
          delivered = true;
          // Update client's lastReengagementSent date
          await this.prisma.client.update({
            where: { id: client.id },
            data: { lastReengagementSent: new Date() },
          });

          // The recipient row carries Resend's id, which is how delivery,
          // clicks and bounces find their way back to this campaign.
          // A client is on a campaign's list once: a later re-engagement
          // email to her updates her row to the latest send.
          const key = { campaignId_clientId: { campaignId: campaign.id, clientId: client.id } };
          const row = {
            email: client.email,
            name: `${client.firstName} ${client.lastName}`,
            status: 'sent',
            sentAt: new Date(),
            messageId: result.id,
          };
          const existing = await this.prisma.emailCampaignRecipient.findUnique({ where: key, select: { id: true } });
          if (existing) {
            await this.prisma.emailCampaignRecipient.update({
              where: { id: existing.id },
              data: {
                ...row,
                deliveredAt: null,
                openedAt: null,
                clickedAt: null,
                bouncedAt: null,
                complainedAt: null,
                unsubscribedAt: null,
                errorMessage: null,
              },
            });
          } else {
            await this.prisma.emailCampaignRecipient.create({
              data: { campaignId: campaign.id, clientId: client.id, ...row },
            });
            newRecipients++;
          }

          sent++;
        } else {
          errors++;
          this.logger.warn(`Failed to send re-engagement email to client ${client.id}: ${result.error}`);
        }
      } catch (error) {
        errors++;
        this.logger.error(`Error sending re-engagement email to client ${client.id}: ${error.message}`);
      } finally {
        // Not sent: the email goes back to the month (or the bono).
        if (!delivered) await this.quota.release(slot);
      }
    }
    // A run that was not stopped by the cap clears an earlier pause.
    if (!capped && campaign.capPausedAt) {
      await this.prisma.emailCampaign.updateMany({
        where: { id: campaign.id, capPausedAt: { not: null } },
        data: { capPausedAt: null, lastError: null },
      });
    }

    // Only what is known now: how many Resend accepted. Delivered and
    // bounced come from the webhook; a send that failed here never left, so
    // it is neither.
    if (sent > 0) {
      await this.prisma.emailCampaign.update({
        where: { id: campaign.id },
        data: {
          totalRecipients: { increment: newRecipients },
          emailsSent: { increment: sent },
        },
      });
    }

    return { sent, errors };
  }

  /**
   * Build personalized email content for re-engagement
   */
  private buildReengagementEmailContent(campaign: any, client: any, now: Date = new Date()) {
    const values: Record<string, string> = {
      clientName: `${client.firstName ?? ''} ${client.lastName ?? ''}`.trim(),
      salonName: campaign.tenant?.name || 'el salón',
    };
    // The promotion's code only while it can still be used. A promotion
    // deleted (the link is then empty), switched off, used up or past its
    // end date drops the promotion block from the email: the client never
    // gets a code the salon will not honour, nor a literal {{discountCode}}.
    const promotion = campaign.linkedPromotion;
    let subject = String(campaign.subject ?? '');
    let content = String(campaign.content ?? '');
    if (promotionUsable(promotion, now)) {
      values.discountCode = String(promotion.code ?? '');
      values.discountValue = promotion.type === 'PERCENTAGE'
        ? `${Number(promotion.value)}%`
        : euros(Number(promotion.value));
    } else {
      subject = subjectWithoutPromotion(subject);
      content = withoutPromotion(content);
    }

    // The salon wrote the template; the values come from data (a client's
    // name from sign-up or an import), so in the HTML they are escaped. The
    // subject is plain text. A function replacer, so "$&" and the like in a
    // value are inserted as typed.
    const fill = (template: string, escape: boolean) =>
      String(template ?? '').replace(/{{(clientName|salonName|discountCode|discountValue)}}/g, (placeholder, key: string) =>
        key in values ? (escape ? escapeHtml(values[key]) : values[key]) : placeholder,
      );

    return { subject: fill(subject, false), html: fill(content, true) };
  }
}

/** 5 -> "5,00 €", as the client reads money. */
function euros(value: number): string {
  return formatMoney(value);
}
