-- Step 5: Add attendeeProviderId field to Prospect table
-- This field stores the alternative LinkedIn ID for messaging (attendee_provider_id from Unipile)

-- AlterTable
ALTER TABLE "Prospect" ADD COLUMN "attendeeProviderId" TEXT;

-- CreateIndex
CREATE INDEX "Prospect_attendeeProviderId_idx" ON "Prospect"("attendeeProviderId");

