-- Complete HR & Time Office Suite (Additive Idempotent Migration)

DO $$ BEGIN
  CREATE TYPE "HrPayType" AS ENUM ('MONTHLY', 'DAILY');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "HrEmployeeStatus" AS ENUM ('ACTIVE', 'ON_LEAVE', 'LEFT');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "HrCategory" AS ENUM (
    'FLOOR_STAFF',
    'WINDER_MAN',
    'TRAINEE_WINDER_MAN',
    'LOOM_OPERATOR',
    'TRAINEE_LOOM_OPERATOR',
    'MALE_HELPER',
    'FEMALE_HELPER',
    'OTHER'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "HrOtApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'NOT_CONFIRMED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "HrAdvanceStatus" AS ENUM (
    'PENDING',
    'DEPT_RECOMMENDED',
    'HR_REVIEWED',
    'ACCOUNTS_VERIFIED',
    'SANCTIONED',
    'PAID',
    'REJECTED'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "HrPaymentMode" AS ENUM ('BANK', 'CASH', 'CHEQUE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "DailyAttendance"
  ADD COLUMN IF NOT EXISTS "lunchOut" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "lunchIn" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "presentDayCredit" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
  ADD COLUMN IF NOT EXISTS "attendanceCode" TEXT,
  ADD COLUMN IF NOT EXISTS "isPunchMissing" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "HrEmployee" (
  "id" TEXT NOT NULL,
  "employeeCode" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "designation" TEXT NOT NULL,
  "category" "HrCategory" NOT NULL DEFAULT 'FLOOR_STAFF',
  "department" TEXT NOT NULL DEFAULT 'Floor Staff',
  "companyOrContractor" TEXT NOT NULL DEFAULT 'Flexicom',
  "doj" DATE,
  "rejoiningDate" DATE,
  "leftDate" DATE,
  "status" "HrEmployeeStatus" NOT NULL DEFAULT 'ACTIVE',
  "payType" "HrPayType" NOT NULL DEFAULT 'MONTHLY',
  "baseSalary" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "shiftHours" DOUBLE PRECISION NOT NULL DEFAULT 12.0,
  "epfNumber" TEXT,
  "epfStatus" TEXT,
  "epfApplicable" BOOLEAN NOT NULL DEFAULT false,
  "esiNumber" TEXT,
  "esiStatus" TEXT,
  "esiApplicable" BOOLEAN NOT NULL DEFAULT false,
  "defaultPaymentMode" "HrPaymentMode" NOT NULL DEFAULT 'BANK',
  "bankName" TEXT,
  "bankBranch" TEXT,
  "ifscCode" TEXT,
  "bankAccountNo" TEXT,
  "notes" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HrEmployee_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "HrEmployee_employeeCode_key" ON "HrEmployee"("employeeCode");
CREATE INDEX IF NOT EXISTS "HrEmployee_category_status_idx" ON "HrEmployee"("category", "status");
CREATE INDEX IF NOT EXISTS "HrEmployee_department_status_idx" ON "HrEmployee"("department", "status");
CREATE INDEX IF NOT EXISTS "HrEmployee_status_idx" ON "HrEmployee"("status");

CREATE TABLE IF NOT EXISTS "HrOvertimeEntry" (
  "id" TEXT NOT NULL,
  "month" TEXT NOT NULL,
  "date" DATE NOT NULL,
  "employeeId" TEXT,
  "employeeCode" TEXT NOT NULL,
  "regularOtHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "doubleShiftHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "totalOtHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "isDayPlusNight" BOOLEAN NOT NULL DEFAULT false,
  "approvalStatus" "HrOtApprovalStatus" NOT NULL DEFAULT 'APPROVED',
  "remarks" TEXT,
  "updatedByName" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HrOvertimeEntry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "HrOvertimeEntry_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "HrEmployee"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "HrOvertimeEntry_date_employeeCode_key" ON "HrOvertimeEntry"("date", "employeeCode");
CREATE INDEX IF NOT EXISTS "HrOvertimeEntry_month_employeeCode_idx" ON "HrOvertimeEntry"("month", "employeeCode");
CREATE INDEX IF NOT EXISTS "HrOvertimeEntry_month_approvalStatus_idx" ON "HrOvertimeEntry"("month", "approvalStatus");

CREATE TABLE IF NOT EXISTS "HrAdvanceRequest" (
  "id" TEXT NOT NULL,
  "entryNo" TEXT NOT NULL,
  "month" TEXT NOT NULL,
  "requestDate" DATE NOT NULL,
  "cutoffDate" DATE NOT NULL,
  "employeeId" TEXT,
  "employeeCode" TEXT NOT NULL,
  "employeeName" TEXT NOT NULL,
  "department" TEXT NOT NULL,
  "designation" TEXT,
  "againstType" TEXT NOT NULL DEFAULT 'ADVANCE',
  "billNo" TEXT,
  "reason" TEXT,
  "attendanceDays" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "payableTillCutoff" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "eligibleAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "amountRequested" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "amountApproved" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "paymentMode" "HrPaymentMode" NOT NULL DEFAULT 'BANK',
  "deductMonth" TEXT NOT NULL,
  "status" "HrAdvanceStatus" NOT NULL DEFAULT 'PENDING',
  "deptInchargeRemark" TEXT,
  "deptInchargeBy" TEXT,
  "hrRemark" TEXT,
  "hrBy" TEXT,
  "accountantRemark" TEXT,
  "accountantBy" TEXT,
  "commercialRemark" TEXT,
  "sanctionBy" TEXT,
  "sanctionedAt" TIMESTAMP(3),
  "paidAt" TIMESTAMP(3),
  "bankName" TEXT,
  "ifscCode" TEXT,
  "bankAccountNo" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HrAdvanceRequest_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "HrAdvanceRequest_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "HrEmployee"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "HrAdvanceRequest_entryNo_key" ON "HrAdvanceRequest"("entryNo");
CREATE INDEX IF NOT EXISTS "HrAdvanceRequest_month_status_idx" ON "HrAdvanceRequest"("month", "status");
CREATE INDEX IF NOT EXISTS "HrAdvanceRequest_employeeCode_deductMonth_idx" ON "HrAdvanceRequest"("employeeCode", "deductMonth");

CREATE TABLE IF NOT EXISTS "HrPayrollRecord" (
  "id" TEXT NOT NULL,
  "month" TEXT NOT NULL,
  "employeeId" TEXT,
  "employeeCode" TEXT NOT NULL,
  "employeeName" TEXT NOT NULL,
  "designation" TEXT,
  "department" TEXT NOT NULL,
  "category" "HrCategory" NOT NULL DEFAULT 'FLOOR_STAFF',
  "payType" "HrPayType" NOT NULL DEFAULT 'MONTHLY',
  "baseSalary" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "shiftHours" DOUBLE PRECISION NOT NULL DEFAULT 12.0,
  "totalWorkHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "presentDays" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "markedDaysCount" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "checkDiff" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "pDayRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "pHrsRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "otHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "otSalary" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "holidayPay" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "attendanceIncentive" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "prodAllowance" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "extraIncentive" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "arrear" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "grossPayable" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "pfEmployee" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "esiEmployee" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "pfEmployer" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "esiEmployer" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "advanceDeduction" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "messDeduction" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "messDeductionBr" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "otherDeduction" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "netPayable" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "paymentMode" "HrPaymentMode" NOT NULL DEFAULT 'BANK',
  "paymentStatus" TEXT NOT NULL DEFAULT 'PENDING',
  "amountPaid" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "paymentDiff" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "remarks" TEXT,
  "isLocked" BOOLEAN NOT NULL DEFAULT false,
  "finalizedBy" TEXT,
  "finalizedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HrPayrollRecord_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "HrPayrollRecord_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "HrEmployee"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "HrPayrollRecord_month_employeeCode_key" ON "HrPayrollRecord"("month", "employeeCode");
CREATE INDEX IF NOT EXISTS "HrPayrollRecord_month_category_idx" ON "HrPayrollRecord"("month", "category");
CREATE INDEX IF NOT EXISTS "HrPayrollRecord_month_paymentStatus_idx" ON "HrPayrollRecord"("month", "paymentStatus");
