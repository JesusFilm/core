-- AlterTable
ALTER TABLE "Journey" ADD COLUMN     "aiEditingEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "aiEditingGeneration" BIGINT NOT NULL DEFAULT 0;
