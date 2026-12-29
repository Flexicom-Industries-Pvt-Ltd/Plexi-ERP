-- Google Android Management API (AMAPI) Enterprise Kiosk Governance Columns

ALTER TABLE "RegisteredDevice"
  ADD COLUMN IF NOT EXISTS "amapiDeviceName" TEXT,
  ADD COLUMN IF NOT EXISTS "amapiSerialNumber" TEXT,
  ADD COLUMN IF NOT EXISTS "amapiModel" TEXT,
  ADD COLUMN IF NOT EXISTS "amapiPolicyName" TEXT,
  ADD COLUMN IF NOT EXISTS "amapiLastSyncAt" TIMESTAMP(3);

CREATE UNIQUE INDEX IF NOT EXISTS "RegisteredDevice_amapiDeviceName_key"
  ON "RegisteredDevice"("amapiDeviceName")
  WHERE "amapiDeviceName" IS NOT NULL;

ALTER TABLE "DeviceGovernanceConfig"
  ADD COLUMN IF NOT EXISTS "amapiServiceAccountEnc" TEXT,
  ADD COLUMN IF NOT EXISTS "amapiProjectId" TEXT,
  ADD COLUMN IF NOT EXISTS "amapiClientEmail" TEXT,
  ADD COLUMN IF NOT EXISTS "amapiSignupUrlName" TEXT,
  ADD COLUMN IF NOT EXISTS "amapiEnterpriseName" TEXT,
  ADD COLUMN IF NOT EXISTS "amapiWebAppName" TEXT,
  ADD COLUMN IF NOT EXISTS "amapiWebAppPackage" TEXT,
  ADD COLUMN IF NOT EXISTS "amapiLockedPolicyId" TEXT NOT NULL DEFAULT 'plexi_kiosk_locked',
  ADD COLUMN IF NOT EXISTS "amapiUnlockedPolicyId" TEXT NOT NULL DEFAULT 'plexi_kiosk_unlocked';
