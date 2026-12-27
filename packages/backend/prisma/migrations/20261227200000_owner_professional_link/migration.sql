-- The owner's own professional record was created without a link to their
-- account (professionals/owner-record.ts): the till did not know them as a
-- professional. Linked here by email, one record per account, where neither
-- side has a link yet.
UPDATE "professionals" p
SET "userId" = u."id"
FROM "users" u
WHERE p."userId" IS NULL
  AND u."tenantId" = p."tenantId"
  AND u."role" = 'owner'
  AND lower(trim(p."email")) = lower(trim(u."email"))
  AND NOT EXISTS (SELECT 1 FROM "professionals" o WHERE o."userId" = u."id")
  AND p."id" = (
    SELECT x."id" FROM "professionals" x
    WHERE x."tenantId" = p."tenantId" AND x."userId" IS NULL AND lower(trim(x."email")) = lower(trim(u."email"))
    ORDER BY x."isActive" DESC, x."createdAt" ASC
    LIMIT 1
  );
