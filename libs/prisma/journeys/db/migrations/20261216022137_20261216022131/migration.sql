-- DropForeignKey
ALTER TABLE "JourneyAdminAction" DROP CONSTRAINT "JourneyAdminAction_journeyId_fkey";

-- AddForeignKey
ALTER TABLE "JourneyAdminAction" ADD CONSTRAINT "JourneyAdminAction_journeyId_fkey" FOREIGN KEY ("journeyId") REFERENCES "Journey"("id") ON DELETE CASCADE ON UPDATE CASCADE;
