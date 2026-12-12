-- Stores per-account selections and prevents an environment from being selected for a different project.
BEGIN;

CREATE UNIQUE INDEX "Environment_id_projectId_key" ON "Environment"("id", "projectId");
CREATE TABLE "EnvironmentSelection" (
    "userId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "environmentId" UUID NOT NULL,
    CONSTRAINT "EnvironmentSelection_pkey" PRIMARY KEY ("userId", "projectId"),
    CONSTRAINT "EnvironmentSelection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "EnvironmentSelection_environmentId_projectId_fkey" FOREIGN KEY ("environmentId", "projectId") REFERENCES "Environment"("id", "projectId") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "EnvironmentSelection_environmentId_projectId_idx" ON "EnvironmentSelection"("environmentId", "projectId");

COMMIT;
