-- Purpose: Persist project contracts, immutable snapshots, native request links and execution findings.
BEGIN;
CREATE TABLE "ApiContract" (
  id UUID PRIMARY KEY,
  "projectId" UUID NOT NULL REFERENCES "Project"(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  description VARCHAR(500) NOT NULL DEFAULT '',
  baseline INTEGER,
  mode VARCHAR(10) NOT NULL DEFAULT 'off' CHECK (mode IN ('off','report','enforce')),
  "failBreaking" BOOLEAN NOT NULL DEFAULT false,
  "failViolation" BOOLEAN NOT NULL DEFAULT false,
  reviews JSONB NOT NULL DEFAULT '[]',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "ApiContract_projectId_name_key" ON "ApiContract"("projectId",name);
CREATE TABLE "ContractVersion" (
  id UUID PRIMARY KEY,
  "contractId" UUID NOT NULL REFERENCES "ApiContract"(id) ON DELETE CASCADE,
  number INTEGER NOT NULL CHECK (number > 0),
  label VARCHAR(100) NOT NULL,
  source VARCHAR(500) NOT NULL,
  revision VARCHAR(40),
  snapshot JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "ContractVersion_contractId_number_key" ON "ContractVersion"("contractId",number);
CREATE UNIQUE INDEX "ContractVersion_contractId_label_key" ON "ContractVersion"("contractId",label);
CREATE TABLE "ContractLink" (
  "requestId" UUID PRIMARY KEY REFERENCES "SavedRequest"(id) ON DELETE CASCADE,
  "contractId" UUID NOT NULL REFERENCES "ApiContract"(id) ON DELETE CASCADE,
  operation VARCHAR(520) NOT NULL
);
CREATE INDEX "ContractLink_contractId_operation_idx" ON "ContractLink"("contractId",operation);
CREATE TABLE "ContractCheck" (
  id UUID PRIMARY KEY,
  "runId" UUID NOT NULL REFERENCES "TestRun"(id) ON DELETE CASCADE,
  "versionId" UUID NOT NULL REFERENCES "ContractVersion"(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  operation VARCHAR(520) NOT NULL,
  status VARCHAR(32) NOT NULL,
  issues JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "ContractCheck_runId_versionId_position_key" ON "ContractCheck"("runId","versionId",position);
CREATE INDEX "ContractCheck_versionId_createdAt_idx" ON "ContractCheck"("versionId","createdAt");
COMMIT;
