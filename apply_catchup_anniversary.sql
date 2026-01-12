-- Standalone SQL script to create CatchupAnniversary table
-- Run this directly on your database if needed:
-- psql $DATABASE_URL -f apply_catchup_anniversary.sql

-- CreateTable
CREATE TABLE IF NOT EXISTS "CatchupAnniversary" (
    "id" TEXT NOT NULL,
    "linkedInUrl" TEXT,
    "linkedInId" TEXT,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "headline" TEXT,
    "location" TEXT,
    "company" TEXT,
    "position" TEXT,
    "avatarUrl" TEXT,
    "sector" TEXT,
    "anniversaryDate" TIMESTAMP(3) NOT NULL,
    "anniversaryType" TEXT,
    "years" INTEGER,
    "connectionStatus" TEXT,
    "isConnected" BOOLEAN NOT NULL DEFAULT false,
    "wishedAt" TIMESTAMP(3),
    "wishMessage" TEXT,
    "wishStatus" TEXT DEFAULT 'PENDING',
    "tenantId" TEXT NOT NULL,
    "linkedInAccountId" TEXT,
    "source" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatchupAnniversary_pkey" PRIMARY KEY ("id")
);

-- CreateIndex (with IF NOT EXISTS check)
DO $$ 
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'CatchupAnniversary_tenantId_idx') THEN
        CREATE INDEX "CatchupAnniversary_tenantId_idx" ON "CatchupAnniversary"("tenantId");
    END IF;
    
    IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'CatchupAnniversary_linkedInAccountId_idx') THEN
        CREATE INDEX "CatchupAnniversary_linkedInAccountId_idx" ON "CatchupAnniversary"("linkedInAccountId");
    END IF;
    
    IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'CatchupAnniversary_anniversaryDate_idx') THEN
        CREATE INDEX "CatchupAnniversary_anniversaryDate_idx" ON "CatchupAnniversary"("anniversaryDate");
    END IF;
    
    IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'CatchupAnniversary_sector_idx') THEN
        CREATE INDEX "CatchupAnniversary_sector_idx" ON "CatchupAnniversary"("sector");
    END IF;
    
    IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'CatchupAnniversary_isConnected_idx') THEN
        CREATE INDEX "CatchupAnniversary_isConnected_idx" ON "CatchupAnniversary"("isConnected");
    END IF;
    
    IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'CatchupAnniversary_wishStatus_idx') THEN
        CREATE INDEX "CatchupAnniversary_wishStatus_idx" ON "CatchupAnniversary"("wishStatus");
    END IF;
END $$;

-- CreateUniqueIndex (with IF NOT EXISTS check)
DO $$ 
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'CatchupAnniversary_tenantId_linkedInId_anniversaryDate_key') THEN
        CREATE UNIQUE INDEX "CatchupAnniversary_tenantId_linkedInId_anniversaryDate_key" ON "CatchupAnniversary"("tenantId", "linkedInId", "anniversaryDate");
    END IF;
END $$;

-- AddForeignKey (with IF NOT EXISTS check)
DO $$ 
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint 
        WHERE conname = 'CatchupAnniversary_tenantId_fkey'
    ) THEN
        ALTER TABLE "CatchupAnniversary" ADD CONSTRAINT "CatchupAnniversary_tenantId_fkey" 
        FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint 
        WHERE conname = 'CatchupAnniversary_linkedInAccountId_fkey'
    ) THEN
        ALTER TABLE "CatchupAnniversary" ADD CONSTRAINT "CatchupAnniversary_linkedInAccountId_fkey" 
        FOREIGN KEY ("linkedInAccountId") REFERENCES "LinkedInAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

-- Verification
SELECT 'CatchupAnniversary table created successfully!' AS status;
