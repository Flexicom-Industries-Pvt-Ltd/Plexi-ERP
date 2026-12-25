-- Printing Raw Material & Wastage Reports: support Machine-1 and Machine-2 per Date + Shift
ALTER TABLE "PrintingRawMaterialReport"
  ADD COLUMN IF NOT EXISTS "machineNo" TEXT NOT NULL DEFAULT 'Machine-1';

DROP INDEX IF EXISTS "PrintingRawMaterialReport_date_shiftName_key";

CREATE UNIQUE INDEX IF NOT EXISTS "PrintingRawMaterialReport_date_shiftName_machineNo_key"
  ON "PrintingRawMaterialReport"("date", "shiftName", "machineNo");

CREATE INDEX IF NOT EXISTS "PrintingRawMaterialReport_machineNo_idx"
  ON "PrintingRawMaterialReport"("machineNo");

ALTER TABLE "PrintingWastageReport"
  ADD COLUMN IF NOT EXISTS "machineNo" TEXT NOT NULL DEFAULT 'Machine-1';

DROP INDEX IF EXISTS "PrintingWastageReport_date_shiftName_key";

CREATE UNIQUE INDEX IF NOT EXISTS "PrintingWastageReport_date_shiftName_machineNo_key"
  ON "PrintingWastageReport"("date", "shiftName", "machineNo");

CREATE INDEX IF NOT EXISTS "PrintingWastageReport_machineNo_idx"
  ON "PrintingWastageReport"("machineNo");
