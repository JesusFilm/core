-- CreateEnum
CREATE TYPE "JourneyEditSource" AS ENUM ('admin', 'mcp');

-- CreateEnum
CREATE TYPE "JourneyEditKind" AS ENUM ('edit', 'add', 'update', 'move', 'remove', 'undo', 'redo');

-- CreateTable
CREATE TABLE "JourneyEditEvent" (
    "id" TEXT NOT NULL,
    "creatorId" TEXT NOT NULL,
    "journeyId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "source" "JourneyEditSource" NOT NULL,
    "kind" "JourneyEditKind" NOT NULL,

    CONSTRAINT "JourneyEditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "JourneyEditEvent_occurredAt_idx" ON "JourneyEditEvent"("occurredAt");

-- CreateIndex
CREATE INDEX "JourneyEditEvent_source_creatorId_occurredAt_idx" ON "JourneyEditEvent"("source", "creatorId", "occurredAt");
