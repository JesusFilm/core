/*
  Warnings:

  - You are about to drop the column `deletedAt` on the `UserAIAgent` table. All the data in the column will be lost.

*/
-- The release owner must stop all clients that still select deletedAt first.
-- Lock before checking so an old writer cannot violate the invariant mid-drop.
BEGIN;
LOCK TABLE "UserAIAgent" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "UserAIAgent"
    WHERE "deletedAt" IS NOT NULL AND "revokedAt" IS NULL
  ) THEN
    RAISE EXCEPTION 'Cannot retire UserAIAgent.deletedAt: hidden unrevoked connections exist';
  END IF;
END $$;

-- AlterTable
ALTER TABLE "UserAIAgent" DROP COLUMN "deletedAt";

COMMIT;
