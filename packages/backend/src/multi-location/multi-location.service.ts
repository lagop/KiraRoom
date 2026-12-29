import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../common/prisma/prisma.service";
import { FeatureFlagService } from "../common/feature-flags/feature-flag.service";
import { buildConsolidatedReport, ConsolidatedReport, historyStarts, homeLocations, locationOf } from "./consolidated-report";
import { CreateLocationDto, UpdateLocationDto } from "./location.dto";
import {
  AnalyticsAppointment,
  SalonPeriod,
  addDays,
  rangePeriod,
  salonToday,
  scheduledDateRange,
} from "../analytics/analytics-metrics";
import { timeOffBetween } from "../time-off/time-off-query";
import { ANALYTICS_APPOINTMENT_SELECT } from "../analytics/analytics.service";
import { clientText as t } from "../translations/client-texts";

/**
 * Why the salon cannot open (or reopen) another location: on Empresa each
 * location is paid for, and the owner adds one in Facturación.
 */
export function locationLimitMessage(maxLocations: number): string {
  return maxLocations === 1
    ? t("location.error.limitOne")
    : t("location.error.limitMany", { count: maxLocations });
}

@Injectable()
export class MultiLocationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagService,
  ) {}

  private slugify(input: string): string {
    return (input || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "")
      .slice(0, 64);
  }

  async list(tenantId: string) {
    return this.prisma.location.findMany({
      where: { tenantId },
      orderBy: { createdAt: "asc" },
      include: {
        _count: { select: { appointments: true, professionals: true } },
      },
    });
  }

  async get(tenantId: string, id: string) {
    const loc = await this.prisma.location.findFirst({
      where: { id, tenantId },
    });
    if (!loc) throw new NotFoundException(t("location.error.notFound"));
    return loc;
  }

  async create(tenantId: string, dto: CreateLocationDto) {
    const enabled = await this.flags.isEnabled(tenantId, "multi_location");
    if (!enabled) {
      throw new ForbiddenException(t("location.error.planOnly"));
    }
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { maxLocations: true, plan: true },
    });
    if (!tenant) throw new NotFoundException(t("location.error.tenantNotFound"));
    await this.assertRoomForActive(tenantId, tenant.maxLocations);
    const slug = (dto.slug || this.slugify(dto.name)).toLowerCase();
    if (!slug) throw new BadRequestException(t("location.error.slugRequired"));
    const exists = await this.prisma.location.findUnique({
      where: { tenantId_slug: { tenantId, slug } },
    });
    if (exists) {
      throw new BadRequestException(t("location.error.slugTaken", { slug }));
    }
    return this.prisma.location.create({
      data: {
        tenantId,
        name: dto.name,
        slug,
        street: dto.street,
        city: dto.city,
        state: dto.state,
        postalCode: dto.postalCode,
        country: dto.country || "ES",
        timezone: dto.timezone || "Europe/Madrid",
        phone: dto.phone,
        email: dto.email,
        hasPriorHistory: dto.hasPriorHistory ?? false,
      },
    });
  }

  /**
   * Active professionals who work at none of the open locations, once there
   * are two or more: clients choose the location first, so nobody can book
   * with them online, and nothing said so.
   */
  async professionalsWithoutLocation(tenantId: string) {
    const open = await this.prisma.location.count({ where: { tenantId, isActive: true } });
    if (open < 2) return [];
    return this.prisma.professional.findMany({
      where: { tenantId, isActive: true, locations: { none: { location: { tenantId, isActive: true } } } },
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    });
  }

  async update(tenantId: string, id: string, dto: UpdateLocationDto) {
    const loc = await this.get(tenantId, id);
    if (dto.isActive === false && loc.isActive) {
      await this.assertNotLastActive(tenantId);
    }
    if (dto.isActive === true && !loc.isActive) {
      const tenant = await this.prisma.tenant.findUnique({
        where: { id: tenantId },
        select: { maxLocations: true },
      });
      await this.assertRoomForActive(tenantId, tenant?.maxLocations);
    }
    return this.prisma.location.update({
      where: { id },
      data: { ...dto, slug: dto.slug ? this.slugify(dto.slug) : undefined },
    });
  }

  /**
   * The Empresa plan works from one location ("activable desde 1 local",
   * minLocations: 1 in the plan catalogue). This used to refuse to leave
   * fewer than 2 active locations -- a leftover of the rev3 rule -- so an
   * Empresa salon with two locations could not close one. The only real
   * limit is not switching off the last one.
   */
  /**
   * The plan limit counts active locations only: a closed one used to count
   * too, so a salon at its limit that closed one by mistake could neither
   * reactivate it nor create another.
   */
  private async assertRoomForActive(tenantId: string, maxLocations: number | null | undefined) {
    const active = await this.prisma.location.count({ where: { tenantId, isActive: true } });
    const max = maxLocations ?? 1;
    if (active >= max) {
      // Empresa pays per location (maxLocations is the quantity paid in
      // Stripe): the way to open one more is to add it in Facturación, not
      // a dead end (B8). The panel links the code to the billing page.
      throw new BadRequestException({
        code: "LOCATION_LIMIT_REACHED",
        message: locationLimitMessage(max),
        limit: max,
        billingUrl: "/dashboard/billing",
      });
    }
  }

  /**
   * What deactivating a location affects: its appointments from the salon's
   * today on that are still to happen (pending or confirmed). An appointment
   * without a location of its own counts where its professional works, as in
   * the consolidated report. The panel shows the number in the confirmation.
   */
  async deactivationPreview(tenantId: string, id: string): Promise<{ upcomingAppointments: number }> {
    await this.get(tenantId, id);
    const today = await this.todayOf(tenantId);
    const [appointments, links, active] = await Promise.all([
      this.prisma.appointment.findMany({
        where: {
          tenantId,
          scheduledDate: { gte: new Date(`${today}T00:00:00.000Z`) },
          status: { in: ["pending", "confirmed"] },
          OR: [{ locationId: id }, { locationId: null }],
        },
        select: { locationId: true, professionalId: true, scheduledDate: true },
      }),
      this.prisma.professionalLocation.findMany({
        where: { location: { tenantId } },
        select: { professionalId: true, locationId: true, isPrimary: true },
      }),
      this.prisma.location.findMany({
        where: { tenantId, OR: [{ isActive: true }, { id }] },
        select: { id: true, hasPriorHistory: true, createdAt: true },
      }),
    ]);
    const homes = homeLocations(links, new Set([...active.map((l) => l.id), id]));
    const starts = historyStarts(active);
    return { upcomingAppointments: appointments.filter((a) => locationOf(a, homes, starts) === id).length };
  }

  private async assertNotLastActive(tenantId: string) {
    const activeCount = await this.prisma.location.count({
      where: { tenantId, isActive: true },
    });
    if (activeCount <= 1) {
      throw new BadRequestException(t("location.error.lastActive"));
    }
  }

  async remove(tenantId: string, id: string) {
    const loc = await this.get(tenantId, id);
    if (loc.isActive) await this.assertNotLastActive(tenantId);
    return this.prisma.location.update({
      where: { id },
      data: { isActive: false },
    });
  }

  /**
   * Loads everything the report needs for `period` and builds it. `extra`
   * adds a location that is not active (the KPIs of a closed location) to
   * the rows.
   */
  private async buildReport(
    tenantId: string,
    period: SalonPeriod,
    extra?: { id: string; name: string; hasPriorHistory: boolean; createdAt: Date },
  ): Promise<ConsolidatedReport> {
    const [active, appointments, professionals, links, timeOff, tenant] = await Promise.all([
      this.prisma.location.findMany({
        where: { tenantId, isActive: true },
        orderBy: { createdAt: "asc" },
        select: { id: true, name: true, hasPriorHistory: true, createdAt: true },
      }),
      // The columns Analítica reads, so both apply the same definitions
      // (loyalty rewards, multi-service visits).
      this.prisma.appointment.findMany({
        where: { tenantId, isTest: false, scheduledDate: scheduledDateRange(period) },
        select: ANALYTICS_APPOINTMENT_SELECT,
      }),
      this.prisma.professional.findMany({
        where: { tenantId, isActive: true },
        select: { id: true, workingHours: true },
      }),
      this.prisma.professionalLocation.findMany({
        where: { location: { tenantId } },
        select: { professionalId: true, locationId: true, isPrimary: true },
      }),
      timeOffBetween(this.prisma as any, tenantId, period.start, period.end),
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { timezone: true, openingHours: true } }),
    ]);
    const locations =
      extra && !active.some((l) => l.id === extra.id) ? [...active, extra] : active;
    return buildConsolidatedReport({
      period,
      locations,
      appointments: appointments as unknown as AnalyticsAppointment[],
      professionals,
      links,
      timeOff,
      timeZone: tenant?.timezone || "Europe/Madrid",
      openingHours: tenant?.openingHours,
    });
  }

  private async todayOf(tenantId: string): Promise<string> {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { timezone: true },
    });
    return salonToday(tenant?.timezone || "Europe/Madrid");
  }

  /** One location's KPIs over the last 30 salon days. Money in cents. */
  async getStats(tenantId: string, id: string) {
    const loc = await this.get(tenantId, id);
    const today = await this.todayOf(tenantId);
    const period = { start: addDays(today, -29), end: today };
    const report = await this.buildReport(tenantId, period, {
      id: loc.id,
      name: loc.name,
      hasPriorHistory: loc.hasPriorHistory,
      createdAt: loc.createdAt,
    });
    const row = report.perLocation.find((r) => r.locationId === id)!;
    return {
      locationId: id,
      windowDays: 30,
      period,
      currencyUnit: "cents" as const,
      appointmentCount: row.appointments,
      revenue: row.revenue,
      occupancy: row.occupancy,
      activeProfessionals: row.professionals,
      totalClients: row.clients,
    };
  }

  /**
   * Revenue, appointments, occupancy and top services per active location
   * for a named range of the salon's calendar ("this_month", "last_month",
   * "last_30_days", "3_months"...). See consolidated-report.ts for how
   * appointments are attributed to locations.
   */
  async getConsolidated(tenantId: string, range?: string) {
    const enabled = await this.flags.isEnabled(
      tenantId,
      "consolidated_reports",
    );
    if (!enabled) {
      throw new ForbiddenException(t("location.error.reportsPlanOnly"));
    }
    const activeCount = await this.prisma.location.count({
      where: { tenantId, isActive: true },
    });
    if (activeCount === 0) {
      throw new BadRequestException(t("location.error.noActiveLocations"));
    }
    const today = await this.todayOf(tenantId);
    const rangeKey = range || "this_month";
    const period = rangePeriod(rangeKey, today, 12);
    const report = await this.buildReport(tenantId, period);
    return { range: rangeKey, ...report };
  }
}
