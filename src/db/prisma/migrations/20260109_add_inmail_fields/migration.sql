-- Step 9: Add InMail fields to Prospect table
-- InMails are special messages for Open Profile prospects who can receive messages without connection

-- Add InMail content fields
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "inmailSubject" TEXT;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "inmailMessage" TEXT;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "inmailSent" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "inmailSentAt" TIMESTAMP(3);
ALTER TABLE "Prospect" ADD COLUMN IF NOT EXISTS "inmailGeneratedAt" TIMESTAMP(3);

-- Add indexes for InMail queries
CREATE INDEX IF NOT EXISTS "Prospect_inmailSent_idx" ON "Prospect"("inmailSent");
CREATE INDEX IF NOT EXISTS "Prospect_inmailGeneratedAt_idx" ON "Prospect"("inmailGeneratedAt");

-- Note: New ProspectStatus values (INMAIL_READY_TO_REVIEW, READY_TO_SEND_INMAIL, INMAIL_SENT, INMAIL_FOLLOW_UP)
-- will be automatically available since Prisma enum changes are handled by Prisma

