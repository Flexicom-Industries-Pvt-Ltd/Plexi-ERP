-- Unified Device Registry & Kiosk Control (PC / Tablet / Phone)

DO $$ BEGIN
  CREATE TYPE "DeviceClass" AS ENUM ('PC', 'TABLET', 'PHONE');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "DeviceRuntime" AS ENUM ('ELECTRON', 'ANDROID_APK', 'PWA', 'BROWSER');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "DeviceAccessStatus" AS ENUM ('APPROVED', 'PENDING', 'BLOCKED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "RegisteredDevice" (
  "id" TEXT NOT NULL,
  "deviceToken" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "deviceClass" "DeviceClass" NOT NULL DEFAULT 'PC',
  "runtime" "DeviceRuntime" NOT NULL DEFAULT 'BROWSER',
  "platform" TEXT,
  "browserOrApp" TEXT,
  "userAgent" TEXT,
  "screenInfo" TEXT,
  "appVersion" TEXT,
  "accessStatus" "DeviceAccessStatus" NOT NULL DEFAULT 'PENDING',
  "kioskLocked" BOOLEAN NOT NULL DEFAULT false,
  "lastUserId" TEXT,
  "lastUserEmail" TEXT,
  "lastUserName" TEXT,
  "lastUserRole" TEXT,
  "lastIp" TEXT,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "approvedBy" TEXT,
  "approvedAt" TIMESTAMP(3),
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "RegisteredDevice_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RegisteredDevice_deviceToken_key" UNIQUE ("deviceToken"),
  CONSTRAINT "RegisteredDevice_lastUserId_fkey" FOREIGN KEY ("lastUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "RegisteredDevice_deviceClass_accessStatus_idx" ON "RegisteredDevice"("deviceClass", "accessStatus");
CREATE INDEX IF NOT EXISTS "RegisteredDevice_lastSeenAt_idx" ON "RegisteredDevice"("lastSeenAt");

CREATE TABLE IF NOT EXISTS "DeviceGovernanceConfig" (
  "id" TEXT NOT NULL DEFAULT 'singleton',
  "requireApprovalForPhones" BOOLEAN NOT NULL DEFAULT true,
  "requireApprovalForTablets" BOOLEAN NOT NULL DEFAULT false,
  "requireApprovalForPcs" BOOLEAN NOT NULL DEFAULT false,
  "requireAndroidApk" BOOLEAN NOT NULL DEFAULT false,
  "emergencyUnlockPin" TEXT NOT NULL DEFAULT '1611',
  "updatedBy" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "DeviceGovernanceConfig_pkey" PRIMARY KEY ("id")
);

INSERT INTO "DeviceGovernanceConfig" ("id") VALUES ('singleton') ON CONFLICT ("id") DO NOTHING;
