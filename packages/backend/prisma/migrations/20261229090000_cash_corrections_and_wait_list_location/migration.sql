-- A miscounted close is not rewritten: the owner adds what was really in the
-- drawer, with why. Dated and signed; the close keeps its own figures.
CREATE TABLE "cash_session_corrections" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "tenantId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "countedCashCents" INTEGER NOT NULL,
    "note" VARCHAR(500) NOT NULL,
    "createdById" TEXT NOT NULL,

    CONSTRAINT "cash_session_corrections_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "cash_session_corrections_sessionId_createdAt_idx" ON "cash_session_corrections"("sessionId", "createdAt");
CREATE INDEX "cash_session_corrections_tenantId_idx" ON "cash_session_corrections"("tenantId");
ALTER TABLE "cash_session_corrections" ADD CONSTRAINT "cash_session_corrections_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cash_session_corrections" ADD CONSTRAINT "cash_session_corrections_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "cash_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The location a client waits for (multi-local). Null: any of them.
ALTER TABLE "wait_list" ADD COLUMN "locationId" TEXT;
ALTER TABLE "wait_list" ADD CONSTRAINT "wait_list_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "wait_list_locationId_idx" ON "wait_list"("locationId");
