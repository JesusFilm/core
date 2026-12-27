-- AlterTable
ALTER TABLE "McpMediaLegacyUpload" ADD COLUMN     "uploadAssetId" TEXT,
ADD COLUMN     "uploadNextObservationAt" TIMESTAMP(3),
ADD COLUMN     "uploadObservedAt" TIMESTAMP(3),
ADD COLUMN     "uploadProviderId" TEXT,
ADD COLUMN     "uploadTerminal" TEXT;
