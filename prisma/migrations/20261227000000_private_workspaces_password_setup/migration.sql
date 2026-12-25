-- Purpose: Add independently owned private workspaces and a separate verified password setup purpose.
BEGIN;
ALTER TYPE "WorkspaceType" ADD VALUE 'PRIVATE';
ALTER TYPE "AccountTokenPurpose" ADD VALUE 'PASSWORD_SETUP';
ALTER TABLE "Workspace" ADD COLUMN description VARCHAR(500) NOT NULL DEFAULT '',
  ADD COLUMN "privateOwnerId" UUID REFERENCES "User"(id) ON DELETE CASCADE,
  ADD CONSTRAINT "Workspace_private_owner" CHECK (("type"::text='PRIVATE') = ("privateOwnerId" IS NOT NULL));
CREATE INDEX "Workspace_privateOwnerId_idx" ON "Workspace"("privateOwnerId");

CREATE FUNCTION studio_private_member() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Workspace" w WHERE w.id=NEW."workspaceId" AND w."privateOwnerId" IS NOT NULL
    AND (w."privateOwnerId"<>NEW."userId" OR NEW.role<>'OWNER')) THEN
    RAISE EXCEPTION 'Private workspaces require their designated owner.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_private_member BEFORE INSERT OR UPDATE ON "WorkspaceMember" FOR EACH ROW EXECUTE FUNCTION studio_private_member();
COMMIT;
