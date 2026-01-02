-- Create AutomationStatus enum if it doesn't exist
DO $$ BEGIN
    CREATE TYPE "AutomationStatus" AS ENUM ('RUNNING', 'PAUSED', 'COMPLETED', 'STOPPED');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- Create SearchAutomation table if it doesn't exist
CREATE TABLE IF NOT EXISTS "SearchAutomation" (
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

-- Create ConnectionAutomation table if it doesn't exist
CREATE TABLE IF NOT EXISTS "ConnectionAutomation" (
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

-- Create DailyAccountUsage table if it doesn't exist
CREATE TABLE IF NOT EXISTS "DailyAccountUsage" (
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

-- Create indexes (only if they don't exist)
CREATE INDEX IF NOT EXISTS "SearchAutomation_tenantId_idx" ON "SearchAutomation"("tenantId");
CREATE INDEX IF NOT EXISTS "SearchAutomation_enabled_idx" ON "SearchAutomation"("enabled");
CREATE INDEX IF NOT EXISTS "SearchAutomation_campaignId_idx" ON "SearchAutomation"("campaignId");
CREATE INDEX IF NOT EXISTS "ConnectionAutomation_tenantId_idx" ON "ConnectionAutomation"("tenantId");
CREATE INDEX IF NOT EXISTS "ConnectionAutomation_linkedInAccountId_idx" ON "ConnectionAutomation"("linkedInAccountId");
CREATE INDEX IF NOT EXISTS "ConnectionAutomation_status_idx" ON "ConnectionAutomation"("status");
CREATE INDEX IF NOT EXISTS "ConnectionAutomation_createdAt_idx" ON "ConnectionAutomation"("createdAt");
CREATE INDEX IF NOT EXISTS "DailyAccountUsage_linkedInAccountId_date_idx" ON "DailyAccountUsage"("linkedInAccountId", "date");
CREATE UNIQUE INDEX IF NOT EXISTS "DailyAccountUsage_linkedInAccountId_date_key" ON "DailyAccountUsage"("linkedInAccountId", "date");

-- Add foreign keys (only if they don't exist and referenced tables exist)
DO $$ 
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'Tenant') THEN
        IF NOT EXISTS (
            SELECT 1 FROM information_schema.table_constraints 
            WHERE constraint_name = 'SearchAutomation_tenantId_fkey'
        ) THEN
            ALTER TABLE "SearchAutomation" ADD CONSTRAINT "SearchAutomation_tenantId_fkey" 
            FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
        END IF;
    END IF;
END $$;

DO $$ 
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'Campaign') THEN
        IF NOT EXISTS (
            SELECT 1 FROM information_schema.table_constraints 
            WHERE constraint_name = 'SearchAutomation_campaignId_fkey'
        ) THEN
            ALTER TABLE "SearchAutomation" ADD CONSTRAINT "SearchAutomation_campaignId_fkey" 
            FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;
        END IF;
    END IF;
END $$;

DO $$ 
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'Tenant') THEN
        IF NOT EXISTS (
            SELECT 1 FROM information_schema.table_constraints 
            WHERE constraint_name = 'ConnectionAutomation_tenantId_fkey'
        ) THEN
            ALTER TABLE "ConnectionAutomation" ADD CONSTRAINT "ConnectionAutomation_tenantId_fkey" 
            FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
        END IF;
    END IF;
END $$;

DO $$ 
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'LinkedInAccount') THEN
        IF NOT EXISTS (
            SELECT 1 FROM information_schema.table_constraints 
            WHERE constraint_name = 'ConnectionAutomation_linkedInAccountId_fkey'
        ) THEN
            ALTER TABLE "ConnectionAutomation" ADD CONSTRAINT "ConnectionAutomation_linkedInAccountId_fkey" 
            FOREIGN KEY ("linkedInAccountId") REFERENCES "LinkedInAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
        END IF;
    END IF;
END $$;

DO $$ 
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'LinkedInAccount') THEN
        IF NOT EXISTS (
            SELECT 1 FROM information_schema.table_constraints 
            WHERE constraint_name = 'DailyAccountUsage_linkedInAccountId_fkey'
        ) THEN
            ALTER TABLE "DailyAccountUsage" ADD CONSTRAINT "DailyAccountUsage_linkedInAccountId_fkey" 
            FOREIGN KEY ("linkedInAccountId") REFERENCES "LinkedInAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
        END IF;
    END IF;
END $$;
