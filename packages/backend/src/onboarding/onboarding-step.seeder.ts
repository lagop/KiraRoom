import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { PrismaService } from "../common/prisma/prisma.service";
import { OnboardingGroup } from "@prisma/client";

const DEFAULT_STEP_DEFS: Array<{
  key: string;
  order: number;
  group: OnboardingGroup;
  titleI18nKey: string;
  descI18nKey: string;
  href: string | null;
  detectName: string;
}> = [
  {
    key: "workspace_business",
    order: 1,
    group: OnboardingGroup.linear_required,
    titleI18nKey: "onboarding.workspace_business.title",
    descI18nKey: "onboarding.workspace_business.desc",
    href: "/dashboard/settings/salon",
    detectName: "hasBusinessIdentity",
  },
  {
    key: "service_create",
    order: 2,
    group: OnboardingGroup.linear_required,
    titleI18nKey: "onboarding.service_create.title",
    descI18nKey: "onboarding.service_create.desc",
    href: "/dashboard/services/new",
    detectName: "hasFirstService",
  },
  {
    key: "schedule_set",
    order: 3,
    group: OnboardingGroup.linear_required,
    titleI18nKey: "onboarding.schedule_set.title",
    descI18nKey: "onboarding.schedule_set.desc",
    href: "/dashboard/professionals",
    detectName: "allProsHaveWorkingHours",
  },
  {
    // The CSV importer exists, with dry-run and a downloadable template,
    // and the marketing site sells it as "migration in 30 seconds" -- but
    // it was not in the checklist at all, so nobody was pointed at it.
    key: "clients_import",
    order: 5,
    group: OnboardingGroup.checklist_optional,
    titleI18nKey: "onboarding.clients_import.title",
    descI18nKey: "onboarding.clients_import.desc",
    href: "/dashboard/clients/import",
    detectName: "hasClients",
  },
  {
    // The real activation moment. Without it the checklist called
    // onboarding finished for a salon that had never seen a booking.
    key: "first_booking",
    order: 6,
    group: OnboardingGroup.checklist_optional,
    titleI18nKey: "onboarding.first_booking.title",
    descI18nKey: "onboarding.first_booking.desc",
    // "Comparte tu enlace o tu QR": where the link and the QR are (O10).
    href: "/dashboard/compartir",
    detectName: "hasFirstBooking",
  },
  {
    // D15: the salon's legal data (razón social, NIF) and contact email: the
    // aviso legal of its web page and every invoice need them. Done once all
    // three are set; nothing is blocked while they are missing.
    key: "legal_data",
    order: 9,
    group: OnboardingGroup.checklist_optional,
    titleI18nKey: "onboarding.legal_data.title",
    descI18nKey: "onboarding.legal_data.desc",
    href: "/dashboard/settings/fiscal",
    detectName: "hasLegalData",
  },
  {
    // The automatic invoice comes switched off, and salons found out at the
    // end of the month: asked here, with no answer ticked beforehand. "No"
    // is an answer too.
    key: "auto_invoice",
    order: 10,
    group: OnboardingGroup.checklist_optional,
    titleI18nKey: "onboarding.auto_invoice.title",
    descI18nKey: "onboarding.auto_invoice.desc",
    href: "/dashboard/settings/fiscal#factura-automatica",
    detectName: "hasInvoiceChoice",
  },
  {
    key: "branding",
    order: 11,
    group: OnboardingGroup.checklist_optional,
    titleI18nKey: "onboarding.branding.title",
    descI18nKey: "onboarding.branding.desc",
    href: "/dashboard/settings/salon#branding",
    detectName: "hasCoverImageAndDescription",
  },
  {
    key: "reminders_enabled",
    order: 7,
    group: OnboardingGroup.checklist_optional,
    titleI18nKey: "onboarding.reminders_enabled.title",
    descI18nKey: "onboarding.reminders_enabled.desc",
    // Reminders go by email on their own to every client with an email
    // (NotificationsScheduler); the one thing the salon can add is WhatsApp
    // from its own number. The step used to count NotificationTemplate rows,
    // which nothing creates, and link to the notification inbox.
    href: "/dashboard/settings/whatsapp",
    detectName: "hasReminderChannel",
  },
  {
    key: "widget_qr_setup",
    order: 4,
    group: OnboardingGroup.checklist_optional,
    titleI18nKey: "onboarding.widget_qr_setup.title",
    descI18nKey: "onboarding.widget_qr_setup.desc",
    // Compartir has the link, the QR and the widget code (O10).
    href: "/dashboard/compartir",
    detectName: "hasWidgetOrQr",
  },
  {
    key: "whatsapp_business",
    order: 8,
    group: OnboardingGroup.checklist_optional,
    titleI18nKey: "onboarding.whatsapp_business.title",
    descI18nKey: "onboarding.whatsapp_business.desc",
    href: "/dashboard/settings/whatsapp",
    detectName: "hasWhatsAppConnection",
  },
];

/**
 * Steps taken out of the checklist. Their rows stay (states point at them by
 * key) but are disabled, so getState and the checklist no longer list or
 * count them.
 *
 * payment_method ("Conecta los pagos"): there is no online payment for
 * salons yet (the Stripe settings page redirects, #239), and its detector
 * read the salon's KiraRoom subscription customer, not a payment account.
 */
export const RETIRED_STEP_KEYS: readonly string[] = ["payment_method"];

interface StepOrders {
  findMany(args: { select: { key: true; order: true } }): Promise<Array<{ key: string; order: number }>>;
  update(args: { where: { key: string }; data: { order: number } }): Promise<unknown>;
}

/**
 * Moves out of the way every row that holds a place another step now has.
 * `order` is unique, and the steps are written one by one: once the list was
 * reordered, the first step to take a place still held by another one failed,
 * and no change after it ever reached a database with the old list. The rows
 * go below every order in use; the ones still listed get their place next.
 */
export async function freeStepOrders(steps: StepOrders): Promise<void> {
  const wanted = new Map(DEFAULT_STEP_DEFS.map((d) => [d.order, d.key]));
  const rows = await steps.findMany({ select: { key: true, order: true } });
  let free = Math.min(0, ...rows.map((r) => r.order)) - 1;
  for (const row of rows) {
    const owner = wanted.get(row.order);
    if (!owner || owner === row.key) continue;
    await steps.update({ where: { key: row.key }, data: { order: free-- } });
  }
}

@Injectable()
export class OnboardingStepSeeder implements OnModuleInit {
  private readonly logger = new Logger(OnboardingStepSeeder.name);

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    try {
      // All or nothing: a boot that stopped halfway left the list half old.
      await this.prisma.$transaction(async (tx) => {
        await freeStepOrders(tx.onboardingStepDef);
        for (const def of DEFAULT_STEP_DEFS) {
          await tx.onboardingStepDef.upsert({
            where: { key: def.key },
            create: def,
            update: {
              order: def.order,
              group: def.group,
              titleI18nKey: def.titleI18nKey,
              descI18nKey: def.descI18nKey,
              href: def.href,
              detectName: def.detectName,
            },
          });
        }
        await tx.onboardingStepDef.updateMany({
          where: { key: { in: [...RETIRED_STEP_KEYS] }, enabled: true },
          data: { enabled: false },
        });
      });
      this.logger.log(`Seeded ${DEFAULT_STEP_DEFS.length} onboarding step defs`);
    } catch (err) {
      this.logger.warn(
        `Onboarding steps not refreshed; the ones already in the database stay as they were: ${(err as Error).message}`,
      );
    }
  }
}