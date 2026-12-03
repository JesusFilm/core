-- AlterTable
ALTER TABLE "JourneySaveCounts" ADD COLUMN     "adminActionCount" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "mcpActionCount" BIGINT NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "JourneyAdminAction" (
    "journeyId" TEXT NOT NULL,
    "actionHash" TEXT NOT NULL,

    CONSTRAINT "JourneyAdminAction_pkey" PRIMARY KEY ("journeyId","actionHash")
);

-- AddForeignKey
ALTER TABLE "JourneyAdminAction" ADD CONSTRAINT "JourneyAdminAction_journeyId_fkey" FOREIGN KEY ("journeyId") REFERENCES "JourneySaveCounts"("journeyId") ON DELETE CASCADE ON UPDATE CASCADE;
