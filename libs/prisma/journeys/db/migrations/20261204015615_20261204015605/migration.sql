-- CreateTable
CREATE TABLE "McpJourneyActivity" (
    "connectionId" TEXT NOT NULL,
    "journeyId" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "grantVersion" INTEGER NOT NULL,
    "aiEditingGeneration" BIGINT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "McpJourneyActivity_pkey" PRIMARY KEY ("connectionId","journeyId")
);

-- CreateTable
CREATE TABLE "McpJourneyActivitySignal" (
    "connectionId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "result" JSONB NOT NULL,

    CONSTRAINT "McpJourneyActivitySignal_pkey" PRIMARY KEY ("connectionId","idempotencyKey")
);

-- CreateIndex
CREATE INDEX "McpJourneyActivity_journeyId_expiresAt_idx" ON "McpJourneyActivity"("journeyId", "expiresAt");
