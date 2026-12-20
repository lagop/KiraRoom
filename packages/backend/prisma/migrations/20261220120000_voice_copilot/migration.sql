-- AlterTable
ALTER TABLE "action_approvals" ADD COLUMN     "viaVoice" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "voice_orders" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "provider" TEXT,
    "audioMs" INTEGER NOT NULL DEFAULT 0,
    "costMicroUsd" INTEGER NOT NULL DEFAULT 0,
    "paidBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "usedAt" TIMESTAMP(3),

    CONSTRAINT "voice_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "voice_usage_months" (
    "tenantId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "planUsed" INTEGER NOT NULL DEFAULT 0,
    "packUsed" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "voice_usage_months_pkey" PRIMARY KEY ("tenantId","month")
);

-- CreateTable
CREATE TABLE "voice_credit_wallet" (
    "tenantId" TEXT NOT NULL,
    "creditsRemaining" INTEGER NOT NULL DEFAULT 0,
    "creditsPurchasedTotal" INTEGER NOT NULL DEFAULT 0,
    "creditsUsedTotal" INTEGER NOT NULL DEFAULT 0,
    "lastTopupAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "voice_credit_wallet_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "voice_pack_purchases" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "tenantId" TEXT NOT NULL,
    "orders" INTEGER NOT NULL,
    "priceCents" INTEGER NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'stripe',
    "stripeCheckoutSessionId" TEXT,

    CONSTRAINT "voice_pack_purchases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "voice_keys" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "hint" TEXT NOT NULL,
    "tokenVersion" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "voice_keys_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "voice_orders_tenantId_createdAt_idx" ON "voice_orders"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "voice_orders_userId_createdAt_idx" ON "voice_orders"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "voice_orders_createdAt_idx" ON "voice_orders"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "voice_pack_purchases_stripeCheckoutSessionId_key" ON "voice_pack_purchases"("stripeCheckoutSessionId");

-- CreateIndex
CREATE INDEX "voice_pack_purchases_tenantId_createdAt_idx" ON "voice_pack_purchases"("tenantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "voice_keys_keyHash_key" ON "voice_keys"("keyHash");

-- CreateIndex
CREATE INDEX "voice_keys_userId_idx" ON "voice_keys"("userId");

-- CreateIndex
CREATE INDEX "voice_keys_tenantId_idx" ON "voice_keys"("tenantId");

-- AddForeignKey
ALTER TABLE "voice_orders" ADD CONSTRAINT "voice_orders_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "voice_orders" ADD CONSTRAINT "voice_orders_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "voice_usage_months" ADD CONSTRAINT "voice_usage_months_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "voice_credit_wallet" ADD CONSTRAINT "voice_credit_wallet_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "voice_pack_purchases" ADD CONSTRAINT "voice_pack_purchases_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "voice_keys" ADD CONSTRAINT "voice_keys_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "voice_keys" ADD CONSTRAINT "voice_keys_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The add-on «Copiloto por voz»: listed as «Próximamente» (purchasable =
-- false). A salon gets it only when the console grants it, and nothing
-- works until VOICE_ENABLED=true on the server.
INSERT INTO "add_ons" ("id", "key", "name", "description", "monthlyPriceCents", "currency", "unlocks", "metered", "isActive", "purchasable", "sortOrder", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid()::text, 'copilot_voice', 'Copiloto por voz', 'Habla con el copiloto sin tocar la pantalla: pregunta por la agenda, mueve citas y apunta fórmulas mientras trabajas. Incluye 2.000 órdenes de voz al mes para todo el salón.', 1900, 'EUR', '["copilot_voice"]', false, true, false, 45, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
