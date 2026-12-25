-- CreateTable
CREATE TABLE "McpMediaAllocation" (
    "connectionId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "journeyId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,

    CONSTRAINT "McpMediaAllocation_pkey" PRIMARY KEY ("connectionId","key")
);
