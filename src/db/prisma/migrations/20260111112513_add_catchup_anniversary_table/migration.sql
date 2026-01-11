-- CreateTable
CREATE TABLE "CatchupAnniversary" (
    "id" TEXT NOT NULL,
    "linkedInUrl" TEXT,
    "linkedInId" TEXT,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "headline" TEXT,
    "location" TEXT,
    "company" TEXT,
    "position" TEXT,
    "avatarUrl" TEXT,
    "sector" TEXT,
    "anniversaryDate" TIMESTAMP(3) NOT NULL,
    "anniversaryType" TEXT,
    "years" INTEGER,
    "connectionStatus" TEXT,
    "isConnected" BOOLEAN NOT NULL DEFAULT false,
    "wishedAt" TIMESTAMP(3),
    "wishMessage" TEXT,
    "wishStatus" TEXT DEFAULT 'PENDING',
    "tenantId" TEXT NOT NULL,
    "linkedInAccountId" TEXT,
    "source" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatchupAnniversary_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CatchupAnniversary_tenantId_idx" ON "CatchupAnniversary"("tenantId");

-- CreateIndex
CREATE INDEX "CatchupAnniversary_linkedInAccountId_idx" ON "CatchupAnniversary"("linkedInAccountId");

-- CreateIndex
CREATE INDEX "CatchupAnniversary_anniversaryDate_idx" ON "CatchupAnniversary"("anniversaryDate");

-- CreateIndex
CREATE INDEX "CatchupAnniversary_sector_idx" ON "CatchupAnniversary"("sector");

-- CreateIndex
CREATE INDEX "CatchupAnniversary_isConnected_idx" ON "CatchupAnniversary"("isConnected");

-- CreateIndex
CREATE INDEX "CatchupAnniversary_wishStatus_idx" ON "CatchupAnniversary"("wishStatus");

-- CreateUniqueIndex
CREATE UNIQUE INDEX "CatchupAnniversary_tenantId_linkedInId_anniversaryDate_key" ON "CatchupAnniversary"("tenantId", "linkedInId", "anniversaryDate");

-- AddForeignKey
ALTER TABLE "CatchupAnniversary" ADD CONSTRAINT "CatchupAnniversary_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatchupAnniversary" ADD CONSTRAINT "CatchupAnniversary_linkedInAccountId_fkey" FOREIGN KEY ("linkedInAccountId") REFERENCES "LinkedInAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
