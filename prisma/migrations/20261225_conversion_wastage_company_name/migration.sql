-- Add optional companyName to Convertex & Valvomatic wastage entries
ALTER TABLE "ConvertexWastageReportEntry"
ADD COLUMN IF NOT EXISTS "companyName" TEXT;

ALTER TABLE "ValvomaticWastageReportEntry"
ADD COLUMN IF NOT EXISTS "companyName" TEXT;

CREATE INDEX IF NOT EXISTS "ConvertexWastageReportEntry_companyName_idx"
ON "ConvertexWastageReportEntry"("companyName");

CREATE INDEX IF NOT EXISTS "ValvomaticWastageReportEntry_companyName_idx"
ON "ValvomaticWastageReportEntry"("companyName");
