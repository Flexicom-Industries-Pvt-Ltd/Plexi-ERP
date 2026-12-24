-- Add downtime tracking fields to TapePlantPostProduction for adjusted efficiency calculation
ALTER TABLE "TapePlantPostProduction"
ADD COLUMN IF NOT EXISTS "breakdownMinutes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "breakdownReason" TEXT;
