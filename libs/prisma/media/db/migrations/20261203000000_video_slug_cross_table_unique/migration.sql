-- A slug may be one video's live slug or another video's alias, never both.
-- A unique index cannot span two tables, so a trigger enforces it. The lock key
-- matches lockVideoSlug() so concurrent writers see each other's commits.
CREATE FUNCTION assert_video_slug_unclaimed() RETURNS trigger AS $$
DECLARE
  claimed boolean;
  new_slug text;
BEGIN
  IF TG_TABLE_NAME = 'Video' THEN
    new_slug := NEW."slug";
  ELSE
    new_slug := NEW."value";
  END IF;
  IF new_slug IS NULL THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('video-slug:' || new_slug));

  IF TG_TABLE_NAME = 'Video' THEN
    SELECT EXISTS (SELECT 1 FROM "VideoSlug" WHERE "value" = new_slug AND "videoId" <> NEW."id") INTO claimed;
  ELSE
    SELECT EXISTS (SELECT 1 FROM "Video" WHERE "slug" = new_slug AND "id" <> NEW."videoId") INTO claimed;
  END IF;

  IF claimed THEN
    RAISE unique_violation USING MESSAGE = 'Video slug already exists: ' || new_slug;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Video_slug_unclaimed" BEFORE INSERT OR UPDATE OF "slug" ON "Video"
  FOR EACH ROW EXECUTE FUNCTION assert_video_slug_unclaimed();

CREATE TRIGGER "VideoSlug_value_unclaimed" BEFORE INSERT OR UPDATE OF "value", "videoId" ON "VideoSlug"
  FOR EACH ROW EXECUTE FUNCTION assert_video_slug_unclaimed();
