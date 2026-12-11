-- «Tus dispositivos»: each session says what device it is, whether it was
-- signed in from the installed app (a long session, renewed on every
-- refresh), when it was last used, and the account's session version when
-- it started (a logout everywhere or a new password ends it).
ALTER TABLE "auth_sessions" ADD COLUMN "longLived" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "auth_sessions" ADD COLUMN "deviceLabel" TEXT;
ALTER TABLE "auth_sessions" ADD COLUMN "lastUsedAt" TIMESTAMP(3);
ALTER TABLE "auth_sessions" ADD COLUMN "tokenVersion" INTEGER;
