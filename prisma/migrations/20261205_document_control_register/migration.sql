-- Additive Migration: Document Control (Issued Document Register & Retraction)

ALTER TYPE "Module" ADD VALUE IF NOT EXISTS 'DOCUMENT_CONTROL';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'IssuedDocumentStatus') THEN
    CREATE TYPE "IssuedDocumentStatus" AS ENUM ('ISSUED', 'RETRACTED');
  END IF;
END$$;

CREATE TABLE IF NOT EXISTS "IssuedDocument" (
    "id" TEXT NOT NULL,
    "docRef" TEXT NOT NULL,
    "baseRef" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "sourceModule" TEXT NOT NULL,
    "docType" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'PRINT',
    "status" "IssuedDocumentStatus" NOT NULL DEFAULT 'ISSUED',
    "businessDate" TEXT,
    "shiftName" TEXT,
    "machineNo" TEXT,
    "referenceTag" TEXT,
    "sourceEntityId" TEXT,
    "sourceUrl" TEXT,
    "summarySnapshot" JSONB,
    "issuedById" TEXT,
    "issuedByName" TEXT,
    "issuedByIp" TEXT,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retractedById" TEXT,
    "retractedByName" TEXT,
    "retractedAt" TIMESTAMP(3),
    "retractReason" TEXT,

    CONSTRAINT "IssuedDocument_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "IssuedDocument_docRef_key" ON "IssuedDocument"("docRef");
CREATE UNIQUE INDEX IF NOT EXISTS "IssuedDocument_baseRef_revision_key" ON "IssuedDocument"("baseRef", "revision");
CREATE INDEX IF NOT EXISTS "IssuedDocument_baseRef_idx" ON "IssuedDocument"("baseRef");
CREATE INDEX IF NOT EXISTS "IssuedDocument_status_issuedAt_idx" ON "IssuedDocument"("status", "issuedAt" DESC);
CREATE INDEX IF NOT EXISTS "IssuedDocument_sourceModule_docType_issuedAt_idx" ON "IssuedDocument"("sourceModule", "docType", "issuedAt" DESC);
CREATE INDEX IF NOT EXISTS "IssuedDocument_businessDate_idx" ON "IssuedDocument"("businessDate");
CREATE INDEX IF NOT EXISTS "IssuedDocument_referenceTag_idx" ON "IssuedDocument"("referenceTag");
CREATE INDEX IF NOT EXISTS "IssuedDocument_issuedById_idx" ON "IssuedDocument"("issuedById");
CREATE INDEX IF NOT EXISTS "IssuedDocument_issuedAt_idx" ON "IssuedDocument"("issuedAt" DESC);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'IssuedDocument_issuedById_fkey') THEN
    ALTER TABLE "IssuedDocument"
      ADD CONSTRAINT "IssuedDocument_issuedById_fkey"
      FOREIGN KEY ("issuedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'IssuedDocument_retractedById_fkey') THEN
    ALTER TABLE "IssuedDocument"
      ADD CONSTRAINT "IssuedDocument_retractedById_fkey"
      FOREIGN KEY ("retractedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END$$;
