-- Add connectionStatus and connectionAutomationId fields to Prospect table
-- These fields track connection request status and link prospects to connection automations

-- Create ConnectionStatus enum if it doesn't exist
DO $$ BEGIN
    CREATE TYPE "ConnectionStatus" AS ENUM ('NOT_CONNECTED', 'REQUEST_SENT', 'CONNECTED', 'REJECTED');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- Add connectionStatus field
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "connectionStatus" "ConnectionStatus" NOT NULL DEFAULT 'NOT_CONNECTED';

-- Add connectionAutomationId field (if not already added)
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "connectionAutomationId" TEXT;

-- Add inmailFollowUpAt and inmailReplied fields (if not already added)
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "inmailFollowUpAt" TIMESTAMP(3);
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "inmailReplied" BOOLEAN NOT NULL DEFAULT false;

-- Add indexes
CREATE INDEX IF NOT EXISTS "Prospect_connectionStatus_idx" ON "Prospect"("connectionStatus");
CREATE INDEX IF NOT EXISTS "Prospect_connectionAutomationId_idx" ON "Prospect"("connectionAutomationId");
CREATE INDEX IF NOT EXISTS "Prospect_inmailFollowUpAt_idx" ON "Prospect"("inmailFollowUpAt");

-- Add foreign key constraint for connectionAutomationId (if ConnectionAutomation table exists)
DO $$ 
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'ConnectionAutomation') THEN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Prospect_connectionAutomationId_fkey') THEN
            ALTER TABLE "Prospect" ADD CONSTRAINT "Prospect_connectionAutomationId_fkey" 
                FOREIGN KEY ("connectionAutomationId") REFERENCES "ConnectionAutomation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
        END IF;
    END IF;
END $$;

