-- The booking page's id for an attempt: a retry after a lost answer finds the
-- appointment it made instead of booking a second one.
ALTER TABLE "appointments" ADD COLUMN "bookingRequestId" TEXT;
CREATE UNIQUE INDEX "appointments_tenantId_bookingRequestId_key" ON "appointments"("tenantId", "bookingRequestId");

-- Whether a location takes the visits and sales from before it was created.
-- Those that exist keep doing so: their reports do not change.
ALTER TABLE "locations" ADD COLUMN "hasPriorHistory" BOOLEAN NOT NULL DEFAULT false;
UPDATE "locations" SET "hasPriorHistory" = true;
