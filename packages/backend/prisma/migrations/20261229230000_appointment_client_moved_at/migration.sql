-- When the client moved her appointment herself, from the link in her notice.
-- Once per booking; null: she has not.
ALTER TABLE "appointments" ADD COLUMN "clientMovedAt" TIMESTAMP(3);
