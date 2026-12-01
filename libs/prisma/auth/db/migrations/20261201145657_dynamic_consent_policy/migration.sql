-- AlterTable
ALTER TABLE "AgentConnection" ADD COLUMN     "policy" TEXT NOT NULL DEFAULT 'fixed-journeys',
ADD COLUMN     "policyVersion" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "ConsentReview" ADD COLUMN     "policy" TEXT NOT NULL DEFAULT 'fixed-journeys',
ADD COLUMN     "policyVersion" INTEGER NOT NULL DEFAULT 1;
