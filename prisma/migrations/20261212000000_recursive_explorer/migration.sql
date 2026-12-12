-- Purpose: Adds recursive folders, project-level requests, and safely backfills existing request ownership.
BEGIN;

ALTER TABLE "Collection" ADD COLUMN "parentCollectionId" UUID;
ALTER TABLE "SavedRequest" ADD COLUMN "projectId" UUID;

UPDATE "SavedRequest" AS request
SET "projectId" = collection."projectId"
FROM "Collection" AS collection
WHERE collection."id" = request."collectionId";

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "SavedRequest" WHERE "projectId" IS NULL) THEN
    RAISE EXCEPTION 'SavedRequest project backfill incomplete. Resolve orphaned requests before continuing.';
  END IF;
END $$;

ALTER TABLE "SavedRequest"
  ALTER COLUMN "projectId" SET NOT NULL,
  ALTER COLUMN "collectionId" DROP NOT NULL,
  ALTER COLUMN "method" DROP NOT NULL,
  ALTER COLUMN "url" DROP NOT NULL,
  ALTER COLUMN "timeoutMs" DROP NOT NULL,
  ALTER COLUMN "config" DROP NOT NULL;

ALTER TABLE "Collection"
  ADD CONSTRAINT "Collection_id_projectId_key" UNIQUE ("id", "projectId"),
  ADD CONSTRAINT "Collection_parentCollectionId_projectId_fkey"
    FOREIGN KEY ("parentCollectionId", "projectId") REFERENCES "Collection" ("id", "projectId")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SavedRequest"
  ADD CONSTRAINT "SavedRequest_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "SavedRequest_collectionId_projectId_fkey"
    FOREIGN KEY ("collectionId", "projectId") REFERENCES "Collection" ("id", "projectId")
    ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "Collection_parentCollectionId_projectId_name_idx" ON "Collection" ("parentCollectionId", "projectId", "name");
CREATE INDEX "SavedRequest_projectId_name_idx" ON "SavedRequest" ("projectId", "name");
COMMIT;
