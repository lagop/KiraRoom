import { ConflictException } from "@nestjs/common";
import { phoneKey } from "../common/phone";
import { clientText as t } from "../translations/client-texts";

type Db = {
  $queryRaw: <T = unknown>(query: TemplateStringsArray, ...values: any[]) => Promise<T>;
};

/**
 * 409 CLIENT_PHONE_EXISTS when the phone is already another client's of the
 * salon: the team is asked first, and may go ahead (a family's phone,
 * `allowSamePhone`). Creating a client asked and editing one did not, so a
 * number typed on the wrong file ended up on two without a word.
 *
 * `editing`: the file being edited. Its own number is not another's, and
 * one it already had is not asked about again at every save.
 * `nameHer`: whether the caller may read whose phone it is (staff only see
 * their own clients).
 */
export async function assertPhoneIsNew(
  db: Db,
  tenantId: string,
  phone: string | null | undefined,
  opts: { nameHer?: boolean; editing?: { id: string; phone: string | null } } = {},
): Promise<void> {
  const key = phoneKey(phone);
  if (key.length !== 9) return;
  if (opts.editing && phoneKey(opts.editing.phone) === key) return;
  const rows = await db.$queryRaw<Array<{ id: string; firstName: string | null; lastName: string | null }>>`
    SELECT id, "firstName", "lastName" FROM clients
    WHERE "tenantId" = ${tenantId}
      AND right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 9) = ${key}
      AND id <> ${opts.editing?.id ?? ""}
    ORDER BY "createdAt" ASC
    LIMIT 1`;
  const other = rows[0];
  if (!other) return;
  const name = opts.nameHer ? `${other.firstName ?? ""} ${other.lastName ?? ""}`.trim() : "";
  throw new ConflictException({
    code: "CLIENT_PHONE_EXISTS",
    message: name ? t("clientfile.error.phoneOfNamed", { name }) : t("clientfile.error.phoneExists"),
  });
}
