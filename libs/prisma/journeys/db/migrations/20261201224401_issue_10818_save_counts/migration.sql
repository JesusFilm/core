-- CreateTable
CREATE TABLE "JourneySaveCounts" (
    "journeyId" TEXT NOT NULL,
    "adminSaveCount" BIGINT NOT NULL DEFAULT 0,
    "mcpSaveCount" BIGINT NOT NULL DEFAULT 0,
    "lastTransactionId" BIGINT NOT NULL,

    CONSTRAINT "JourneySaveCounts_pkey" PRIMARY KEY ("journeyId")
);

-- AddForeignKey
ALTER TABLE "JourneySaveCounts" ADD CONSTRAINT "JourneySaveCounts_journeyId_fkey" FOREIGN KEY ("journeyId") REFERENCES "Journey"("id") ON DELETE CASCADE ON UPDATE CASCADE;
