-- Step 2: Add new ProspectStatus values
ALTER TYPE "ProspectStatus" ADD VALUE IF NOT EXISTS 'IN_PIPELINE';
ALTER TYPE "ProspectStatus" ADD VALUE IF NOT EXISTS 'OPEN_PROFILE';

-- Step 2: Add new columns to Prospect table for Sales Nav pipeline tracking
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "salesNavId" TEXT;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "attendeeId" TEXT;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "summary" TEXT;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "channel" TEXT NOT NULL DEFAULT 'Linkedin';
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "isOpenProfile" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "getRequest" TEXT NOT NULL DEFAULT 'Null';
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "emailVerified" TEXT NOT NULL DEFAULT 'Not yet';
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "importFromUnipile" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "jobDescription" TEXT;

-- Step 2: Add indexes for new columns
CREATE INDEX IF NOT EXISTS "Prospect_salesNavId_idx" ON "Prospect"("salesNavId");
CREATE INDEX IF NOT EXISTS "Prospect_attendeeId_idx" ON "Prospect"("attendeeId");
CREATE INDEX IF NOT EXISTS "Prospect_isOpenProfile_idx" ON "Prospect"("isOpenProfile");

-- Step 2: Create ScrapingCursor table for pagination/bookmark tracking
CREATE TABLE IF NOT EXISTS "ScrapingCursor" (
    "id" TEXT NOT NULL,
    "searchAutomationId" TEXT NOT NULL,
    "cursor" TEXT,
    "salesNavSearchUrl" TEXT,
    "currentPage" INTEGER NOT NULL DEFAULT 0,
    "totalPages" INTEGER,
    "itemsPerPage" INTEGER NOT NULL DEFAULT 10,
    "totalItemsFound" INTEGER NOT NULL DEFAULT 0,
    "isComplete" BOOLEAN NOT NULL DEFAULT false,
    "lastCursorValue" TEXT,
    "errorMessage" TEXT,
    "dailyLimit" INTEGER NOT NULL DEFAULT 100,
    "scrapedToday" INTEGER NOT NULL DEFAULT 0,
    "lastResetDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastScrapedAt" TIMESTAMP(3),
    "nextScheduledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScrapingCursor_pkey" PRIMARY KEY ("id")
);

-- Add unique constraint on searchAutomationId
CREATE UNIQUE INDEX IF NOT EXISTS "ScrapingCursor_searchAutomationId_key" ON "ScrapingCursor"("searchAutomationId");

-- Add indexes for ScrapingCursor
CREATE INDEX IF NOT EXISTS "ScrapingCursor_searchAutomationId_idx" ON "ScrapingCursor"("searchAutomationId");
CREATE INDEX IF NOT EXISTS "ScrapingCursor_isComplete_idx" ON "ScrapingCursor"("isComplete");
CREATE INDEX IF NOT EXISTS "ScrapingCursor_nextScheduledAt_idx" ON "ScrapingCursor"("nextScheduledAt");

-- Add foreign key constraint
ALTER TABLE "ScrapingCursor" ADD CONSTRAINT "ScrapingCursor_searchAutomationId_fkey" 
    FOREIGN KEY ("searchAutomationId") REFERENCES "SearchAutomation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Update default status for new prospects (optional - only for new records)
-- Existing SCRAPED records will remain as SCRAPED
-- New records will default to IN_PIPELINE

