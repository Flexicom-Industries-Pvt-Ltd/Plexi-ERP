import { Module } from "@/generated/prisma";
import { db } from "@/lib/db";
import cache from "@/lib/cache";
import { hasModulePermission, PermissionRecord, RbacAction } from "@/lib/rbac-modules";
import { logAudit } from "@/lib/audit-logger";
import { logEvent } from "@/lib/logging";
import { emitProductionSync } from "@/lib/realtime/production-bus";

export type ApprovalSheetStatusFilter = "SUBMITTED" | "APPROVED" | "DRAFT" | "ALL";
export type ApprovalDecision = "APPROVE" | "RETURN_TO_DRAFT";

export type ApprovalSheetType =
  | "tape-plant-plan"
  | "tape-plant-post"
  | "loom-reading"
  | "loom-roll-cutting"
  | "lamination-daily"
  | "lamination-raw"
  | "lamination-wastage"
  | "printing-daily"
  | "printing-raw"
  | "printing-wastage"
  | "convertex-daily"
  | "convertex-wastage"
  | "valvomatic-daily"
  | "valvomatic-wastage"
  | "rp-wastage"
  | "rp-production";

export interface ApprovalUserContext {
  userId?: string;
  userName?: string | null;
  userEmail?: string | null;
  roleName?: string | null;
  isSuperAdmin: boolean;
  permissions: readonly PermissionRecord[];
}

export interface ApprovalQueueItem {
  id: string;
  sheetType: ApprovalSheetType;
  sectionModule: Module;
  sectionLabel: string;
  sheetLabel: string;
  date: string;
  shiftName: string;
  machineNo: string | null;
  preparedBy: string;
  primaryMetric: string;
  secondaryMetric: string;
  status: string;
  remarks: string | null;
  updatedAt: string;
  href: string;
  canApprove: boolean;
}

export interface ApprovalQueueResponse {
  items: ApprovalQueueItem[];
  counts: {
    submitted: number;
    approved: number;
    draft: number;
  };
  accessibleSections: Array<{
    module: Module;
    label: string;
    canUpdate: boolean;
  }>;
}

interface SheetDescriptor {
  sheetType: ApprovalSheetType;
  sectionModule: Module;
  allowedModules: readonly Module[];
  sectionLabel: string;
  sheetLabel: string;
  realtimeModule: string;
  realtimeSheet: string;
  href: string;
  supportsApprovedBy?: boolean;
  fetchRows: (where: { status?: string; date?: string }, take: number) => Promise<any[]>;
  countByStatus: (status: string) => Promise<number>;
  findById: (id: string) => Promise<{ id: string; status: string; remarks: string | null; date: string; shiftName?: string | null } | null>;
  updateStatus: (id: string, data: { status: string; remarks?: string | null; approvedBy?: string | null }) => Promise<void>;
  mapRow: (row: any, canApprove: boolean) => ApprovalQueueItem;
}

function fmtNum(val: number | null | undefined, digits = 1): string {
  const n = Number(val || 0);
  return Number.isFinite(n) ? n.toLocaleString("en-IN", { maximumFractionDigits: digits }) : "0";
}

function buildStandardRow(
  desc: Pick<SheetDescriptor, "sheetType" | "sectionModule" | "sectionLabel" | "sheetLabel" | "href">,
  row: any,
  opts: {
    shiftName?: string;
    machineNo?: string | null;
    preparedBy?: string | null;
    primaryMetric: string;
    secondaryMetric: string;
    canApprove: boolean;
    href?: string;
  }
): ApprovalQueueItem {
  return {
    id: row.id,
    sheetType: desc.sheetType,
    sectionModule: desc.sectionModule,
    sectionLabel: desc.sectionLabel,
    sheetLabel: desc.sheetLabel,
    date: row.date,
    shiftName: opts.shiftName || "All Shifts",
    machineNo: opts.machineNo ?? null,
    preparedBy: (opts.preparedBy || "").trim() || "Unassigned",
    primaryMetric: opts.primaryMetric,
    secondaryMetric: opts.secondaryMetric,
    status: row.status || "DRAFT",
    remarks: row.remarks ?? null,
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
    href: opts.href || desc.href,
    canApprove: opts.canApprove,
  };
}

export const PRODUCTION_SECTION_META: ReadonlyArray<{
  module: Module;
  label: string;
  allowedModules: readonly Module[];
}> = [
  { module: Module.TAPE_PLANT, label: "Tape Plant", allowedModules: [Module.TAPE_PLANT, Module.PRODUCTION] },
  { module: Module.LOOM, label: "Loom Section", allowedModules: [Module.LOOM] },
  { module: Module.LAMINATION, label: "Lamination", allowedModules: [Module.LAMINATION, Module.PRODUCTION] },
  { module: Module.PRINTING, label: "Printing", allowedModules: [Module.PRINTING, Module.PRODUCTION] },
  { module: Module.CONVERTEX, label: "Convertex", allowedModules: [Module.CONVERTEX, Module.PRODUCTION] },
  { module: Module.VALVOMATIC, label: "Valvomatic", allowedModules: [Module.VALVOMATIC, Module.PRODUCTION] },
  { module: Module.RECYCLING_PLANT, label: "Recycling Plant", allowedModules: [Module.RECYCLING_PLANT, Module.PRODUCTION] },
];

function makeSimpleDelegateDesc(config: {
  sheetType: ApprovalSheetType;
  sectionModule: Module;
  allowedModules: readonly Module[];
  sectionLabel: string;
  sheetLabel: string;
  realtimeModule: string;
  realtimeSheet: string;
  href: string;
  supportsApprovedBy?: boolean;
  getModel: () => any;
  include?: any;
  mapRow: (row: any, canApprove: boolean) => ApprovalQueueItem;
}): SheetDescriptor {
  return {
    sheetType: config.sheetType,
    sectionModule: config.sectionModule,
    allowedModules: config.allowedModules,
    sectionLabel: config.sectionLabel,
    sheetLabel: config.sheetLabel,
    realtimeModule: config.realtimeModule,
    realtimeSheet: config.realtimeSheet,
    href: config.href,
    supportsApprovedBy: config.supportsApprovedBy,
    fetchRows: (where, take) =>
      config.getModel().findMany({
        where,
        ...(config.include ? { include: config.include } : {}),
        orderBy: [{ date: "desc" }, { updatedAt: "desc" }],
        take,
      }),
    countByStatus: (status) => config.getModel().count({ where: { status } }),
    findById: async (id) => {
      const row = await config.getModel().findUnique({
        where: { id },
        ...(config.include ? { include: config.include } : {}),
      });
      if (!row) return null;
      return {
        id: row.id,
        status: row.status,
        remarks: row.remarks ?? null,
        date: row.date,
        shiftName: row.shiftName || row.shift?.name || null,
      };
    },
    updateStatus: async (id, data) => {
      await config.getModel().update({
        where: { id },
        data: {
          status: data.status,
          ...(data.remarks !== undefined ? { remarks: data.remarks } : {}),
          ...(config.supportsApprovedBy && data.approvedBy !== undefined
            ? { approvedBy: data.approvedBy }
            : {}),
        },
      });
    },
    mapRow: config.mapRow,
  };
}

const APPROVAL_SHEET_REGISTRY: readonly SheetDescriptor[] = [
  makeSimpleDelegateDesc({
    sheetType: "tape-plant-plan",
    sectionModule: Module.TAPE_PLANT,
    allowedModules: [Module.TAPE_PLANT, Module.PRODUCTION],
    sectionLabel: "Tape Plant",
    sheetLabel: "Planning Sheet",
    realtimeModule: "tape-plant",
    realtimeSheet: "planning",
    href: "/dashboard/production/tape-plant?tab=planning",
    getModel: () => db.tapePlantPlan,
    include: { shift: { select: { name: true } } },
    mapRow: (row, canApprove) =>
      buildStandardRow(
        {
          sheetType: "tape-plant-plan",
          sectionModule: Module.TAPE_PLANT,
          sectionLabel: "Tape Plant",
          sheetLabel: "Planning Sheet",
          href: `/dashboard/production/tape-plant?tab=planning&date=${encodeURIComponent(row.date)}`,
        },
        row,
        {
          shiftName: row.shift?.name || "Shift",
          machineNo: row.recipeQuality || null,
          preparedBy: row.tapeType ? `${row.tapeType} (${row.rpMode})` : "Planning",
          primaryMetric: `${fmtNum(row.plannedQtyKg)} kg planned`,
          secondaryMetric: row.recipeQuality || "Plan entry",
          canApprove,
        }
      ),
  }),
  {
    sheetType: "tape-plant-post",
    sectionModule: Module.TAPE_PLANT,
    allowedModules: [Module.TAPE_PLANT, Module.PRODUCTION],
    sectionLabel: "Tape Plant",
    sheetLabel: "Post-Production",
    realtimeModule: "tape-plant",
    realtimeSheet: "post-production",
    href: "/dashboard/production/tape-plant?tab=post-production",
    fetchRows: (where, take) =>
      db.tapePlantPostProduction.findMany({
        where,
        include: { shift: { select: { name: true } } },
        orderBy: [{ date: "desc" }, { updatedAt: "desc" }],
        take,
      }),
    countByStatus: (status) => db.tapePlantPostProduction.count({ where: { status } }),
    findById: async (id) => {
      const row = await db.tapePlantPostProduction.findUnique({
        where: { id },
        include: { shift: { select: { name: true } } },
      });
      if (!row) return null;
      return {
        id: row.id,
        status: row.status,
        remarks: null,
        date: row.date,
        shiftName: row.shift?.name || null,
      };
    },
    updateStatus: async (id, data) => {
      await db.tapePlantPostProduction.update({
        where: { id },
        data: { status: data.status },
      });
    },
    mapRow: (row, canApprove) =>
      buildStandardRow(
        {
          sheetType: "tape-plant-post",
          sectionModule: Module.TAPE_PLANT,
          sectionLabel: "Tape Plant",
          sheetLabel: "Post-Production",
          href: `/dashboard/production/tape-plant?tab=post-production&date=${encodeURIComponent(row.date)}`,
        },
        row,
        {
          shiftName: row.shift?.name || "Shift",
          machineNo: row.recipeQuality || null,
          preparedBy: row.operatorName,
          primaryMetric: `${fmtNum(row.productionDoneKg)} kg done`,
          secondaryMetric: `Waste: ${fmtNum(row.wasteKg)} kg (${fmtNum(row.wastePercent)}%)`,
          canApprove,
        }
      ),
  },
  makeSimpleDelegateDesc({
    sheetType: "loom-reading",
    sectionModule: Module.LOOM,
    allowedModules: [Module.LOOM],
    sectionLabel: "Loom Section",
    sheetLabel: "2-Hr Reading Sheet",
    realtimeModule: "loom",
    realtimeSheet: "reading-sheet",
    href: "/dashboard/production/loom?tab=reading-sheet",
    supportsApprovedBy: true,
    getModel: () => db.loomReadingSheet,
    mapRow: (row, canApprove) =>
      buildStandardRow(
        {
          sheetType: "loom-reading",
          sectionModule: Module.LOOM,
          sectionLabel: "Loom Section",
          sheetLabel: "2-Hr Reading Sheet",
          href: `/dashboard/production/loom?tab=reading-sheet`,
        },
        row,
        {
          shiftName: row.shiftName,
          preparedBy: row.preparedBy || row.checkedBy,
          primaryMetric: `${fmtNum(row.totalLoomProductionMeters, 0)} m`,
          secondaryMetric: `${row.runningLoomsCount || 0} running • ${fmtNum(row.totalLoomProductionKg)} kg`,
          canApprove,
        }
      ),
  }),
  makeSimpleDelegateDesc({
    sheetType: "loom-roll-cutting",
    sectionModule: Module.LOOM,
    allowedModules: [Module.LOOM],
    sectionLabel: "Loom Section",
    sheetLabel: "Roll Cutting Report",
    realtimeModule: "loom",
    realtimeSheet: "roll-cutting",
    href: "/dashboard/production/loom?tab=roll-cutting",
    supportsApprovedBy: true,
    getModel: () => db.loomRollCuttingReport,
    mapRow: (row, canApprove) =>
      buildStandardRow(
        {
          sheetType: "loom-roll-cutting",
          sectionModule: Module.LOOM,
          sectionLabel: "Loom Section",
          sheetLabel: "Roll Cutting Report",
          href: `/dashboard/production/loom?tab=roll-cutting`,
        },
        row,
        {
          shiftName: row.shiftName,
          preparedBy: row.supervisorName || row.preparedBy,
          primaryMetric: `${row.totalRollsCount || 0} rolls • ${fmtNum(row.totalMeters, 0)} m`,
          secondaryMetric: `${fmtNum(row.totalNettWtKg)} kg nett`,
          canApprove,
        }
      ),
  }),
  makeSimpleDelegateDesc({
    sheetType: "lamination-daily",
    sectionModule: Module.LAMINATION,
    allowedModules: [Module.LAMINATION, Module.PRODUCTION],
    sectionLabel: "Lamination",
    sheetLabel: "Daily Production Report",
    realtimeModule: "lamination",
    realtimeSheet: "daily-report",
    href: "/dashboard/production/lamination",
    getModel: () => db.laminationProductionReport,
    mapRow: (row, canApprove) =>
      buildStandardRow(
        {
          sheetType: "lamination-daily",
          sectionModule: Module.LAMINATION,
          sectionLabel: "Lamination",
          sheetLabel: "Daily Production Report",
          href: "/dashboard/production/lamination",
        },
        row,
        {
          shiftName: row.shiftName,
          preparedBy: row.operatorName || row.supervisorName,
          primaryMetric: `${fmtNum(row.totalProductionMtrs, 0)} m`,
          secondaryMetric: `Net after: ${fmtNum(row.totalNetWtAfter)} kg`,
          canApprove,
        }
      ),
  }),
  makeSimpleDelegateDesc({
    sheetType: "lamination-raw",
    sectionModule: Module.LAMINATION,
    allowedModules: [Module.LAMINATION, Module.PRODUCTION],
    sectionLabel: "Lamination",
    sheetLabel: "Raw Material Entry",
    realtimeModule: "lamination",
    realtimeSheet: "raw-materials",
    href: "/dashboard/production/lamination/raw-materials",
    getModel: () => db.laminationRawMaterialReport,
    mapRow: (row, canApprove) =>
      buildStandardRow(
        {
          sheetType: "lamination-raw",
          sectionModule: Module.LAMINATION,
          sectionLabel: "Lamination",
          sheetLabel: "Raw Material Entry",
          href: "/dashboard/production/lamination/raw-materials",
        },
        row,
        {
          shiftName: row.shiftName,
          preparedBy: row.operatorName || row.supervisorName,
          primaryMetric: `${fmtNum(row.manualTotalKg)} kg manual`,
          secondaryMetric: `Machine: ${fmtNum(row.machineTotalKg)} kg`,
          canApprove,
        }
      ),
  }),
  makeSimpleDelegateDesc({
    sheetType: "lamination-wastage",
    sectionModule: Module.LAMINATION,
    allowedModules: [Module.LAMINATION, Module.PRODUCTION],
    sectionLabel: "Lamination",
    sheetLabel: "Wastage Report",
    realtimeModule: "lamination",
    realtimeSheet: "wastage",
    href: "/dashboard/production/lamination/wastage",
    getModel: () => db.laminationWastageReport,
    mapRow: (row, canApprove) =>
      buildStandardRow(
        {
          sheetType: "lamination-wastage",
          sectionModule: Module.LAMINATION,
          sectionLabel: "Lamination",
          sheetLabel: "Wastage Report",
          href: "/dashboard/production/lamination/wastage",
        },
        row,
        {
          shiftName: row.shiftName,
          preparedBy: row.operatorName || row.supervisorName,
          primaryMetric: `${fmtNum(row.totalWastageKg)} kg waste`,
          secondaryMetric: `${fmtNum(row.totalWastagePct)}% wastage`,
          canApprove,
        }
      ),
  }),
  makeSimpleDelegateDesc({
    sheetType: "printing-daily",
    sectionModule: Module.PRINTING,
    allowedModules: [Module.PRINTING, Module.PRODUCTION],
    sectionLabel: "Printing",
    sheetLabel: "Daily Production Report",
    realtimeModule: "printing",
    realtimeSheet: "daily-report",
    href: "/dashboard/production/printing",
    getModel: () => db.printingDailyReport,
    mapRow: (row, canApprove) =>
      buildStandardRow(
        {
          sheetType: "printing-daily",
          sectionModule: Module.PRINTING,
          sectionLabel: "Printing",
          sheetLabel: "Daily Production Report",
          href: "/dashboard/production/printing",
        },
        row,
        {
          shiftName: row.shiftName,
          machineNo: row.machineNo,
          preparedBy: row.operatorName || row.supervisorName,
          primaryMetric: `${fmtNum(row.totalPrintMtrs, 0)} m`,
          secondaryMetric: `${row.totalRolls || 0} rolls • ${fmtNum(row.totalNetWt)} kg`,
          canApprove,
        }
      ),
  }),
  makeSimpleDelegateDesc({
    sheetType: "printing-raw",
    sectionModule: Module.PRINTING,
    allowedModules: [Module.PRINTING, Module.PRODUCTION],
    sectionLabel: "Printing",
    sheetLabel: "Raw Material Entry",
    realtimeModule: "printing",
    realtimeSheet: "raw-materials",
    href: "/dashboard/production/printing/raw-materials",
    getModel: () => db.printingRawMaterialReport,
    mapRow: (row, canApprove) =>
      buildStandardRow(
        {
          sheetType: "printing-raw",
          sectionModule: Module.PRINTING,
          sectionLabel: "Printing",
          sheetLabel: "Raw Material Entry",
          href: "/dashboard/production/printing/raw-materials",
        },
        row,
        {
          shiftName: row.shiftName,
          preparedBy: row.operatorName || row.supervisorName,
          primaryMetric: `${fmtNum(row.totalConsumedKg)} kg ink/solv`,
          secondaryMetric: `Mileage: ${fmtNum(row.overallMileage)} m/kg`,
          canApprove,
        }
      ),
  }),
  makeSimpleDelegateDesc({
    sheetType: "printing-wastage",
    sectionModule: Module.PRINTING,
    allowedModules: [Module.PRINTING, Module.PRODUCTION],
    sectionLabel: "Printing",
    sheetLabel: "Wastage Report",
    realtimeModule: "printing",
    realtimeSheet: "wastage",
    href: "/dashboard/production/printing/wastage",
    getModel: () => db.printingWastageReport,
    mapRow: (row, canApprove) =>
      buildStandardRow(
        {
          sheetType: "printing-wastage",
          sectionModule: Module.PRINTING,
          sectionLabel: "Printing",
          sheetLabel: "Wastage Report",
          href: "/dashboard/production/printing/wastage",
        },
        row,
        {
          shiftName: row.shiftName,
          preparedBy: row.operatorName || row.supervisorName,
          primaryMetric: `${fmtNum(row.totalWastageKg)} kg waste`,
          secondaryMetric: `${fmtNum(row.totalWastagePct)}% wastage`,
          canApprove,
        }
      ),
  }),
  makeSimpleDelegateDesc({
    sheetType: "convertex-daily",
    sectionModule: Module.CONVERTEX,
    allowedModules: [Module.CONVERTEX, Module.PRODUCTION],
    sectionLabel: "Convertex",
    sheetLabel: "Daily Production Report",
    realtimeModule: "convertex",
    realtimeSheet: "daily-report",
    href: "/dashboard/production/convertex",
    getModel: () => db.convertexDailyReport,
    mapRow: (row, canApprove) =>
      buildStandardRow(
        {
          sheetType: "convertex-daily",
          sectionModule: Module.CONVERTEX,
          sectionLabel: "Convertex",
          sheetLabel: "Daily Production Report",
          href: "/dashboard/production/convertex",
        },
        row,
        {
          shiftName: row.shiftName,
          machineNo: row.machineNo,
          preparedBy: row.operatorName || row.supervisorName,
          primaryMetric: `${fmtNum(row.totalProductionPcs, 0)} pcs`,
          secondaryMetric: `Waste: ${fmtNum(row.totalWastageKg)} kg`,
          canApprove,
        }
      ),
  }),
  makeSimpleDelegateDesc({
    sheetType: "convertex-wastage",
    sectionModule: Module.CONVERTEX,
    allowedModules: [Module.CONVERTEX, Module.PRODUCTION],
    sectionLabel: "Convertex",
    sheetLabel: "Wastage Report",
    realtimeModule: "convertex",
    realtimeSheet: "wastage",
    href: "/dashboard/production/convertex/wastage",
    getModel: () => db.convertexWastageReport,
    mapRow: (row, canApprove) =>
      buildStandardRow(
        {
          sheetType: "convertex-wastage",
          sectionModule: Module.CONVERTEX,
          sectionLabel: "Convertex",
          sheetLabel: "Wastage Report",
          href: "/dashboard/production/convertex/wastage",
        },
        row,
        {
          shiftName: row.shiftName,
          machineNo: row.machineNo,
          preparedBy: row.operatorName || row.supervisorName,
          primaryMetric: `${fmtNum(row.totalWastageKg)} kg waste`,
          secondaryMetric: `${fmtNum(row.totalWastagePct)}% • Net ${fmtNum(row.totalNetProductionKg)} kg`,
          canApprove,
        }
      ),
  }),
  makeSimpleDelegateDesc({
    sheetType: "valvomatic-daily",
    sectionModule: Module.VALVOMATIC,
    allowedModules: [Module.VALVOMATIC, Module.PRODUCTION],
    sectionLabel: "Valvomatic",
    sheetLabel: "Daily Production Report",
    realtimeModule: "valvomatic",
    realtimeSheet: "daily-report",
    href: "/dashboard/production/valvomatic",
    getModel: () => db.valvomaticDailyReport,
    mapRow: (row, canApprove) =>
      buildStandardRow(
        {
          sheetType: "valvomatic-daily",
          sectionModule: Module.VALVOMATIC,
          sectionLabel: "Valvomatic",
          sheetLabel: "Daily Production Report",
          href: "/dashboard/production/valvomatic",
        },
        row,
        {
          shiftName: row.shiftName,
          machineNo: row.machineNo,
          preparedBy: row.operatorName || row.supervisorName,
          primaryMetric: `${fmtNum(row.totalProductionPcs, 0)} pcs`,
          secondaryMetric: `Waste: ${fmtNum(row.totalWastageKg)} kg`,
          canApprove,
        }
      ),
  }),
  makeSimpleDelegateDesc({
    sheetType: "valvomatic-wastage",
    sectionModule: Module.VALVOMATIC,
    allowedModules: [Module.VALVOMATIC, Module.PRODUCTION],
    sectionLabel: "Valvomatic",
    sheetLabel: "Wastage Report",
    realtimeModule: "valvomatic",
    realtimeSheet: "wastage",
    href: "/dashboard/production/valvomatic/wastage",
    getModel: () => db.valvomaticWastageReport,
    mapRow: (row, canApprove) =>
      buildStandardRow(
        {
          sheetType: "valvomatic-wastage",
          sectionModule: Module.VALVOMATIC,
          sectionLabel: "Valvomatic",
          sheetLabel: "Wastage Report",
          href: "/dashboard/production/valvomatic/wastage",
        },
        row,
        {
          shiftName: row.shiftName,
          machineNo: row.machineNo,
          preparedBy: row.operatorName || row.supervisorName,
          primaryMetric: `${fmtNum(row.totalWastageKg)} kg waste`,
          secondaryMetric: `${fmtNum(row.totalWastagePct)}% • Net ${fmtNum(row.totalNetProductionKg)} kg`,
          canApprove,
        }
      ),
  }),
  makeSimpleDelegateDesc({
    sheetType: "rp-wastage",
    sectionModule: Module.RECYCLING_PLANT,
    allowedModules: [Module.RECYCLING_PLANT, Module.PRODUCTION],
    sectionLabel: "Recycling Plant",
    sheetLabel: "Wastage Collection",
    realtimeModule: "recycling-plant",
    realtimeSheet: "wastage-collection",
    href: "/dashboard/production/recycling-plant",
    getModel: () => db.rpWastageCollectionReport,
    mapRow: (row, canApprove) =>
      buildStandardRow(
        {
          sheetType: "rp-wastage",
          sectionModule: Module.RECYCLING_PLANT,
          sectionLabel: "Recycling Plant",
          sheetLabel: "Wastage Collection",
          href: "/dashboard/production/recycling-plant",
        },
        row,
        {
          shiftName: "Daily Sheet",
          preparedBy: row.operatorName || row.supervisorName,
          primaryMetric: `${fmtNum(row.grandTotalKg)} kg collected`,
          secondaryMetric: `Serial #${row.serialNo || 1}`,
          canApprove,
        }
      ),
  }),
  makeSimpleDelegateDesc({
    sheetType: "rp-production",
    sectionModule: Module.RECYCLING_PLANT,
    allowedModules: [Module.RECYCLING_PLANT, Module.PRODUCTION],
    sectionLabel: "Recycling Plant",
    sheetLabel: "RP Granule Production",
    realtimeModule: "recycling-plant",
    realtimeSheet: "production",
    href: "/dashboard/production/recycling-plant/production",
    getModel: () => db.rpProductionReport,
    mapRow: (row, canApprove) =>
      buildStandardRow(
        {
          sheetType: "rp-production",
          sectionModule: Module.RECYCLING_PLANT,
          sectionLabel: "Recycling Plant",
          sheetLabel: "RP Granule Production",
          href: "/dashboard/production/recycling-plant/production",
        },
        row,
        {
          shiftName: "Daily Sheet",
          preparedBy: row.operatorName || row.supervisorName,
          primaryMetric: `${fmtNum(row.totalProductionOnDate)} kg produced`,
          secondaryMetric: `Closing: ${fmtNum(row.totalClosingStock)} kg`,
          canApprove,
        }
      ),
  }),
];

const DESCRIPTOR_BY_TYPE = new Map<ApprovalSheetType, SheetDescriptor>(
  APPROVAL_SHEET_REGISTRY.map((d) => [d.sheetType, d])
);

export function canUserAccessSection(
  ctx: ApprovalUserContext,
  allowedModules: readonly Module[],
  action: RbacAction
): boolean {
  if (ctx.isSuperAdmin) return true;
  return hasModulePermission(ctx.permissions, allowedModules, action);
}

export function getReadableSectionModules(ctx: ApprovalUserContext) {
  return PRODUCTION_SECTION_META.filter((sec) =>
    canUserAccessSection(ctx, sec.allowedModules, "canRead")
  ).map((sec) => ({
    module: sec.module,
    label: sec.label,
    canUpdate: canUserAccessSection(ctx, sec.allowedModules, "canUpdate"),
  }));
}

export class ProductionApprovalsService {
  static async listQueue(
    ctx: ApprovalUserContext,
    options: {
      status?: ApprovalSheetStatusFilter;
      section?: string | null;
      date?: string | null;
      limitPerType?: number;
    } = {}
  ): Promise<ApprovalQueueResponse> {
    const statusFilter: ApprovalSheetStatusFilter = options.status || "SUBMITTED";
    const sectionFilter =
      options.section && options.section !== "ALL" ? options.section : null;
    const dateFilter =
      options.date && /^\d{4}-\d{2}-\d{2}$/.test(options.date) ? options.date : null;
    const take = options.limitPerType ?? 25;

    const accessibleSections = getReadableSectionModules(ctx);
    const readableDescriptors = APPROVAL_SHEET_REGISTRY.filter((desc) =>
      canUserAccessSection(ctx, desc.allowedModules, "canRead")
    );

    if (readableDescriptors.length === 0) {
      return {
        items: [],
        counts: { submitted: 0, approved: 0, draft: 0 },
        accessibleSections: [],
      };
    }

    const filteredDescriptors = sectionFilter
      ? readableDescriptors.filter((d) => d.sectionModule === sectionFilter)
      : readableDescriptors;

    const where: { status?: string; date?: string } = {};
    if (statusFilter !== "ALL") where.status = statusFilter;
    if (dateFilter) where.date = dateFilter;

    const [rowGroups, submittedCounts, approvedCounts, draftCounts] = await Promise.all([
      Promise.all(
        filteredDescriptors.map(async (desc) => {
          const rows = await desc.fetchRows(where, take);
          const canApprove = canUserAccessSection(ctx, desc.allowedModules, "canUpdate");
          return rows.map((row) => desc.mapRow(row, canApprove));
        })
      ),
      Promise.all(readableDescriptors.map((d) => d.countByStatus("SUBMITTED"))),
      Promise.all(readableDescriptors.map((d) => d.countByStatus("APPROVED"))),
      Promise.all(readableDescriptors.map((d) => d.countByStatus("DRAFT"))),
    ]);

    const items = rowGroups
      .flat()
      .sort((a, b) => {
        if (a.date !== b.date) return b.date.localeCompare(a.date);
        return b.updatedAt.localeCompare(a.updatedAt);
      });

    return {
      items,
      counts: {
        submitted: submittedCounts.reduce((acc, n) => acc + n, 0),
        approved: approvedCounts.reduce((acc, n) => acc + n, 0),
        draft: draftCounts.reduce((acc, n) => acc + n, 0),
      },
      accessibleSections,
    };
  }

  static async countSubmitted(ctx: ApprovalUserContext): Promise<number> {
    const readableDescriptors = APPROVAL_SHEET_REGISTRY.filter((desc) =>
      canUserAccessSection(ctx, desc.allowedModules, "canRead")
    );
    if (readableDescriptors.length === 0) return 0;

    const counts = await Promise.all(
      readableDescriptors.map((d) => d.countByStatus("SUBMITTED"))
    );
    return counts.reduce((sum, n) => sum + n, 0);
  }

  static async reviewSheet(
    ctx: ApprovalUserContext,
    input: {
      sheetType: ApprovalSheetType;
      id: string;
      decision: ApprovalDecision;
      remarks?: string;
      ip?: string | null;
      userAgent?: string | null;
    }
  ): Promise<{ id: string; sheetType: ApprovalSheetType; status: string }> {
    const startedAt = Date.now();
    const desc = DESCRIPTOR_BY_TYPE.get(input.sheetType);
    if (!desc) {
      throw Object.assign(new Error("Unknown production sheet type"), { statusCode: 400 });
    }

    if (!canUserAccessSection(ctx, desc.allowedModules, "canUpdate")) {
      throw Object.assign(
        new Error(`Forbidden: Update permission required on ${desc.sectionLabel}`),
        { statusCode: 403 }
      );
    }

    const existing = await desc.findById(input.id);
    if (!existing) {
      throw Object.assign(new Error("Production sheet record not found"), { statusCode: 404 });
    }

    const trimmedRemark = input.remarks?.trim() || "";
    if (input.decision === "RETURN_TO_DRAFT" && trimmedRemark.length < 3) {
      throw Object.assign(
        new Error("Please provide a return remark (at least 3 characters)."),
        { statusCode: 400 }
      );
    }

    const nextStatus = input.decision === "APPROVE" ? "APPROVED" : "DRAFT";
    const actorLabel = ctx.userName || ctx.userEmail || "Supervisor";

    await desc.updateStatus(input.id, {
      status: nextStatus,
      ...(trimmedRemark ? { remarks: trimmedRemark } : {}),
      ...(input.decision === "APPROVE" && desc.supportsApprovedBy
        ? { approvedBy: actorLabel }
        : input.decision === "RETURN_TO_DRAFT" && desc.supportsApprovedBy
          ? { approvedBy: null }
          : {}),
    });

    await cache.invalidatePattern("dashboard:*");
    await cache.invalidatePattern("notifications:*");

    emitProductionSync({
      module: desc.realtimeModule,
      sheet: desc.realtimeSheet,
      action: "UPDATE",
      date: existing.date,
      shift: existing.shiftName || null,
      user: {
        id: ctx.userId,
        name: actorLabel,
        email: ctx.userEmail,
        role: ctx.roleName,
      },
      metadata: {
        approvalDecision: input.decision,
        status: nextStatus,
      },
    });

    const durationMs = Date.now() - startedAt;

    await Promise.all([
      logAudit({
        action:
          input.decision === "APPROVE"
            ? "PRODUCTION_SHEET_APPROVED"
            : "PRODUCTION_SHEET_RETURNED_TO_DRAFT",
        module: desc.sectionModule,
        entityId: input.id,
        oldValues: { status: existing.status, remarks: existing.remarks },
        newValues: {
          status: nextStatus,
          remarks: trimmedRemark || existing.remarks,
          sheetType: desc.sheetType,
        },
        durationMs,
      }),
      logEvent({
        userId: ctx.userId,
        module: desc.sectionModule,
        severity: "NOTICE",
        action:
          input.decision === "APPROVE"
            ? "PRODUCTION_SHEET_APPROVED"
            : "PRODUCTION_SHEET_RETURNED_TO_DRAFT",
        payload: {
          id: input.id,
          sheetType: desc.sheetType,
          date: existing.date,
          shiftName: existing.shiftName,
          decision: input.decision,
          remarks: trimmedRemark || undefined,
        },
        durationMs,
        ip: input.ip ?? null,
        userAgent: input.userAgent ?? null,
        diffs: [
          {
            entity: desc.sheetType,
            entityId: input.id,
            before: { status: existing.status, remarks: existing.remarks },
            after: { status: nextStatus, remarks: trimmedRemark || existing.remarks },
          },
        ],
      }).catch(() => {}),
    ]);

    return {
      id: input.id,
      sheetType: desc.sheetType,
      status: nextStatus,
    };
  }
}
