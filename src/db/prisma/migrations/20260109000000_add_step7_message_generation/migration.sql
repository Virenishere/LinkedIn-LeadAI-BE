-- Step 7: AI Message Generation Fields
-- This migration adds fields for storing AI-generated messages for accepted connections

-- Add new status READY_TO_SEND to ProspectStatus enum
ALTER TYPE "ProspectStatus" ADD VALUE IF NOT EXISTS 'READY_TO_SEND';

-- Add Step 7 message storage fields to Prospect table
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "adjustedMessage1" TEXT;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "adjustedMessage2" TEXT;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "adjustedMessage3" TEXT;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "adjustedMessage1Alt1" TEXT;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "adjustedMessage1Alt2" TEXT;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "adjustedMessage1Alt3" TEXT;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "messageVariation" TEXT DEFAULT 'A';
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "messagesGeneratedAt" TIMESTAMP(3);

-- Add Step 7 message sending tracking fields
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "sentFirstMessage" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "sentSecondMessage" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "sentThirdMessage" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "firstMessageSentAt" TIMESTAMP(3);
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "secondMessageSentAt" TIMESTAMP(3);
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "thirdMessageSentAt" TIMESTAMP(3);

-- Create indexes for message tracking queries
CREATE INDEX IF NOT EXISTS "Prospect_sentFirstMessage_idx" ON "Prospect"("sentFirstMessage");
CREATE INDEX IF NOT EXISTS "Prospect_sentSecondMessage_idx" ON "Prospect"("sentSecondMessage");
CREATE INDEX IF NOT EXISTS "Prospect_sentThirdMessage_idx" ON "Prospect"("sentThirdMessage");
CREATE INDEX IF NOT EXISTS "Prospect_messagesGeneratedAt_idx" ON "Prospect"("messagesGeneratedAt");

-- Comment for documentation
COMMENT ON COLUMN "Prospect"."adjustedMessage1" IS 'Step 7: AI-generated first message (Message 1.1)';
COMMENT ON COLUMN "Prospect"."adjustedMessage2" IS 'Step 7: AI-generated follow-up message (Message 2)';
COMMENT ON COLUMN "Prospect"."adjustedMessage3" IS 'Step 7: AI-generated final message (Message 3)';
COMMENT ON COLUMN "Prospect"."messageVariation" IS 'Step 7: Tracks which prompt version was used (A, B, C)';
COMMENT ON COLUMN "Prospect"."sentFirstMessage" IS 'Step 7: Whether first message has been sent';
COMMENT ON COLUMN "Prospect"."sentSecondMessage" IS 'Step 7: Whether second message has been sent';
COMMENT ON COLUMN "Prospect"."sentThirdMessage" IS 'Step 7: Whether third message has been sent';

