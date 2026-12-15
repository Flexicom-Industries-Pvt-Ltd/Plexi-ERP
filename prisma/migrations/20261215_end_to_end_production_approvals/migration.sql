-- Add approval tracking columns (approvedBy, approvedAt) and status/remarks where missing across all 19 production line sheets

ALTER TABLE "ConvertexDailyReport"
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "approvedBy" TEXT;

ALTER TABLE "ConvertexWastageReport"
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "approvedBy" TEXT;

ALTER TABLE "LaminationProductionReport"
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "approvedBy" TEXT;

ALTER TABLE "LaminationRawMaterialReport"
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "approvedBy" TEXT;

ALTER TABLE "LaminationWastageReport"
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "approvedBy" TEXT;

ALTER TABLE "LoomReadingSheet"
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3);

ALTER TABLE "LoomRollCuttingReport"
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3);

ALTER TABLE "PrintingDailyReport"
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "approvedBy" TEXT;

ALTER TABLE "PrintingRawMaterialReport"
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "approvedBy" TEXT;

ALTER TABLE "PrintingWastageReport"
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "approvedBy" TEXT;

ALTER TABLE "RpProductionReport"
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "approvedBy" TEXT;

ALTER TABLE "RpWastageCollectionReport"
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "approvedBy" TEXT;

ALTER TABLE "TapePlantDriveParameter"
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "approvedBy" TEXT,
  ADD COLUMN IF NOT EXISTS "remarks" TEXT,
  ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'DRAFT';

ALTER TABLE "TapePlantPlan"
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "approvedBy" TEXT;

ALTER TABLE "TapePlantPostProduction"
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "approvedBy" TEXT,
  ADD COLUMN IF NOT EXISTS "remarks" TEXT;

ALTER TABLE "TapePlantRawMaterial"
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "approvedBy" TEXT,
  ADD COLUMN IF NOT EXISTS "remarks" TEXT,
  ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'DRAFT';

ALTER TABLE "TapePlantTemperatureReading"
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "approvedBy" TEXT,
  ADD COLUMN IF NOT EXISTS "remarks" TEXT,
  ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'DRAFT';

ALTER TABLE "ValvomaticDailyReport"
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "approvedBy" TEXT;

ALTER TABLE "ValvomaticWastageReport"
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "approvedBy" TEXT;

CREATE INDEX IF NOT EXISTS "TapePlantDriveParameter_status_idx" ON "TapePlantDriveParameter"("status");
CREATE INDEX IF NOT EXISTS "TapePlantDriveParameter_status_date_idx" ON "TapePlantDriveParameter"("status", "date");
CREATE INDEX IF NOT EXISTS "TapePlantDriveParameter_createdAt_idx" ON "TapePlantDriveParameter"("createdAt");
CREATE INDEX IF NOT EXISTS "TapePlantPostProduction_status_idx" ON "TapePlantPostProduction"("status");
CREATE INDEX IF NOT EXISTS "TapePlantRawMaterial_status_idx" ON "TapePlantRawMaterial"("status");
CREATE INDEX IF NOT EXISTS "TapePlantRawMaterial_status_date_idx" ON "TapePlantRawMaterial"("status", "date");
CREATE INDEX IF NOT EXISTS "TapePlantRawMaterial_createdAt_idx" ON "TapePlantRawMaterial"("createdAt");
CREATE INDEX IF NOT EXISTS "TapePlantTemperatureReading_status_idx" ON "TapePlantTemperatureReading"("status");
CREATE INDEX IF NOT EXISTS "TapePlantTemperatureReading_status_date_idx" ON "TapePlantTemperatureReading"("status", "date");
