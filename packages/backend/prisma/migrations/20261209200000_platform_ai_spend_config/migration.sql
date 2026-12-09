-- The monthly AI spend limit the platform owner set in Anthropic's console,
-- typed again in KiraRoom's console so KiraRoom can warn at 50 %, 80 % and
-- 100 % of it before Anthropic stops every AI call. A singleton row.
CREATE TABLE "platform_ai_spend_config" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "monthlyLimitUsd" INTEGER NOT NULL DEFAULT 50,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "platform_ai_spend_config_pkey" PRIMARY KEY ("id")
);
