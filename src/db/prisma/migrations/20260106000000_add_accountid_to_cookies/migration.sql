-- AlterTable
ALTER TABLE "LinkedInCookies" ADD COLUMN "linkedInAccountId" TEXT NOT NULL DEFAULT '';

-- CreateIndex
CREATE INDEX "LinkedInCookies_linkedInAccountId_idx" ON "LinkedInCookies"("linkedInAccountId");
