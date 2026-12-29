-- "Suspender" from the console keeps what the salon had, so that "Reactivar" can give it back.
ALTER TABLE "tenants" ADD COLUMN "suspendRestore" JSONB;
