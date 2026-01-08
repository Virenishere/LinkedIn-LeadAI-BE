-- Step 1: Add new ProspectStatus values
ALTER TYPE "ProspectStatus" ADD VALUE IF NOT EXISTS 'ACCEPTED_REQUEST';
ALTER TYPE "ProspectStatus" ADD VALUE IF NOT EXISTS 'QUALIFICATION';
ALTER TYPE "ProspectStatus" ADD VALUE IF NOT EXISTS 'LTFU';
ALTER TYPE "ProspectStatus" ADD VALUE IF NOT EXISTS 'HOT_LEAD';
ALTER TYPE "ProspectStatus" ADD VALUE IF NOT EXISTS 'DQ';
ALTER TYPE "ProspectStatus" ADD VALUE IF NOT EXISTS 'REVIEW';

-- Step 2: Add new columns to Prospect table for message tracking
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "chatId" TEXT;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "linkedinThread" JSONB;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "lastMessageText" TEXT;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "messagesSentCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "messagesReceivedCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "totalMessageCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "hasReplied" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "lastContactedByProspectAt" TIMESTAMP(3);
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "nextFollowUpDate" TIMESTAMP(3);

-- Step 3: Add indexes for new columns
CREATE INDEX IF NOT EXISTS "Prospect_chatId_idx" ON "Prospect"("chatId");
CREATE INDEX IF NOT EXISTS "Prospect_nextFollowUpDate_idx" ON "Prospect"("nextFollowUpDate");
CREATE INDEX IF NOT EXISTS "Prospect_hasReplied_idx" ON "Prospect"("hasReplied");

