import { BadRequestException, ConflictException } from "@nestjs/common";
import { clientText as t } from "../translations/client-texts";
import { ClientStatus, Gender, NifType, Prisma } from "@prisma/client";
import { validateNif } from "../common/validation/nif.validator";
import { normalizeClientEmail, normalizeClientPhone } from "./client-contact";

/**
 * Turning a panel form into a Client write, shared by /clients and
 * /admin/clients so the two paths store the same thing.
 *
 * - An optional field sent as null (or "") is emptied; left out, untouched.
 * - The email is stored in lower case and the phone in international form
 *   with the salon's country (see client-contact.ts), so the same client is
 *   found again however her details were typed.
 * - The tax id is checked as a NIF/CIF/NIE unless its type is a passport
 *   or "other" document.
 */
export interface ClientWriteFields {
  firstName?: string;
  lastName?: string;
  email?: string | null;
  phone?: string | null;
  dateOfBirth?: string | Date | null;
  gender?: Gender | null;
  profileImage?: string | null;
  notes?: string | null;
  status?: ClientStatus;
  preferredLanguage?: string;
  preferredServices?: string[];
  preferredProfessionals?: string[];
  preferredTimes?: string[];
  communicationPreferences?: Record<string, any>;
  allergies?: string[];
  medicalConditions?: string[];
  tags?: string[];
  taxId?: string | null;
  taxIdType?: NifType | null;
}

export const CLIENT_EMAIL_TAKEN = t("clientfile.error.emailTaken");

/**
 * P2002 on Client is the salon's email being taken: @@unique([tenantId, email])
 * or its case-insensitive twin (migration 20261101110000_client_email_lowercase).
 * Say so, as a 409.
 */
export function rethrowClientWriteError(error: unknown): never {
  if ((error as { code?: string } | null)?.code === "P2002") {
    throw new ConflictException(CLIENT_EMAIL_TAKEN);
  }
  throw error;
}

/** Document types the NIF checksum does not apply to. */
const FREE_FORM_TAX_ID_TYPES: ReadonlySet<string> = new Set([NifType.passport, NifType.other]);

/**
 * A client's tax id as it should be stored: NIF / CIF / NIE are checked
 * (the AEAT rejects malformed ones on an invoice) and normalized; a
 * passport or "other" document is stored as typed, trimmed and uppercased.
 * Empty means none (null); undefined means "not sent".
 */
export function normalizeClientTaxId(
  taxId: string | null | undefined,
  taxIdType: string | null | undefined,
): string | null | undefined {
  if (taxId === undefined) return undefined;
  if (taxId === null) return null;
  const trimmed = taxId.trim();
  if (!trimmed) return null;
  if (taxIdType && FREE_FORM_TAX_ID_TYPES.has(taxIdType)) {
    return trimmed.toUpperCase();
  }
  const v = validateNif(trimmed);
  if (!v.valid) {
    throw new BadRequestException(t("clientfile.error.taxIdInvalid", { error: String(v.error) }));
  }
  return v.normalized ?? trimmed;
}

/** Optional text: undefined untouched, null / blank emptied, else trimmed. */
function optionalText(v: string | null | undefined): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const trimmed = v.trim();
  return trimmed === "" ? null : trimmed;
}

function optionalDate(v: string | Date | null | undefined): Date | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  return new Date(v);
}

function optionalEnum<T>(v: T | null | undefined | ""): T | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  return v;
}

/** The fields every write shares, already emptied / trimmed. */
function commonFields(dto: ClientWriteFields, country: string) {
  return {
    firstName: dto.firstName?.trim(),
    lastName: dto.lastName?.trim(),
    email: normalizeClientEmail(dto.email),
    phone: normalizeClientPhone(dto.phone, country),
    dateOfBirth: optionalDate(dto.dateOfBirth),
    gender: optionalEnum(dto.gender),
    profileImage: optionalText(dto.profileImage),
    notes: optionalText(dto.notes),
    status: dto.status,
    preferredLanguage: dto.preferredLanguage,
    preferredServices: dto.preferredServices,
    preferredProfessionals: dto.preferredProfessionals,
    preferredTimes: dto.preferredTimes,
    communicationPreferences: dto.communicationPreferences,
    allergies: dto.allergies,
    medicalConditions: dto.medicalConditions,
    tags: dto.tags,
  };
}

/** Prisma rejects explicit undefined for nothing, but keep the payload tidy. */
function withoutUndefined<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

/** `country`: the salon's, for a phone typed without a prefix. */
export function buildClientCreateData(
  tenantId: string,
  dto: ClientWriteFields,
  country = "ES",
): Prisma.ClientUncheckedCreateInput {
  const taxIdType = optionalEnum(dto.taxIdType);
  const fields = commonFields(dto, country);
  if (!fields.firstName || !fields.lastName) {
    throw new BadRequestException(t("clientfile.error.nameRequired"));
  }
  return withoutUndefined({
    ...fields,
    firstName: fields.firstName,
    lastName: fields.lastName,
    tenantId,
    status: dto.status ?? ClientStatus.active,
    taxId: normalizeClientTaxId(dto.taxId, taxIdType),
    taxIdType,
  }) as Prisma.ClientUncheckedCreateInput;
}

/**
 * An update. `current` is the stored tax id and type: changing only the
 * type (e.g. passport → NIF) re-checks the id already on file. Given the
 * stored email, the same address sent back in another case is left alone:
 * not a change, and no clash with a record saved before emails were
 * lower-cased.
 */
export function buildClientUpdateData(
  dto: ClientWriteFields,
  current: { taxId: string | null; taxIdType: NifType | null; email?: string | null },
  country = "ES",
): Prisma.ClientUncheckedUpdateInput {
  const taxIdType = optionalEnum(dto.taxIdType);
  const effectiveType = taxIdType !== undefined ? taxIdType : current.taxIdType;
  let taxId: string | null | undefined;
  if (dto.taxId !== undefined) {
    taxId = normalizeClientTaxId(dto.taxId, effectiveType);
  } else if (taxIdType !== undefined && current.taxId) {
    taxId = normalizeClientTaxId(current.taxId, effectiveType);
  }
  const fields = commonFields(dto, country);
  if (fields.email && current.email && fields.email === current.email.trim().toLowerCase()) {
    fields.email = undefined;
  }
  return withoutUndefined({ ...fields, taxId, taxIdType }) as Prisma.ClientUncheckedUpdateInput;
}
