-- Unified Quality Master, Party=Destination Master & Party-Quality M:N Mapping

CREATE TABLE IF NOT EXISTS "QualityMaster" (
  "id" TEXT NOT NULL,
  "qualityId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "aliases" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "vendor" TEXT,
  "tapeType" TEXT NOT NULL DEFAULT 'PP',
  "denier" DOUBLE PRECISION,
  "tapeWidth" DOUBLE PRECISION,
  "strength" DOUBLE PRECISION,
  "eloPercent" DOUBLE PRECISION,
  "colour" TEXT,
  "colorGroup" TEXT,
  "bobbinMarking" TEXT,
  "spacerSize" DOUBLE PRECISION,
  "reedSpaceCm" DOUBLE PRECISION,
  "mesh" TEXT,
  "requiredAsh" DOUBLE PRECISION,
  "permissibleFabAsh" DOUBLE PRECISION,
  "permissibleTapeAsh" DOUBLE PRECISION,
  "remarks" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "QualityMaster_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "QualityMaster_qualityId_key" ON "QualityMaster"("qualityId");
CREATE UNIQUE INDEX IF NOT EXISTS "QualityMaster_code_key" ON "QualityMaster"("code");
CREATE INDEX IF NOT EXISTS "QualityMaster_qualityId_idx" ON "QualityMaster"("qualityId");
CREATE INDEX IF NOT EXISTS "QualityMaster_code_idx" ON "QualityMaster"("code");
CREATE INDEX IF NOT EXISTS "QualityMaster_tapeType_idx" ON "QualityMaster"("tapeType");
CREATE INDEX IF NOT EXISTS "QualityMaster_isActive_idx" ON "QualityMaster"("isActive");

CREATE TABLE IF NOT EXISTS "PartyMaster" (
  "id" TEXT NOT NULL,
  "partyCode" TEXT NOT NULL,
  "partyName" TEXT NOT NULL,
  "destination" TEXT NOT NULL,
  "displayName" TEXT NOT NULL,
  "remarks" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PartyMaster_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PartyMaster_partyCode_key" ON "PartyMaster"("partyCode");
CREATE UNIQUE INDEX IF NOT EXISTS "PartyMaster_partyName_destination_key" ON "PartyMaster"("partyName", "destination");
CREATE INDEX IF NOT EXISTS "PartyMaster_partyName_idx" ON "PartyMaster"("partyName");
CREATE INDEX IF NOT EXISTS "PartyMaster_destination_idx" ON "PartyMaster"("destination");
CREATE INDEX IF NOT EXISTS "PartyMaster_isActive_idx" ON "PartyMaster"("isActive");

CREATE TABLE IF NOT EXISTS "PartyQualityMapping" (
  "id" TEXT NOT NULL,
  "partyId" TEXT NOT NULL,
  "qualityMasterId" TEXT NOT NULL,
  "grade" TEXT,
  "drumSize" TEXT,
  "targetProductionMtrs" DOUBLE PRECISION,
  "remarks" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PartyQualityMapping_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PartyQualityMapping_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "PartyMaster"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PartyQualityMapping_qualityMasterId_fkey" FOREIGN KEY ("qualityMasterId") REFERENCES "QualityMaster"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "PartyQualityMapping_partyId_qualityMasterId_key" ON "PartyQualityMapping"("partyId", "qualityMasterId");
CREATE INDEX IF NOT EXISTS "PartyQualityMapping_partyId_idx" ON "PartyQualityMapping"("partyId");
CREATE INDEX IF NOT EXISTS "PartyQualityMapping_qualityMasterId_idx" ON "PartyQualityMapping"("qualityMasterId");
CREATE INDEX IF NOT EXISTS "PartyQualityMapping_isActive_idx" ON "PartyQualityMapping"("isActive");

ALTER TABLE "TapePlantRecipe" ADD COLUMN IF NOT EXISTS "qualityMasterId" TEXT;
CREATE INDEX IF NOT EXISTS "TapePlantRecipe_qualityMasterId_idx" ON "TapePlantRecipe"("qualityMasterId");
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TapePlantRecipe_qualityMasterId_fkey') THEN
    ALTER TABLE "TapePlantRecipe" ADD CONSTRAINT "TapePlantRecipe_qualityMasterId_fkey" FOREIGN KEY ("qualityMasterId") REFERENCES "QualityMaster"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "LoomMachineMapping" ADD COLUMN IF NOT EXISTS "qualityMasterId" TEXT;
CREATE INDEX IF NOT EXISTS "LoomMachineMapping_qualityMasterId_idx" ON "LoomMachineMapping"("qualityMasterId");
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'LoomMachineMapping_qualityMasterId_fkey') THEN
    ALTER TABLE "LoomMachineMapping" ADD CONSTRAINT "LoomMachineMapping_qualityMasterId_fkey" FOREIGN KEY ("qualityMasterId") REFERENCES "QualityMaster"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "PartyPrintingDetail"
  ADD COLUMN IF NOT EXISTS "partyMasterId" TEXT,
  ADD COLUMN IF NOT EXISTS "qualityMasterId" TEXT;
CREATE INDEX IF NOT EXISTS "PartyPrintingDetail_partyMasterId_idx" ON "PartyPrintingDetail"("partyMasterId");
CREATE INDEX IF NOT EXISTS "PartyPrintingDetail_qualityMasterId_idx" ON "PartyPrintingDetail"("qualityMasterId");
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PartyPrintingDetail_partyMasterId_fkey') THEN
    ALTER TABLE "PartyPrintingDetail" ADD CONSTRAINT "PartyPrintingDetail_partyMasterId_fkey" FOREIGN KEY ("partyMasterId") REFERENCES "PartyMaster"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PartyPrintingDetail_qualityMasterId_fkey') THEN
    ALTER TABLE "PartyPrintingDetail" ADD CONSTRAINT "PartyPrintingDetail_qualityMasterId_fkey" FOREIGN KEY ("qualityMasterId") REFERENCES "QualityMaster"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
