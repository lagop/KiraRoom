-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "founderPriceCents" INTEGER,
ADD COLUMN     "heardFrom" VARCHAR(40),
ADD COLUMN     "referralCode" VARCHAR(16),
ADD COLUMN     "referredByTenantId" TEXT,
ADD COLUMN     "signupCampaign" VARCHAR(60),
ADD COLUMN     "signupMedium" VARCHAR(40),
ADD COLUMN     "signupSource" VARCHAR(40);

-- CreateTable
CREATE TABLE "referral_rewards" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "referrerTenantId" TEXT NOT NULL,
    "status" VARCHAR(12) NOT NULL DEFAULT 'pending',
    "reason" VARCHAR(60),
    "referredCents" INTEGER,
    "referredCreditId" TEXT,
    "referrerCents" INTEGER,
    "referrerCreditId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "referral_rewards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing_leads" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "page" VARCHAR(120),
    "source" VARCHAR(40),
    "consentVersion" VARCHAR(20) NOT NULL,
    "consentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "consentIp" VARCHAR(64),
    "confirmationSentAt" TIMESTAMP(3),
    "confirmedAt" TIMESTAMP(3),
    "unsubscribedAt" TIMESTAMP(3),
    "unsubscribeReason" VARCHAR(20),
    "signedUpAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "marketing_leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing_lead_emails" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "marketing_lead_emails_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "referral_rewards_tenantId_key" ON "referral_rewards"("tenantId");

-- CreateIndex
CREATE INDEX "referral_rewards_referrerTenantId_createdAt_idx" ON "referral_rewards"("referrerTenantId", "createdAt");

-- CreateIndex
CREATE INDEX "referral_rewards_status_idx" ON "referral_rewards"("status");

-- CreateIndex
CREATE UNIQUE INDEX "marketing_leads_email_key" ON "marketing_leads"("email");

-- CreateIndex
CREATE INDEX "marketing_leads_confirmedAt_idx" ON "marketing_leads"("confirmedAt");

-- CreateIndex
CREATE UNIQUE INDEX "marketing_lead_emails_leadId_kind_key" ON "marketing_lead_emails"("leadId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "tenants_referralCode_key" ON "tenants"("referralCode");

-- CreateIndex
CREATE INDEX "tenants_referredByTenantId_idx" ON "tenants"("referredByTenantId");

-- AddForeignKey
ALTER TABLE "referral_rewards" ADD CONSTRAINT "referral_rewards_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marketing_lead_emails" ADD CONSTRAINT "marketing_lead_emails_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "marketing_leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

