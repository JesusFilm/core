-- CreateTable
CREATE TABLE "McpJourneyActivityOperation" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "journeyId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "grantVersion" INTEGER NOT NULL,
    "aiEditingGeneration" BIGINT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "McpJourneyActivityOperation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "McpJourneyActivityOperation_journeyId_expiresAt_idx" ON "McpJourneyActivityOperation"("journeyId", "expiresAt");

-- CreateIndex
CREATE INDEX "McpJourneyActivityOperation_expiresAt_idx" ON "McpJourneyActivityOperation"("expiresAt");
