-- Lamination Production Report: breakdown minutes & reason + net weight difference
ALTER TABLE "LaminationProductionReport"
  ADD COLUMN IF NOT EXISTS "breakdownMinutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "breakdownReason" TEXT,
  ADD COLUMN IF NOT EXISTS "totalWeightDiffKg" DOUBLE PRECISION NOT NULL DEFAULT 0;

ALTER TABLE "LaminationProductionEntry"
  ADD COLUMN IF NOT EXISTS "weightDiffKg" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- Backfill weight difference for existing entries & reports
UPDATE "LaminationProductionEntry"
SET "weightDiffKg" = ROUND((("netWeightAfter" - "netWeightBefore")::numeric), 2)
WHERE "netWeightAfter" <> 0 OR "netWeightBefore" <> 0;

UPDATE "LaminationProductionReport"
SET "totalWeightDiffKg" = ROUND((("totalNetWtAfter" - "totalNetWtBefore")::numeric), 2)
WHERE "totalNetWtAfter" <> 0 OR "totalNetWtBefore" <> 0;

-- Lamination Raw Material Report: split into BODY & PATCH sub-modules
ALTER TABLE "LaminationRawMaterialReport"
  ADD COLUMN IF NOT EXISTS "materialType" TEXT NOT NULL DEFAULT 'BODY';

DROP INDEX IF EXISTS "LaminationRawMaterialReport_date_shiftName_key";

CREATE UNIQUE INDEX IF NOT EXISTS "LaminationRawMaterialReport_date_shiftName_materialType_key"
  ON "LaminationRawMaterialReport"("date", "shiftName", "materialType");

CREATE INDEX IF NOT EXISTS "LaminationRawMaterialReport_materialType_idx"
  ON "LaminationRawMaterialReport"("materialType");
