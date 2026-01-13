-- Add searchAutomationId to Prospect table to link prospects to their source automation
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "searchAutomationId" TEXT;

-- Add index for searchAutomationId
CREATE INDEX IF NOT EXISTS "Prospect_searchAutomationId_idx" ON "Prospect"("searchAutomationId");

-- Add foreign key constraint (only if it doesn't exist)
DO $$ 
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Prospect_searchAutomationId_fkey') THEN
        ALTER TABLE "Prospect" ADD CONSTRAINT "Prospect_searchAutomationId_fkey" 
            FOREIGN KEY ("searchAutomationId") REFERENCES "SearchAutomation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

-- Add linkedInAccountId to SearchAutomation
ALTER TABLE "SearchAutomation" ADD COLUMN IF NOT EXISTS "linkedInAccountId" TEXT;
ALTER TABLE "SearchAutomation" ADD COLUMN IF NOT EXISTS "jobTitles" TEXT;
ALTER TABLE "SearchAutomation" ADD COLUMN IF NOT EXISTS "startDate" TIMESTAMP(3);
ALTER TABLE "SearchAutomation" ADD COLUMN IF NOT EXISTS "endDate" TIMESTAMP(3);

-- Add index for linkedInAccountId on SearchAutomation
CREATE INDEX IF NOT EXISTS "SearchAutomation_linkedInAccountId_idx" ON "SearchAutomation"("linkedInAccountId");

-- Add foreign key constraint for linkedInAccountId (only if it doesn't exist)
DO $$ 
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SearchAutomation_linkedInAccountId_fkey') THEN
        ALTER TABLE "SearchAutomation" ADD CONSTRAINT "SearchAutomation_linkedInAccountId_fkey" 
            FOREIGN KEY ("linkedInAccountId") REFERENCES "LinkedInAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

