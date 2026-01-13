-- CreateTable: KeywordSearchCursor for manual search pagination tracking
-- This tracks cursor/bookmark for manual "scrape more" searches from the UI
-- Unlike ScrapingCursor (tied to SearchAutomation), this tracks by keywords

CREATE TABLE IF NOT EXISTS "KeywordSearchCursor" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "linkedInAccountId" TEXT NOT NULL,
    "keywordsHash" TEXT NOT NULL,
    "keywords" TEXT NOT NULL,
    "salesNavUrl" TEXT,
    "cursor" TEXT,
    "lastCursorValue" TEXT,
    "currentPage" INTEGER NOT NULL DEFAULT 0,
    "itemsPerPage" INTEGER NOT NULL DEFAULT 10,
    "totalItemsFound" INTEGER NOT NULL DEFAULT 0,
    "isComplete" BOOLEAN NOT NULL DEFAULT false,
    "errorMessage" TEXT,
    "lastScrapedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KeywordSearchCursor_pkey" PRIMARY KEY ("id")
);

-- Add unique constraint: one cursor per tenant + account + keywords combination
CREATE UNIQUE INDEX IF NOT EXISTS "KeywordSearchCursor_tenantId_linkedInAccountId_keywordsHash_key" 
    ON "KeywordSearchCursor"("tenantId", "linkedInAccountId", "keywordsHash");

-- Add indexes for efficient queries
CREATE INDEX IF NOT EXISTS "KeywordSearchCursor_tenantId_idx" ON "KeywordSearchCursor"("tenantId");
CREATE INDEX IF NOT EXISTS "KeywordSearchCursor_linkedInAccountId_idx" ON "KeywordSearchCursor"("linkedInAccountId");
CREATE INDEX IF NOT EXISTS "KeywordSearchCursor_keywordsHash_idx" ON "KeywordSearchCursor"("keywordsHash");
CREATE INDEX IF NOT EXISTS "KeywordSearchCursor_isComplete_idx" ON "KeywordSearchCursor"("isComplete");

-- Add foreign key constraints (only if they don't exist)
DO $$ 
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'KeywordSearchCursor_tenantId_fkey') THEN
        ALTER TABLE "KeywordSearchCursor" ADD CONSTRAINT "KeywordSearchCursor_tenantId_fkey" 
            FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

DO $$ 
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'KeywordSearchCursor_linkedInAccountId_fkey') THEN
        ALTER TABLE "KeywordSearchCursor" ADD CONSTRAINT "KeywordSearchCursor_linkedInAccountId_fkey" 
            FOREIGN KEY ("linkedInAccountId") REFERENCES "LinkedInAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

