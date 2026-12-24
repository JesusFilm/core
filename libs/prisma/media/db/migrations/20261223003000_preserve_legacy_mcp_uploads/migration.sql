BEGIN;

-- CreateTable
CREATE TABLE "McpMediaLegacyUpload" (
    "kind" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "teamId" TEXT,
    "mcpUpload" JSONB NOT NULL,

    CONSTRAINT "McpMediaLegacyUpload_pkey" PRIMARY KEY ("kind","id")
);

INSERT INTO "McpMediaLegacyUpload" ("kind", "id", "userId", "teamId", "mcpUpload")
SELECT 'image_upload', "id", "userId", "teamId", "mcpUpload"
FROM "CloudflareImage"
WHERE "mcpUpload" IS NOT NULL
UNION ALL
SELECT 'video_upload', "id", "userId", "teamId", "mcpUpload"
FROM "MuxVideo"
WHERE "mcpUpload" IS NOT NULL;

COMMIT;
