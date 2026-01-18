-- Add InMail daily limit tracking fields to LinkedInAccount
-- These fields track InMail sending limits and usage

ALTER TABLE "LinkedInAccount" ADD COLUMN IF NOT EXISTS "hasSalesNavigator" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "LinkedInAccount" ADD COLUMN IF NOT EXISTS "dailyInmailLimit" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE "LinkedInAccount" ADD COLUMN IF NOT EXISTS "inmailsSentToday" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "LinkedInAccount" ADD COLUMN IF NOT EXISTS "lastInmailResetAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Add indexes for InMail queries
CREATE INDEX IF NOT EXISTS "LinkedInAccount_inmailsSentToday_idx" ON "LinkedInAccount"("inmailsSentToday");
CREATE INDEX IF NOT EXISTS "LinkedInAccount_lastInmailResetAt_idx" ON "LinkedInAccount"("lastInmailResetAt");

