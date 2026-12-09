-- The trial's onboarding emails to the owner (day 1 "confirma tu correo",
-- day 4 "comparte tu enlace", day 7 "tu primera reserva"): one row per salon
-- and kind, written before the send as its claim, so each goes once.
CREATE TABLE "tenant_lifecycle_emails" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_lifecycle_emails_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "tenant_lifecycle_emails_tenantId_kind_key" ON "tenant_lifecycle_emails"("tenantId", "kind");

ALTER TABLE "tenant_lifecycle_emails" ADD CONSTRAINT "tenant_lifecycle_emails_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
