-- The day the service was done, when it is not the invoice's issue date.
ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "operationDate" DATE;
