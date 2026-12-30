import {
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
  HttpException,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from "@nestjs/common";
import { PrismaService } from "../../common/prisma/prisma.service";
import { deleteProfessionalKeepingHistory } from "../../common/prisma/history-deletes";
import {
  CreateProfessionalDto,
  UpdateProfessionalDto,
  ChangeProfessionalPasswordDto,
} from "./dto";
import { AppointmentStatus, UserRole } from "@prisma/client";
import type { Prisma } from "@prisma/client";
import { randomUUID } from "crypto";
import { placeholderEmail, realEmail } from "../../common/placeholder-email";
import * as bcrypt from "bcryptjs";
import { withProfessionalSlot } from "../../professionals/professional-limit";
import {
  commissionRateUpdate,
  optionalDateUpdate,
  requiredDateUpdate,
} from "../../professionals/optional-fields";
import { ownerAccountFor } from "../../professionals/owner-record";
import { revokePanelLogin } from "../../professionals/panel-login";
import { CLIENT_POS_SELECT } from "../../clients/client-select";
import { FeatureFlagService } from "../../common/feature-flags/feature-flag.service";
import { EmailService } from "../../notifications/services/email.service";
import { tellPasswordChanged } from "../../auth/password-notice";
import { setProfessionalLocations } from "../../multi-location/professional-locations";
import { sessionRevocations } from "../../auth/sessions/session-revocations";
import {
  applyRateChanges,
  applyRateToOtherPending,
  pendingAtOtherRates,
  professionalRateChange,
} from "../../commissions/commission-rate-change";
import { commissionTermsOf } from "../../commissions/commission-terms";

/** The most the team list returns at once: every salon's whole team fits. */
export const MAX_PROFESSIONALS_PAGE = 200;

export const PROFESSIONAL_NOT_FOUND = "Profesional no encontrado";
export const PROFESSIONAL_EMAIL_TAKEN =
  "Ese email ya lo usa otro profesional. Pon uno distinto.";
export const LOGIN_EMAIL_TAKEN =
  "Ese email ya es de otra cuenta de KiraRoom, así que no puede ser con el que este profesional entra al panel. Pon un email propio del profesional.";
const SERVICE_MISSING = "Alguno de los servicios elegidos ya no existe. Recarga la página y vuelve a elegirlos.";

/** Applying a rate to what is pending may touch months of visits, one by one. */
const RATE_CHANGE_TX = { timeout: 60_000 };

/** Statuses of an appointment still to happen: what deactivating leaves without a professional. */
const UPCOMING_STATUSES: AppointmentStatus[] = [
  AppointmentStatus.pending,
  AppointmentStatus.confirmed,
  AppointmentStatus.in_progress,
];

/** The last day may be the first one, never before it. By calendar day: a hire date can carry the hour. */
function assertLastDayAfterFirst(first: Date | null | undefined, last: Date | null | undefined): void {
  if (!first || !last) return;
  if (last.toISOString().slice(0, 10) < first.toISOString().slice(0, 10)) {
    throw new BadRequestException("El último día no puede ser anterior a la fecha de alta.");
  }
}

/** Creating with `isActive: false` (the legacy POST /professionals allows it). */
type CreateInput = CreateProfessionalDto & { tenantId: string; isActive?: boolean; terminationDate?: string | null };

@Injectable()
export class AdminProfessionalsService {
  private readonly logger = new Logger(AdminProfessionalsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly flags?: FeatureFlagService,
    // Tells them their password was changed. Optional: specs leave it out.
    @Optional() private readonly email?: EmailService,
  ) {}

  /**
   * The locations a professional is to work at, checked before anything is
   * written: assigning any needs the multi-location feature of the plan, and
   * each must be one of this salon's open locations. Undefined (not sent)
   * stays undefined; an empty list (none) is always allowed, so a salon that
   * left the plan can still clear them.
   */
  private async salonLocationIds(
    tenantId: string,
    locationIds?: string[] | null,
    primaryLocationId?: string | null,
  ): Promise<{ ids: string[]; primary: string | null } | undefined> {
    if (locationIds === undefined || locationIds === null) {
      if (primaryLocationId) {
        throw new BadRequestException("Elige también los locales del profesional.");
      }
      return undefined;
    }
    const ids = [...new Set(locationIds)];
    const primary = primaryLocationId || null;
    if (ids.length === 0) return { ids, primary: null };
    if (this.flags && !(await this.flags.isEnabled(tenantId, "multi_location"))) {
      throw new ForbiddenException("Asignar profesionales a locales es parte del plan Empresa (multi-local).");
    }
    if (primary && !ids.includes(primary)) {
      throw new BadRequestException("El local principal tiene que estar entre los locales del profesional.");
    }
    const found = await this.prisma.location.count({ where: { tenantId, isActive: true, id: { in: ids } } });
    if (found !== ids.length) {
      throw new BadRequestException("Alguno de los locales elegidos no existe o está cerrado. Recarga la página.");
    }
    return { ids, primary };
  }

  /** Writes the professional's locations (professional-locations.ts). */
  private async writeLocations(tenantId: string, professionalId: string, locations?: { ids: string[]; primary: string | null }) {
    if (!locations) return;
    await this.prisma.$transaction((tx: any) =>
      setProfessionalLocations(tx, tenantId, professionalId, locations.ids, locations.primary),
    );
  }

  /**
   * A known Prisma error as a Spanish message the panel can show. Anything
   * else is logged here and answered with a generic message: the raw Prisma
   * text (English, with table and column names) used to go to the salon.
   */
  private saveError(error: any, action: "create" | "update"): never {
    if (error instanceof HttpException) throw error;
    if (error?.code === "P2025") throw new NotFoundException(PROFESSIONAL_NOT_FOUND);
    if (error?.code === "P2002") throw new ConflictException(PROFESSIONAL_EMAIL_TAKEN);
    if (error?.code === "P2003") throw new BadRequestException(SERVICE_MISSING);
    this.logger.error(`Error on professional ${action}: ${error?.message ?? error}`, error?.stack);
    throw new BadRequestException(
      action === "create"
        ? "No se ha podido crear el profesional. Revisa los datos e inténtalo de nuevo."
        : "No se han podido guardar los cambios. Revisa los datos e inténtalo de nuevo.",
    );
  }

  /**
   * The services a professional is to perform, checked to be this salon's.
   * Any existing id used to be accepted, so a professional could be linked
   * to another salon's service. Undefined (not sent) stays undefined.
   */
  private async salonServiceIds(tenantId: string, serviceIds?: string[]): Promise<string[] | undefined> {
    if (serviceIds === undefined || serviceIds === null) return undefined;
    const unique = [...new Set(serviceIds)];
    if (unique.length === 0) return unique;
    const found = await this.prisma.service.count({ where: { tenantId, id: { in: unique } } });
    if (found !== unique.length) {
      throw new BadRequestException("Alguno de los servicios elegidos no existe en este salón");
    }
    return unique;
  }

  async create(createProfessionalDto: CreateInput) {
    const {
      serviceIds: requestedServices,
      othersKeepServices,
      locationIds: requestedLocations,
      primaryLocationId,
      ...professionalData
    } = createProfessionalDto;
    const isActive = professionalData.isActive ?? true;
    assertLastDayAfterFirst(
      requiredDateUpdate(professionalData.hireDate) ?? null,
      optionalDateUpdate(professionalData.terminationDate) ?? null,
    );
    const serviceIds = await this.salonServiceIds(professionalData.tenantId, requestedServices);
    const locations = await this.salonLocationIds(professionalData.tenantId, requestedLocations, primaryLocationId);

    // The controller sets tenantId from the caller's token. This used to
    // fall back, for an unknown tenant, to the FIRST tenant in the database
    // -- or to creating a "Default Tenant" -- and put the professional
    // there: a write into another salon. Now an unknown tenant is an error.
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: professionalData.tenantId },
      select: { id: true },
    });
    if (!tenant) {
      throw new NotFoundException("Salón no encontrado");
    }

    // The owner's own record belongs to their account (owner-record.ts).
    const ownerUserId = await ownerAccountFor(this.prisma, professionalData.tenantId, professionalData);

    // Services nobody was ticked for: the whole team does them, and naming
    // one person took them from the rest on the web without a word.
    const shared =
      isActive && othersKeepServices !== false
        ? await this.servicesOfTheWholeTeam(this.prisma, professionalData.tenantId, serviceIds)
        : [];

    const write = async (db: Pick<Prisma.TransactionClient, "professional">) =>
      db.professional.create({
        data: {
          tenantId: professionalData.tenantId,
          ...(ownerUserId ? { userId: ownerUserId } : {}),
          firstName: professionalData.firstName,
          // Optional (the wizard's "Apellidos (opcional)"); the column is not
          // nullable, and every "firstName lastName" trims or tolerates "".
          lastName: (professionalData.lastName ?? "").trim(),
          // Optional too: the column is not nullable and is unique in the
          // salon, so without one it gets a stand-in of its own.
          email: professionalData.email?.trim() || placeholderEmail(`pro-${randomUUID()}`),
          phone: professionalData.phone,
          profileImage: professionalData.profileImage,
          bio: professionalData.bio,
          specialties: professionalData.specialties || [],
          isActive,
          isOwner: false,
          position: professionalData.position,
          // Left out: the column defaults (name and initial, no photo).
          webNameDisplay: professionalData.webNameDisplay,
          webShowPhoto: professionalData.webShowPhoto,
          // 0 is a rate: only "not given" (or null) means none.
          commissionRate: commissionRateUpdate(professionalData.commissionRate) ?? null,
          productCommissionRate: commissionRateUpdate(professionalData.productCommissionRate) ?? null,
          hireDate: requiredDateUpdate(professionalData.hireDate) ?? new Date(),
          terminationDate: optionalDateUpdate(professionalData.terminationDate) ?? null,
          workingHours: professionalData.workingHours || [],
          availability: professionalData.availability || {},
          settings: professionalData.settings || {},
          stats: professionalData.stats || {},
          services:
            serviceIds && serviceIds.length > 0
              ? {
                  create: serviceIds.map((serviceId) => ({
                    serviceId,
                  })),
                }
              : undefined,
        },
      });

    try {
      // An active professional takes one of the plan's places: counted and
      // created under the salon's lock, so two adds at once cannot both fit.
      const created = isActive
        ? await withProfessionalSlot(this.prisma, professionalData.tenantId, write)
        : await write(this.prisma);
      await this.keepForTheRest(this.prisma, professionalData.tenantId, created.id, shared);
      await this.writeLocations(professionalData.tenantId, created.id, locations);
      return created;
    } catch (error) {
      this.saveError(error, "create");
    }
  }

  /** Of these services, those with nobody active ticked: done by everyone (offersService). */
  private async servicesOfTheWholeTeam(db: any, tenantId: string, serviceIds: string[] | undefined): Promise<string[]> {
    if (!serviceIds || serviceIds.length === 0) return [];
    const ticked: Array<{ serviceId: string }> = await db.professionalService.findMany({
      where: { serviceId: { in: serviceIds }, professional: { tenantId, isActive: true } },
      select: { serviceId: true },
    });
    const taken = new Set(ticked.map((l) => l.serviceId));
    return serviceIds.filter((id) => !taken.has(id));
  }

  /** The rest of the active team keeps doing these services, now by name. */
  private async keepForTheRest(db: any, tenantId: string, professionalId: string, serviceIds: string[]): Promise<void> {
    if (serviceIds.length === 0) return;
    const rest: Array<{ id: string }> = await db.professional.findMany({
      where: { tenantId, isActive: true, id: { not: professionalId } },
      select: { id: true },
    });
    if (rest.length === 0) return;
    await db.professionalService.createMany({
      data: rest.flatMap((p) => serviceIds.map((serviceId) => ({ professionalId: p.id, serviceId }))),
      skipDuplicates: true,
    });
  }

  /** Their pending commissions at a percentage other than today's (commission-rate-change.ts). */
  async pendingCommissionRates(tenantId: string, id: string) {
    const professional = await this.prisma.professional.findFirst({
      where: { id, tenantId },
      select: { id: true, commissionRate: true, productCommissionRate: true },
    });
    if (!professional) throw new NotFoundException(PROFESSIONAL_NOT_FOUND);
    return pendingAtOtherRates(this.prisma, tenantId, professional, await commissionTermsOf(this.prisma, tenantId));
  }

  /**
   * How many appointments still to happen (today on) the professional has:
   * what deactivating them leaves to reassign.
   */
  async upcomingAppointmentCount(tenantId: string, id: string) {
    const professional = await this.prisma.professional.findFirst({
      where: { id, tenantId },
      select: { id: true },
    });
    if (!professional) throw new NotFoundException(PROFESSIONAL_NOT_FOUND);
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const count = await this.prisma.appointment.count({
      where: {
        tenantId,
        professionalId: id,
        scheduledDate: { gte: today },
        status: { in: UPCOMING_STATUSES },
      },
    });
    return { count };
  }

  async findAll({
    tenantId,
    page = 1,
    limit = 10,
    search = "",
    status,
  }: {
    tenantId: string;
    page: number;
    limit: number;
    search: string;
    status?: string;
  }) {
    const where: any = {
      tenantId,
      OR: [
        { firstName: { contains: search, mode: "insensitive" } },
        { lastName: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
        { phone: { contains: search, mode: "insensitive" } },
      ],
    };

    if (status) {
      where.isActive = status === "active";
    }

    const [professionals, total] = await Promise.all([
      this.prisma.professional.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { lastName: "asc" },
        // No appointments here: this pulled every appointment each
        // professional ever had, for a list that shows none of them.
        include: {
          services: {
            include: {
              service: true,
            },
          },
          user: { select: { role: true, isActive: true, email: true, lastLoginAt: true } },
          // Where they work (multi-local): the team form's locations.
          locations: { select: { locationId: true, isPrimary: true } },
        },
      }),
      this.prisma.professional.count({ where }),
    ]);

    return {
      data: professionals.map(({ user, ...p }) => ({ ...p, panelAccess: panelAccessOf(user) })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async findOne(tenantId: string, id: string) {
    const professional = await this.prisma.professional.findUnique({
      where: { id, tenantId },
      include: {
        // Bounded on purpose: this used to pull every appointment the
        // professional had ever had, each with its service and client, so the
        // response grew with the salon's age instead of with what the detail
        // view shows. Most recent first, capped.
        appointments: {
          include: {
            service: true,
            client: { select: CLIENT_POS_SELECT },
          },
          orderBy: { scheduledDate: "desc" },
          take: 50,
        },
        services: {
          include: {
            service: true,
          },
        },
        locations: { select: { locationId: true, isPrimary: true } },
      },
    });

    if (!professional) {
      throw new NotFoundException(PROFESSIONAL_NOT_FOUND);
    }

    return professional;
  }

  async update(tenantId: string, id: string, updateProfessionalDto: UpdateProfessionalDto) {
    // tenantId is in the DTO only because it extends the create one: the salon is
    // the caller's, never moved by a body.
    const {
      serviceIds: requestedServices,
      locationIds: requestedLocations,
      primaryLocationId,
      hireDate,
      terminationDate,
      tenantId: _tenantId,
      applyRateToPending,
      othersKeepServices,
      ...fields
    } = updateProfessionalDto;
    const current = await this.prisma.professional.findFirst({
      where: { id, tenantId },
      select: {
        id: true,
        isActive: true,
        email: true,
        commissionRate: true,
        productCommissionRate: true,
        hireDate: true,
        terminationDate: true,
        user: { select: { id: true, role: true, email: true } },
      },
    });
    if (!current) throw new NotFoundException(PROFESSIONAL_NOT_FOUND);
    const lastDay = optionalDateUpdate(terminationDate);
    const firstDay = requiredDateUpdate(hireDate);
    // Only when one of the two is being changed: an old pair never blocks another edit.
    if (lastDay !== undefined || (firstDay && current.terminationDate)) {
      assertLastDayAfterFirst(firstDay ?? current.hireDate, lastDay === undefined ? current.terminationDate : lastDay);
    }
    // A new percentage counts from today: what they already did keeps the
    // old one, unless the owner asks for the pending too (commission-rate-change.ts).
    const rateChange =
      fields.commissionRate !== undefined || fields.productCommissionRate !== undefined
        ? professionalRateChange(current, fields, await commissionTermsOf(this.prisma, tenantId))
        : null;
    // The same percentage, and the box ticked: what is pending at an earlier one takes it.
    const catchUp = !rateChange && applyRateToPending === true;
    const serviceIds = await this.salonServiceIds(tenantId, requestedServices);
    const locations = await this.salonLocationIds(tenantId, requestedLocations, primaryLocationId);
    // Their email put on a record nobody signs in with: the owner's own (owner-record.ts).
    const ownerUserId =
      !current.user && fields.email ? await ownerAccountFor(this.prisma, tenantId, { email: fields.email }) : null;

    // Dates arrive as "YYYY-MM-DD" from the forms; Prisma wants a Date. Raw,
    // every edit from the team list that carried the hire date was a 400.
    const professionalData = {
      ...fields,
      ...(ownerUserId ? { userId: ownerUserId } : {}),
      hireDate: firstDay,
      terminationDate: lastDay,
    };

    // The professional signs in with the email on their record (see
    // grantPanelAccess), so a new one there moves their login too -- if no
    // other account has it. The owner's own record is the salon's main
    // account, which is changed from that account, not from here.
    const login = current.user?.role === UserRole.staff ? current.user : null;
    const loginEmail = fields.email?.trim().toLowerCase();
    const moveLogin = !!login && !!loginEmail && loginEmail !== login.email.toLowerCase();
    if (moveLogin) {
      const taken = await this.prisma.user.findUnique({ where: { email: loginEmail }, select: { id: true } });
      if (taken && taken.id !== login!.id) throw new ConflictException(LOGIN_EMAIL_TAKEN);
    }

    try {
      // Back to active takes one of the plan's places: under the salon's
      // lock, so two reactivations at once cannot both fit.
      if (fields.isActive === true && !current.isActive) {
        await withProfessionalSlot(this.prisma, tenantId, (tx) =>
          tx.professional.update({ where: { id, tenantId }, data: { isActive: true } }),
        );
      }

      // The professional and the services they perform, all or nothing: a
      // failure between the delete and the create used to leave them with
      // no services at all. Left out, the services are not touched; an
      // empty list is "none" (it used to be ignored, so the last service
      // could never be unticked).
      const professional =
        serviceIds === undefined && !rateChange && !catchUp
          ? await this.prisma.professional.update({
              where: { id, tenantId },
              data: professionalData,
            })
          : await this.prisma.$transaction(async (tx: any) => {
              const updated = await tx.professional.update({
                where: { id, tenantId },
                data: professionalData,
              });
              if (rateChange) {
                await applyRateChanges(tx, tenantId, [rateChange], { includePending: applyRateToPending === true });
              }
              if (catchUp) {
                await applyRateToOtherPending(tx, tenantId, current, await commissionTermsOf(tx, tenantId));
              }
              if (serviceIds === undefined) return updated;
              const shared =
                othersKeepServices !== false ? await this.servicesOfTheWholeTeam(tx, tenantId, serviceIds) : [];
              await tx.professionalService.deleteMany({
                where: { professionalId: id },
              });
              if (serviceIds.length > 0) {
                await tx.professionalService.createMany({
                  data: serviceIds.map((serviceId) => ({
                    professionalId: id,
                    serviceId,
                  })),
                });
              }
              await this.keepForTheRest(tx, tenantId, id, shared);
              return updated;
            }, RATE_CHANGE_TX);

      await this.writeLocations(tenantId, id, locations);
      if (moveLogin) {
        await this.prisma.user.update({ where: { id: login!.id }, data: { email: loginEmail } });
      }
      // Deactivated: their own login goes too (it used to stay on). Coming
      // back does not restore it; the owner gives it again on purpose.
      if (fields.isActive === false) {
        await revokePanelLogin(this.prisma, tenantId, current.user?.id);
      }
      return professional;
    } catch (error) {
      this.saveError(error, "update");
    }
  }

  /** History survives the delete: see common/prisma/history-deletes.ts. */
  async remove(tenantId: string, id: string) {
    return deleteProfessionalKeepingHistory(this.prisma, tenantId, id);
  }

  async search(tenantId: string, query: string) {
    const professionals = await this.prisma.professional.findMany({
      where: {
        tenantId,
        OR: [
          { firstName: { contains: query, mode: "insensitive" } },
          { lastName: { contains: query, mode: "insensitive" } },
          { email: { contains: query, mode: "insensitive" } },
          { phone: { contains: query, mode: "insensitive" } },
        ],
      },
      take: 10,
      orderBy: { lastName: "asc" },
    });

    return professionals;
  }

  async getAvailability(tenantId: string, id: string) {
    const professional = await this.prisma.professional.findUnique({
      where: { id, tenantId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        workingHours: true,
        availability: true,
        appointments: {
          where: {
            status: { not: "cancelled" },
            scheduledDate: { gte: new Date() },
          },
          select: {
            id: true,
            scheduledDate: true,
            scheduledTime: true,
            duration: true,
            status: true,
          },
        },
      },
    });

    if (!professional) {
      throw new NotFoundException(PROFESSIONAL_NOT_FOUND);
    }

    return {
      professionalId: professional.id,
      name: `${professional.firstName} ${professional.lastName}`.trim(),
      workingHours: professional.workingHours,
      availability: professional.availability,
      upcomingAppointments: professional.appointments,
    };
  }

  async changePassword(
    tenantId: string,
    id: string,
    changePasswordDto: ChangeProfessionalPasswordDto,
  ) {
    const professional = await this.prisma.professional.findUnique({
      where: { id, tenantId },
      include: { user: true },
    });

    if (!professional) {
      throw new NotFoundException(PROFESSIONAL_NOT_FOUND);
    }

    if (!professional.user) {
      throw new BadRequestException(
        "Este profesional todavía no tiene acceso al panel. Dale acceso primero.",
      );
    }
    // The owner's own record is linked to the owner's account: an admin must
    // not be able to reset the owner's password from the team screen.
    if (professional.user.role !== UserRole.staff) {
      throw new BadRequestException(
        "Esta ficha es la de la cuenta principal del salón: su contraseña se cambia desde esa cuenta.",
      );
    }

    try {
      // Hash the new password
      const passwordHash = await bcrypt.hash(
        changePasswordDto.newPassword,
        Number(process.env.BCRYPT_ROUNDS) || 12,
      );

      // Update the user's password hash
      // A new password ends the sessions opened with the old one.
      await this.prisma.user.update({
        where: { id: professional.userId! },
        data: {
          passwordHash,
          // A reset link they had asked for would put another one back.
          passwordResetToken: null,
          passwordResetExpires: null,
          tokenVersion: { increment: 1 },
          loginAttempts: 0,
          lockedUntil: null,
        },
      });
      sessionRevocations.revoke({ userId: professional.userId! });
      tellPasswordChanged(this.email, professional.user, "salon", this.logger);

      return { success: true, message: "Contraseña actualizada" };
    } catch (error) {
      this.logger.error(`Error updating a professional password: ${(error as any)?.message ?? error}`);
      throw new BadRequestException("No se ha podido cambiar la contraseña. Inténtalo de nuevo.");
    }
  }

  /**
   * Gives a professional their own login to the panel: a staff account with
   * the email on their record and a first password the owner sets and hands
   * over (email delivery is not set up yet). Creating a professional only
   * ever created the record, so no professional could sign in, and the
   * "change password" button always failed for want of an account.
   *
   * Again on a professional whose access was removed: reactivated, with the
   * new password. Never on the owner's own record (another role's account).
   */
  async grantPanelAccess(tenantId: string, id: string, password: string) {
    const professional = await this.prisma.professional.findFirst({
      where: { id, tenantId },
      include: { user: { select: { id: true, role: true } } },
    });
    if (!professional) throw new NotFoundException(PROFESSIONAL_NOT_FOUND);
    // Deactivating takes the login away (revokePanelLogin); it must not come
    // back while they are still inactive.
    if (!professional.isActive) {
      throw new BadRequestException(
        "Este profesional está desactivado. Actívalo primero y luego dale acceso al panel.",
      );
    }
    const email = realEmail(professional.email)?.toLowerCase();
    if (!email) {
      throw new BadRequestException("Pon un email en la ficha: es con el que entrará al panel.");
    }
    const passwordHash = await bcrypt.hash(password, Number(process.env.BCRYPT_ROUNDS) || 12);

    if (professional.user) {
      if (professional.user.role !== UserRole.staff) {
        throw new BadRequestException(
          "Esta ficha es la de la cuenta principal del salón, que ya entra al panel.",
        );
      }
      await this.prisma.user.update({
        where: { id: professional.user.id },
        data: {
          passwordHash,
          passwordResetToken: null,
          passwordResetExpires: null,
          isActive: true,
          tokenVersion: { increment: 1 },
          loginAttempts: 0,
          lockedUntil: null,
        },
      });
      sessionRevocations.revoke({ userId: professional.user.id });
      return { active: true, email };
    }

    const taken = await this.prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (taken) {
      throw new ConflictException(
        "Ese email ya es de otra cuenta de KiraRoom. Pon en la ficha un email propio del profesional.",
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          tenantId,
          email,
          firstName: professional.firstName,
          lastName: professional.lastName,
          role: UserRole.staff,
          passwordHash,
          professionalId: professional.id,
          isActive: true,
        },
        select: { id: true },
      });
      await tx.professional.update({ where: { id: professional.id }, data: { userId: user.id } });
    });
    return { active: true, email };
  }

  /**
   * Removes a professional's login: the account is deactivated, its sessions
   * end, and the link to their calendar feed (ics.controller.ts) stops
   * working (their feed version moves on), so a calendar app they subscribed
   * no longer gets the salon's appointments. A new link is made for them in
   * Ajustes > Calendario if they come back.
   */
  async revokePanelAccess(tenantId: string, id: string) {
    const professional = await this.prisma.professional.findFirst({
      where: { id, tenantId },
      include: { user: { select: { id: true, role: true } } },
    });
    if (!professional) throw new NotFoundException(PROFESSIONAL_NOT_FOUND);
    if (!professional.user) return { active: false };
    if (professional.user.role !== UserRole.staff) {
      throw new BadRequestException("La cuenta principal del salón no se puede desactivar desde aquí.");
    }
    const userId = professional.user.id;
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { isActive: false, tokenVersion: { increment: 1 } } });
      await tx.professional.update({ where: { id: professional.id }, data: { icsFeedVersion: { increment: 1 } } });
    });
    // Signed out everywhere at once: requests (tokenVersion) and live sockets.
    sessionRevocations.revoke({ userId: professional.user.id });
    return { active: false };
  }
}

/** What the team list shows about a professional's login. */
export function panelAccessOf(
  user: { role: UserRole; isActive: boolean; email: string; lastLoginAt: Date | null } | null | undefined,
) {
  if (!user) return { status: "none" as const };
  if (user.role !== UserRole.staff) return { status: "owner" as const, email: user.email };
  return {
    status: user.isActive ? ("active" as const) : ("revoked" as const),
    email: user.email,
    lastLoginAt: user.lastLoginAt,
  };
}

