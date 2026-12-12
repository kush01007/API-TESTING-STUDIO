-- Binds outstanding account links to the address that was current when they were issued.
BEGIN;
ALTER TABLE "AccountToken" ADD COLUMN "email" VARCHAR(320);
UPDATE "AccountToken" AS token SET "email" = account."email"
FROM "User" AS account WHERE token."userId" = account."id";
ALTER TABLE "AccountToken" ALTER COLUMN "email" SET NOT NULL;
COMMIT;
