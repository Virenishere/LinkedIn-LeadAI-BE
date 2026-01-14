-- AlterTable
ALTER TABLE "Prospect" ADD COLUMN     "pausedAutomation" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "followUpStage" TEXT DEFAULT 'NO_MESSAGE_SENT',
ADD COLUMN     "nextFollowUpAt" TIMESTAMP(3),
ADD COLUMN     "messageSequence" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lastMessageSentAt" TIMESTAMP(3),
ADD COLUMN     "leadStatus" TEXT DEFAULT 'UNQUALIFIED',
ADD COLUMN     "reviewRequired" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "Prospect_pausedAutomation_idx" ON "Prospect"("pausedAutomation");

-- CreateIndex
CREATE INDEX "Prospect_followUpStage_idx" ON "Prospect"("followUpStage");

-- CreateIndex
CREATE INDEX "Prospect_nextFollowUpAt_idx" ON "Prospect"("nextFollowUpAt");

-- CreateIndex
CREATE INDEX "Prospect_leadStatus_idx" ON "Prospect"("leadStatus");
