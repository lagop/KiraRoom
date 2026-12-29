import {
  ConflictException,
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from "@nestjs/common";
import { AppointmentStatus, Prisma } from "@prisma/client";
import { PrismaService } from "../common/prisma/prisma.service";
import { CreateClientDto, UpdateClientDto } from "./dto";
import { clientText as t } from "../translations/client-texts";
import { deleteClientKeepingHistory } from "../common/prisma/history-deletes";
import {
  CLIENT_APPOINTMENTS_LIMIT,
  CLIENT_APPOINTMENTS_SELECT,
  CLIENT_DETAIL_SELECT,
  CLIENT_LIST_SELECT,
} from "./client-select";
import {
  buildClientCreateData,
  buildClientUpdateData,
  rethrowClientWriteError,
} from "./client-write";
import {
  birthDateRange,
  clientListOrderBy,
  clientSearchSql,
  type ClientListQuery,
  type ClientPage,
} from "./client-search";
import { countryForPhone, findClientIdByPhone, normalizeClientEmail } from "./client-contact";
import { clientAsStaffSees, clientReachWhere } from "./client-reach";
import { salonToday } from "../analytics/analytics-metrics";
import { salonInstant } from "../appointments/salon-time";

/**
 * Whose clients a caller may reach. Owner/admin: {} (the whole salon).
 * Staff: their professional id (see ClientsController.scopeFor).
 */
export interface ClientScope {
  professionalId?: string;
}

/**
 * The clients a scope reaches: staff only those they have served or will
 * serve (client-reach.ts: not through a cancelled appointment). Shared with
 * the copilot's briefing, so "clientas en riesgo" shows a professional the
 * same clients Clientas does.
 */
export function clientScopeWhere(scope: ClientScope): Prisma.ClientWhereInput {
  return scope.professionalId ? clientReachWhere({ professionalId: scope.professionalId }) : {};
}

export const STAFF_MAY_NOT_CHANGE = t("clientfile.error.staffMayNotChange");

export interface ClientFilters {
  gender?: "male" | "female" | "other";
  minAge?: number;
  maxAge?: number;
  tags?: string[];
  loyaltyTier?: "bronze" | "silver" | "gold" | "platinum";
  status?: "active" | "inactive" | "blocked";
  minTotalSpent?: number;
  maxTotalSpent?: number;
  minVisits?: number;
  maxVisits?: number;
  hasEmail?: boolean;
}

/**
 * Clients with any of these tags. `tags` is a JSON array, and `hasSome`
 * (a filter of Postgres array columns) made Prisma refuse the query: the
 * campaign screen's tag filter answered 500. A JSON array is matched with
 * `array_contains` (Postgres `@>`), one tag at a time, OR'ed. Blank and
 * repeated tags are dropped; null when none is left.
 */
export function tagsFilter(tags?: string[] | null): Prisma.ClientWhereInput | null {
  const wanted = [...new Set((tags ?? []).map((tag) => String(tag).trim()).filter(Boolean))];
  if (wanted.length === 0) return null;
  return { OR: wanted.map((tag) => ({ tags: { array_contains: [tag] } })) };
}

@Injectable()
export class ClientsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * A phone already on file is asked about first (409 CLIENT_PHONE_EXISTS):
   * the same client typed twice, or a save repeated after a lost answer,
   * made a second file without a word. A family can share one, so the team
   * may go ahead (`allowSamePhone`). `opts.nameHer`: whether the caller may
   * read whose phone it is (staff only see their own clients).
   */
  async create(tenantId: string, input: CreateClientDto, opts: { nameHer?: boolean } = {}) {
    const { allowSamePhone, ...dto } = input;
    if (dto.phone && !allowSamePhone) {
      const id = await findClientIdByPhone(this.prisma, tenantId, dto.phone);
      if (id) {
        const other = opts.nameHer
          ? await this.prisma.client.findFirst({ where: { id, tenantId }, select: { firstName: true, lastName: true } })
          : null;
        const name = `${other?.firstName ?? ""} ${other?.lastName ?? ""}`.trim();
        throw new ConflictException({
          code: "CLIENT_PHONE_EXISTS",
          message: name ? t("clientfile.error.phoneOfNamed", { name }) : t("clientfile.error.phoneExists"),
        });
      }
    }
    const country = await countryForPhone(this.prisma, tenantId, dto.phone);
    const data = buildClientCreateData(tenantId, dto, country);
    try {
      return await this.prisma.client.create({ data, select: CLIENT_DETAIL_SELECT });
    } catch (error) {
      rethrowClientWriteError(error);
    }
  }

  /**
   * The panel's client list. `scope.professionalId` (staff) narrows it to
   * the clients with at least one appointment with that professional.
   */
  async findAll(tenantId: string, scope: ClientScope = {}) {
    const rows = await this.prisma.client.findMany({
      where: { tenantId, ...this.scopeWhere(scope) },
      select: CLIENT_LIST_SELECT,
    });
    return this.asSeen(rows, scope);
  }

  /**
   * One page of the panel's client list (see client-search.ts): search by
   * name, email or phone, filter by status, sort. Staff get only their own
   * clients, as in findAll.
   */
  async findPage(
    tenantId: string,
    scope: ClientScope,
    query: ClientListQuery,
  ): Promise<ClientPage<Prisma.ClientGetPayload<{ select: typeof CLIENT_LIST_SELECT }>>> {
    // The wizard's test client is not counted among hers (D27); she still
    // opens from the test booking until the cleanup job deletes both.
    const where: Prisma.ClientWhereInput = { tenantId, isTest: false, ...this.scopeWhere(scope) };
    if (query.status) where.status = query.status;
    const empty = { data: [], total: 0, page: query.page, pageSize: query.pageSize, totalPages: 0 };
    if (query.search || query.phoneDigits.length > 0) {
      const rows = await this.prisma.$queryRaw<Array<{ id: string }>>(clientSearchSql(tenantId, query));
      if (rows.length === 0) return empty;
      where.id = { in: rows.map((r) => r.id) };
    }
    const [data, total] = await Promise.all([
      this.prisma.client.findMany({
        where,
        select: CLIENT_LIST_SELECT,
        orderBy: clientListOrderBy(query),
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.client.count({ where }),
    ]);
    return {
      data: this.asSeen(data, scope),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.ceil(total / query.pageSize),
    };
  }

  /** Rows as the caller sees them: staff through clientAsStaffSees (client-reach.ts). */
  private asSeen<T extends Record<string, any>>(rows: T[], scope: ClientScope): T[] {
    const own = scope.professionalId;
    return own ? rows.map((row) => clientAsStaffSees(row, own)) : rows;
  }

  /** Staff see only the clients they have served or will serve (client-reach.ts: not through a cancelled appointment). */
  private scopeWhere(scope: ClientScope): Prisma.ClientWhereInput {
    return clientScopeWhere(scope);
  }

  async findAllWithFilters(tenantId: string, filters: ClientFilters) {
    const now = new Date();
    const where: any = { tenantId };

    // Validate age filters
    if (filters.minAge !== undefined) {
      if (filters.minAge < 0 || filters.minAge > 120) {
        throw new BadRequestException(t("clientfile.query.minAgeRange"));
      }
    }

    if (filters.maxAge !== undefined) {
      if (filters.maxAge < 0 || filters.maxAge > 120) {
        throw new BadRequestException(t("clientfile.query.maxAgeRange"));
      }
    }

    if (
      filters.minAge !== undefined &&
      filters.maxAge !== undefined &&
      filters.minAge > filters.maxAge
    ) {
      throw new BadRequestException(t("clientfile.query.minAgeAboveMax"));
    }

    // Filter by gender
    if (filters.gender) {
      where.gender = filters.gender;
    }

    // Filter by age range (from dateOfBirth; see birthDateRange).
    const born = birthDateRange(now, filters.minAge, filters.maxAge);
    if (born) where.dateOfBirth = born;

    // Filter by tags: any of them.
    const tagsWhere = tagsFilter(filters.tags);
    if (tagsWhere) where.AND = [...(where.AND ?? []), tagsWhere];

    // Filter by loyalty tier
    if (filters.loyaltyTier) {
      where.loyaltyTier = filters.loyaltyTier;
    }

    // Filter by status
    if (filters.status) {
      where.status = filters.status;
    } else {
      // Default to active clients only
      where.status = "active";
    }

    // Filter by total spent
    if (filters.minTotalSpent !== undefined) {
      where.totalSpent = { ...where.totalSpent, gte: filters.minTotalSpent };
    }
    if (filters.maxTotalSpent !== undefined) {
      where.totalSpent = { ...where.totalSpent, lte: filters.maxTotalSpent };
    }

    // Filter by visit count
    if (filters.minVisits !== undefined) {
      where.visitCount = { ...where.visitCount, gte: filters.minVisits };
    }
    if (filters.maxVisits !== undefined) {
      where.visitCount = { ...where.visitCount, lte: filters.maxVisits };
    }

    // Filter by email presence
    if (filters.hasEmail) {
      where.email = { not: null };
    }

    return this.prisma.client.findMany({
      where,
      select: CLIENT_LIST_SELECT,
    });
  }

  /**
   * One client's file: her details (health data included), and her visits
   * with what each one cost. Staff (`scope.professionalId`) only reach
   * clients they have an appointment with (not cancelled); any other id is
   * a 404, as if it did not exist. They see their own visits whole and the
   * other professionals' without price, payment or notes, and no spend
   * totals (clientAsStaffSees).
   */
  async findOne(tenantId: string, id: string, scope: ClientScope = {}) {
    const client = await this.prisma.client.findFirst({
      where: { id, tenantId, ...this.scopeWhere(scope) },
      select: {
        ...CLIENT_DETAIL_SELECT,
        appointments: {
          select: CLIENT_APPOINTMENTS_SELECT,
          orderBy: [{ scheduledDate: "desc" }, { scheduledTime: "desc" }],
          take: CLIENT_APPOINTMENTS_LIMIT,
        },
      },
    });

    if (!client) {
      throw new NotFoundException(t("clientfile.error.notFound"));
    }

    return scope.professionalId ? clientAsStaffSees(client, scope.professionalId) : client;
  }

  /**
   * Staff (`scope.professionalId`) may edit their own clients (see
   * findOne) but not change their email (it is how the salon reaches her) or her
   * status (blocking is the manager's call): 403 when either differs from
   * what is stored. Sending the stored value back is fine.
   */
  async update(
    tenantId: string,
    id: string,
    updateClientDto: UpdateClientDto,
    scope: ClientScope = {},
  ) {
    const client = await this.prisma.client.findFirst({
      where: { id, tenantId, ...this.scopeWhere(scope) },
      select: { email: true, status: true, taxId: true, taxIdType: true },
    });

    if (!client) {
      throw new NotFoundException(t("clientfile.error.notFound"));
    }

    if (scope.professionalId) {
      // Compared as stored (lower case): the same address in other capitals
      // is not a change.
      const email = normalizeClientEmail(updateClientDto.email);
      if (email !== undefined && email !== normalizeClientEmail(client.email)) {
        throw new ForbiddenException(STAFF_MAY_NOT_CHANGE);
      }
      if (updateClientDto.status !== undefined && updateClientDto.status !== client.status) {
        throw new ForbiddenException(STAFF_MAY_NOT_CHANGE);
      }
    }

    const country = await countryForPhone(this.prisma, tenantId, updateClientDto.phone);
    const data = buildClientUpdateData(updateClientDto, client, country);
    try {
      const updated = await this.prisma.client.update({
        where: { id, tenantId },
        data,
        select: CLIENT_DETAIL_SELECT,
      });
      return scope.professionalId ? clientAsStaffSees(updated, scope.professionalId) : updated;
    } catch (error) {
      rethrowClientWriteError(error);
    }
  }

  /**
   * What she still has booked, for the dialog that deletes her: deleting a
   * client leaves her appointments in the agenda (she is deactivated), and
   * the salon did not know there was one next week.
   */
  async upcomingAppointments(tenantId: string, id: string) {
    const client = await this.prisma.client.findFirst({
      where: { id, tenantId },
      select: { id: true, tenant: { select: { timezone: true } } },
    });
    if (!client) throw new NotFoundException(t("common.error.clientNotFound"));
    const timeZone = client.tenant.timezone;
    const today = new Date(`${salonToday(timeZone)}T00:00:00.000Z`);
    const rows = await this.prisma.appointment.findMany({
      where: {
        tenantId,
        clientId: id,
        scheduledDate: { gte: today },
        status: { in: [AppointmentStatus.pending, AppointmentStatus.confirmed] },
      },
      select: {
        id: true,
        scheduledDate: true,
        scheduledTime: true,
        serviceName: true,
        service: { select: { name: true } },
        professional: { select: { firstName: true, lastName: true } },
      },
      orderBy: [{ scheduledDate: "asc" }, { scheduledTime: "asc" }],
    });
    // Today's that have started are not ahead any more.
    const ahead = rows.filter(
      (r) => salonInstant(r.scheduledDate, r.scheduledTime || "23:59", timeZone).getTime() > Date.now(),
    );
    return {
      total: ahead.length,
      appointments: ahead.slice(0, 5).map((r) => ({
        id: r.id,
        date: r.scheduledDate.toISOString().slice(0, 10),
        time: r.scheduledTime,
        serviceName: r.serviceName || r.service?.name || null,
        professionalName: r.professional ? `${r.professional.firstName} ${r.professional.lastName}`.trim() : null,
      })),
    };
  }

  /** History survives the delete: see common/prisma/history-deletes.ts. */
  async remove(tenantId: string, id: string) {
    return deleteClientKeepingHistory(this.prisma, tenantId, id);
  }
}
