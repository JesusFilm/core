-- Correct the wording of two template gallery categories (#10205):
--   "Gospel presentations" -> "Gospel Presentations"
--   "Christmas/New Years"  -> "Christmas/New Year"
-- Renames in place so existing taggings keep their tag ids. The seed upserts by
-- name, so it is updated to the new names in the same change. Each rename only
-- runs while the old name exists and the new one is free, so it is a no-op on a
-- database that never had the old tag or was already corrected.

UPDATE "TagName" SET "value" = 'Gospel Presentations', "updatedAt" = NOW()
WHERE "languageId" = '529'
  AND "value" = 'Gospel presentations'
  AND "tagId" IN (SELECT "id" FROM "Tag" WHERE "name" = 'Gospel presentations')
  AND NOT EXISTS (SELECT 1 FROM "Tag" WHERE "name" = 'Gospel Presentations');

UPDATE "Tag" SET "name" = 'Gospel Presentations', "updatedAt" = NOW()
WHERE "name" = 'Gospel presentations'
  AND NOT EXISTS (SELECT 1 FROM "Tag" WHERE "name" = 'Gospel Presentations');

UPDATE "TagName" SET "value" = 'Christmas/New Year', "updatedAt" = NOW()
WHERE "languageId" = '529'
  AND "value" = 'Christmas/New Years'
  AND "tagId" IN (SELECT "id" FROM "Tag" WHERE "name" = 'Christmas/New Years')
  AND NOT EXISTS (SELECT 1 FROM "Tag" WHERE "name" = 'Christmas/New Year');

UPDATE "Tag" SET "name" = 'Christmas/New Year', "updatedAt" = NOW()
WHERE "name" = 'Christmas/New Years'
  AND NOT EXISTS (SELECT 1 FROM "Tag" WHERE "name" = 'Christmas/New Year');
