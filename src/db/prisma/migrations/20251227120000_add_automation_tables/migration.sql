-- CreateEnum
CREATE TYPE "AutomationStatus" AS ENUM ('RUNNING', 'PAUSED', 'COMPLETED', 'STOPPED');

-- CreateTable
CREATE TABLE "SearchAutomation" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "tenantId" TEXT NOT NULL,
    "keywords" TEXT,
    "location" TEXT,
    "industry" TEXT,
    "company_size" TEXT,
    "limit" INTEGER NOT NULL DEFAULT 25,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "scheduleInterval" TEXT NOT NULL DEFAULT 'DAILY',
    "autoSendInvitations" BOOLEAN NOT NULL DEFAULT false,
    "invitationMessage" TEXT,
    "campaignId" TEXT,
    "lastRunAt" TIMESTAMP(3),
    "nextRunAt" TIMESTAMP(3),
    "totalRuns" INTEGER NOT NULL DEFAULT 0,
    "totalProspectsFound" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SearchAutomation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConnectionAutomation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "linkedInAccountId" TEXT NOT NULL,
    "status" "AutomationStatus" NOT NULL DEFAULT 'RUNNING',
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "requestsPerDay" INTEGER NOT NULL DEFAULT 15,
    "locations" TEXT,
    "industries" TEXT,
    "keywords" TEXT,
    "jobTitles" TEXT,
    "totalRequests" INTEGER NOT NULL DEFAULT 0,
    "sentRequests" INTEGER NOT NULL DEFAULT 0,
    "acceptedRequests" INTEGER NOT NULL DEFAULT 0,
    "pendingRequests" INTEGER NOT NULL DEFAULT 0,
    "stoppedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConnectionAutomation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DailyAccountUsage" (
    "id" TEXT NOT NULL,
    "linkedInAccountId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "connectionsSent" INTEGER NOT NULL DEFAULT 0,
    "inMailsSent" INTEGER NOT NULL DEFAULT 0,
    "messagesSent" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DailyAccountUsage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SearchAutomation_tenantId_idx" ON "SearchAutomation"("tenantId");

-- CreateIndex
CREATE INDEX "SearchAutomation_enabled_idx" ON "SearchAutomation"("enabled");

-- CreateIndex
CREATE INDEX "SearchAutomation_campaignId_idx" ON "SearchAutomation"("campaignId");

-- CreateIndex
CREATE INDEX "ConnectionAutomation_tenantId_idx" ON "ConnectionAutomation"("tenantId");

-- CreateIndex
CREATE INDEX "ConnectionAutomation_linkedInAccountId_idx" ON "ConnectionAutomation"("linkedInAccountId");

-- CreateIndex
CREATE INDEX "ConnectionAutomation_status_idx" ON "ConnectionAutomation"("status");

-- CreateIndex
CREATE INDEX "ConnectionAutomation_createdAt_idx" ON "ConnectionAutomation"("createdAt");

-- CreateIndex
CREATE INDEX "DailyAccountUsage_linkedInAccountId_date_idx" ON "DailyAccountUsage"("linkedInAccountId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "DailyAccountUsage_linkedInAccountId_date_key" ON "DailyAccountUsage"("linkedInAccountId", "date");

-- AddForeignKey
ALTER TABLE "SearchAutomation" ADD CONSTRAINT "SearchAutomation_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchAutomation" ADD CONSTRAINT "SearchAutomation_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConnectionAutomation" ADD CONSTRAINT "ConnectionAutomation_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConnectionAutomation" ADD CONSTRAINT "ConnectionAutomation_linkedInAccountId_fkey" FOREIGN KEY ("linkedInAccountId") REFERENCES "LinkedInAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyAccountUsage" ADD CONSTRAINT "DailyAccountUsage_linkedInAccountId_fkey" FOREIGN KEY ("linkedInAccountId") REFERENCES "LinkedInAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
