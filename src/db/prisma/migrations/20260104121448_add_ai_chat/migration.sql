-- CreateEnum
CREATE TYPE "AIChatStatus" AS ENUM ('ACTIVE', 'CLOSED', 'PAUSED');

-- AlterTable
ALTER TABLE "ConnectionAutomation" ADD COLUMN     "invitationMessage" TEXT;

-- CreateTable
CREATE TABLE "AIChat" (
    "id" TEXT NOT NULL,
    "prospectId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "linkedInAccountId" TEXT NOT NULL,
    "initialPrompt" TEXT NOT NULL DEFAULT 'Hi, how are you doing?',
    "followUpDays" JSONB NOT NULL DEFAULT '[3, 5, 7]',
    "status" "AIChatStatus" NOT NULL DEFAULT 'ACTIVE',
    "initialMessageSentAt" TIMESTAMP(3),
    "lastFollowUpSentAt" TIMESTAMP(3),
    "nextFollowUpDate" TIMESTAMP(3),
    "prospectRepliedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "meetingLinkSentAt" TIMESTAMP(3),
    "meetingLink" TEXT,
    "totalMessagesSent" INTEGER NOT NULL DEFAULT 0,
    "followUpSequence" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AIChat_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AIChat_prospectId_idx" ON "AIChat"("prospectId");

-- CreateIndex
CREATE INDEX "AIChat_tenantId_idx" ON "AIChat"("tenantId");

-- CreateIndex
CREATE INDEX "AIChat_status_idx" ON "AIChat"("status");

-- CreateIndex
CREATE INDEX "AIChat_nextFollowUpDate_idx" ON "AIChat"("nextFollowUpDate");

-- CreateIndex
CREATE INDEX "AIChat_linkedInAccountId_idx" ON "AIChat"("linkedInAccountId");

-- AddForeignKey
ALTER TABLE "AIChat" ADD CONSTRAINT "AIChat_prospectId_fkey" FOREIGN KEY ("prospectId") REFERENCES "Prospect"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AIChat" ADD CONSTRAINT "AIChat_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AIChat" ADD CONSTRAINT "AIChat_linkedInAccountId_fkey" FOREIGN KEY ("linkedInAccountId") REFERENCES "LinkedInAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
