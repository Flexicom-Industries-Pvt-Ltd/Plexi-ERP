CREATE TABLE IF NOT EXISTS "BiometricTerminalUser" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "deviceSerial" TEXT NOT NULL,
  "cardNumber" TEXT,
  "accessFrom" TEXT,
  "accessTo" TEXT,
  "hasFaceTemplate" BOOLEAN NOT NULL DEFAULT false,
  "photoDataUrl" TEXT,
  "isDeleted" BOOLEAN NOT NULL DEFAULT false,
  "syncStatus" TEXT NOT NULL DEFAULT 'SYNCED',
  "lastError" TEXT,
  "lastSyncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BiometricTerminalUser_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "BiometricTerminalUser_userId_deviceSerial_key"
  ON "BiometricTerminalUser"("userId", "deviceSerial");
CREATE INDEX IF NOT EXISTS "BiometricTerminalUser_deviceSerial_isDeleted_idx"
  ON "BiometricTerminalUser"("deviceSerial", "isDeleted");
CREATE INDEX IF NOT EXISTS "BiometricTerminalUser_syncStatus_idx"
  ON "BiometricTerminalUser"("syncStatus");

CREATE TABLE IF NOT EXISTS "BiometricCommand" (
  "id" TEXT NOT NULL,
  "commandType" TEXT NOT NULL,
  "deviceSerial" TEXT,
  "targetUserId" TEXT,
  "payload" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "requestedById" TEXT,
  "requestedByName" TEXT,
  "requestedIp" TEXT,
  "responseMessage" TEXT,
  "resultPayload" JSONB,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "executedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BiometricCommand_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "BiometricCommand_status_createdAt_idx"
  ON "BiometricCommand"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "BiometricCommand_commandType_createdAt_idx"
  ON "BiometricCommand"("commandType", "createdAt");
