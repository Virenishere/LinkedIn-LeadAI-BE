/*
  Warnings:

  - The `painPoints` column on the `Prospect` table would be dropped and recreated. This will lead to data loss if there is data in the column.
  - The `interests` column on the `Prospect` table would be dropped and recreated. This will lead to data loss if there is data in the column.
  - The `tags` column on the `Prospect` table would be dropped and recreated. This will lead to data loss if there is data in the column.
  - The `subscriptionTier` column on the `Tenant` table would be dropped and recreated. This will lead to data loss if there is data in the column.

*/
-- CreateEnum
CREATE TYPE "SubscriptionPlan" AS ENUM ('STARTER', 'PROFESSIONAL', 'ENTERPRISE');

-- AlterTable
ALTER TABLE "Prospect" DROP COLUMN "painPoints",
ADD COLUMN     "painPoints" JSONB,
DROP COLUMN "interests",
ADD COLUMN     "interests" JSONB,
DROP COLUMN "tags",
ADD COLUMN     "tags" JSONB;

-- AlterTable
ALTER TABLE "Tenant" DROP COLUMN "subscriptionTier",
ADD COLUMN     "subscriptionTier" "SubscriptionPlan" NOT NULL DEFAULT 'STARTER';

-- CreateTable
CREATE TABLE "Subscription" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "plan" "SubscriptionPlan" NOT NULL,
    "price" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'ACTIVE',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Subscription_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_tenantId_key" ON "Subscription"("tenantId");

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
