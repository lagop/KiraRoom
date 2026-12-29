-- The commission of a visit's other professionals: each earns on the services
-- they did. The visit's own columns keep the commission of its main one.
-- A visit whose commission was already paid keeps it whole on the main one.
CREATE TABLE "appointment_commission_parts" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "tenantId" TEXT NOT NULL,
    "appointmentId" TEXT NOT NULL,
    "professionalId" TEXT NOT NULL,
    "commissionRate" DECIMAL(65,30),
    "commissionAmount" DECIMAL(65,30),
    "commissionPaid" BOOLEAN NOT NULL DEFAULT false,
    "commissionDate" TIMESTAMP(3),

    CONSTRAINT "appointment_commission_parts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "appointment_commission_parts_appointmentId_professionalId_key" ON "appointment_commission_parts"("appointmentId", "professionalId");
CREATE INDEX "appointment_commission_parts_tenantId_professionalId_idx" ON "appointment_commission_parts"("tenantId", "professionalId");
ALTER TABLE "appointment_commission_parts" ADD CONSTRAINT "appointment_commission_parts_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "appointments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
