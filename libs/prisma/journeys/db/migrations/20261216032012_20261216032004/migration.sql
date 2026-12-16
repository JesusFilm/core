/*
  Warnings:

  - You are about to drop the `JourneySaveCounts` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropForeignKey
ALTER TABLE "JourneySaveCounts" DROP CONSTRAINT "JourneySaveCounts_journeyId_fkey";

-- DropTable
DROP TABLE "JourneySaveCounts";
