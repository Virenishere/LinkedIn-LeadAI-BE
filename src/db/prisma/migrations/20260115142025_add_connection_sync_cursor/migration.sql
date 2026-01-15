-- Add connection sync cursor tracking fields to LinkedInAccount
-- These fields enable incremental sync by tracking the last processed page and cursor

ALTER TABLE "LinkedInAccount" 
ADD COLUMN IF NOT EXISTS "connectionSyncCursor" TEXT,
ADD COLUMN IF NOT EXISTS "connectionSyncPage" INTEGER,
ADD COLUMN IF NOT EXISTS "connectionSyncTotalPages" INTEGER,
ADD COLUMN IF NOT EXISTS "lastConnectionSyncAt" TIMESTAMP(3);

-- Add comment for documentation
COMMENT ON COLUMN "LinkedInAccount"."connectionSyncCursor" IS 'Last cursor processed during connection sync for incremental fetching';
COMMENT ON COLUMN "LinkedInAccount"."connectionSyncPage" IS 'Last page number processed during connection sync';
COMMENT ON COLUMN "LinkedInAccount"."connectionSyncTotalPages" IS 'Total pages known at last sync';
COMMENT ON COLUMN "LinkedInAccount"."lastConnectionSyncAt" IS 'Timestamp of last connection sync operation';

