import { db } from "@/lib/db";
import cache from "@/lib/cache";
import { getGateStats, GateStats } from "@/lib/gate/get-gate-stats";
import { getIstDateKey, getIstDayBounds } from "@/lib/hr/ist-time";
import { GateEntryStatus, Module } from "@/generated/prisma";

export type DashboardScope = "today" | "yesterday";

export interface DashboardPermissionInput {
  module: string;
  canRead?: boolean;
}

export interface StagePulseItem {
  key: string;
  label: string;
  module: string;
  href: string;
  primaryMetric: string;
  primaryUnit: string;
  secondaryMetric: string;
  wasteKg: number;
  wastePct: number | null;
  status: "ACTIVE" | "IDLE" | "WARN";
}

export interface DashboardAlertItem {
  id: string;
  severity: "CRITICAL" | "WARN" | "INFO";
  module: string;
  badge: string;
  title: string;
  detail: string;
  href: string;
}

export interface RecentFeedItem {
  id: string;
  kind: "DOC" | "LOG";
  title: string;
  subtitle: string;
  badge: string;
  timestamp: string;
  href: string;
}

export interface DashboardOverview {
  scope: DashboardScope;
  dateKey: string;
  generatedAt: string;
  visibleSections: {
    gate: boolean;
    inventory: boolean;
    production: boolean;
    hr: boolean;
    documents: boolean;
    audit: boolean;
  };
  gate: (GateStats & {
    oldestHoldTruck?: {
      id: string;
      entryNumber: string;
      truckNumber: string;
      status: string;
      waitMinutes: number;
    } | null;
  }) | null;
  inventory: {
    totalItems: number;
    lowStockCount: number;
    pendingReceipts: number;
    topLowStock: Array<{
      id: string;
      code: string;
      name: string;
      currentStock: number;
      minimumStock: number;
      unit: string;
    }>;
  } | null;
  production: {
    activeStagesCount: number;
    totalVisibleStages: number;
    totalFabricAndExtrusionKg: number;
    totalBagsPcs: number;
    totalWasteKg: number;
    avgWastePct: number | null;
    rpRecoveredKg: number;
    stages: StagePulseItem[];
  } | null;
  hr: {
    presentCount: number;
    lateCount: number;
    absentCount: number;
    missPunchCount: number;
    totalMarked: number;
    devicesOnline: number;
    devicesTotal: number;
    failedCommandsToday: number;
    lastPunchAt: string | null;
  } | null;
  documents: {
    issuedToday: number;
    printCount: number;
    whatsappCount: number;
    retractedToday: number;
    recentDocs: RecentFeedItem[];
  } | null;
  recentLogs: RecentFeedItem[];
  alerts: DashboardAlertItem[];
}

const CACHE_TTL_SECONDS = 15;
const WASTE_WARN_THRESHOLD_PCT = 5;

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function getTargetDate(scope: DashboardScope, now: Date = new Date()): Date {
  if (scope === "yesterday") {
    return new Date(now.getTime() - 24 * 60 * 60 * 1000);
  }
  return now;
}

function computeWastePct(wasteKg: number, baseKg: number): number | null {
  if (wasteKg <= 0 || baseKg <= 0) return wasteKg === 0 && baseKg > 0 ? 0 : null;
  return round1((wasteKg / baseKg) * 100);
}

/**
 * Aggregated RBAC-aware factory cockpit data provider.
 * Executes parallel indexed queries only for modules the caller can read,
 * with a short 15s TTL container cache per permission fingerprint + date + scope.
 */
export class DashboardService {
  static buildReadableSet(
    isSuperAdmin: boolean,
    permissions: DashboardPermissionInput[]
  ): { isAll: boolean; modules: Set<string>; fingerprint: string } {
    if (isSuperAdmin || permissions.some((p) => p.module === "ALL" && Boolean(p.canRead))) {
      return { isAll: true, modules: new Set(["ALL"]), fingerprint: "ALL" };
    }
    const readable = new Set<string>();
    for (const p of permissions) {
      if (p.canRead) readable.add(p.module);
    }
    const fingerprint = Array.from(readable).sort().join(",") || "NONE";
    return { isAll: false, modules: readable, fingerprint };
  }

  static async getOverview(params: {
    isSuperAdmin: boolean;
    permissions: DashboardPermissionInput[];
    scope?: DashboardScope;
    forceRefresh?: boolean;
    now?: Date;
  }): Promise<DashboardOverview> {
    const scope: DashboardScope = params.scope === "yesterday" ? "yesterday" : "today";
    const now = params.now ?? new Date();
    const targetDate = getTargetDate(scope, now);
    const dateKey = getIstDateKey(targetDate);
    const { dbDate, istStartUtc, istEndUtc } = getIstDayBounds(dateKey);

    const { isAll, modules, fingerprint } = DashboardService.buildReadableSet(
      params.isSuperAdmin,
      params.permissions
    );

    const cacheKey = `dashboard:overview:${scope}:${dateKey}:${fingerprint}`;
    if (params.forceRefresh) {
      await cache.del(cacheKey);
    }

    return cache.remember<DashboardOverview>(cacheKey, CACHE_TTL_SECONDS, async () => {
      const canRead = (mod: Module | string): boolean => isAll || modules.has(mod);
      const canProd = (mod: Module): boolean => canRead(mod) || canRead(Module.PRODUCTION);

      const showGate = canRead(Module.SECURITY_GATE);
      const showInventory = canRead(Module.INVENTORY);
      const showTape = canProd(Module.TAPE_PLANT);
      const showLoom = canProd(Module.LOOM);
      const showLam = canProd(Module.LAMINATION);
      const showPrint = canProd(Module.PRINTING);
      const showValvomatic = canProd(Module.VALVOMATIC);
      const showConvertex = canProd(Module.CONVERTEX);
      const showRp = canProd(Module.RECYCLING_PLANT);
      const showProduction =
        showTape ||
        showLoom ||
        showLam ||
        showPrint ||
        showValvomatic ||
        showConvertex ||
        showRp;
      const showHr = canRead(Module.HR);
      const showDocs = canRead(Module.DOCUMENT_CONTROL);
      const showAudit = canRead(Module.SETTINGS);

      const [
        gateData,
        inventoryData,
        tapeData,
        loomData,
        lamData,
        printData,
        valvoData,
        convertexData,
        rpData,
        hrData,
        docsData,
        logsData,
      ] = await Promise.all([
        // 1. Security & Gate
        showGate
          ? Promise.all([
              getGateStats(),
              db.gateEntry.findMany({
                where: {
                  status: {
                    in: [
                      GateEntryStatus.DOCUMENT_VERIFICATION,
                      GateEntryStatus.ON_HOLD,
                      GateEntryStatus.ARRIVED,
                    ],
                  },
                },
                orderBy: { arrivalTime: "asc" },
                take: 3,
                select: {
                  id: true,
                  entryNumber: true,
                  truckNumber: true,
                  status: true,
                  arrivalTime: true,
                },
              }),
            ])
          : Promise.resolve(null),

        // 2. Inventory & Store
        showInventory
          ? Promise.all([
              db.inventoryItem.count({ where: { isActive: true } }),
              db.inventoryItem.findMany({
                where: { isActive: true, minimumStock: { gt: 0 } },
                select: {
                  id: true,
                  code: true,
                  name: true,
                  currentStock: true,
                  minimumStock: true,
                  uom: { select: { abbreviation: true } },
                },
              }),
              db.gateEntry.count({
                where: {
                  status: { in: ["UNLOADING", "COMPLETED", "GATE_OUT"] },
                  stockDetails: { some: { actualQuantity: null } },
                },
              }),
            ])
          : Promise.resolve(null),

        // 3a. Tape Plant
        showTape
          ? db.tapePlantPostProduction.aggregate({
              where: { date: dateKey },
              _sum: { productionDoneKg: true, wasteKg: true, plannedProductionKg: true },
              _count: { _all: true },
            })
          : Promise.resolve(null),

        // 3b. Loom
        showLoom
          ? Promise.all([
              db.loomReadingSheet.aggregate({
                where: { date: dateKey },
                _sum: {
                  totalLoomProductionMeters: true,
                  totalLoomProductionKg: true,
                  totalWastageKg: true,
                },
                _avg: { averageEfficiency: true },
                _max: { runningLoomsCount: true },
              }),
              db.loomRollCuttingReport.aggregate({
                where: { date: dateKey },
                _sum: { totalRollsCount: true, totalMeters: true, totalNettWtKg: true },
              }),
            ])
          : Promise.resolve(null),

        // 3c. Lamination
        showLam
          ? Promise.all([
              db.laminationProductionReport.aggregate({
                where: { date: dateKey },
                _sum: {
                  totalProductionMtrs: true,
                  totalNetWtBefore: true,
                  totalNetWtAfter: true,
                },
              }),
              db.laminationWastageReport.aggregate({
                where: { date: dateKey },
                _sum: { totalWastageKg: true },
              }),
            ])
          : Promise.resolve(null),

        // 3d. Printing
        showPrint
          ? Promise.all([
              db.printingDailyReport.aggregate({
                where: { date: dateKey },
                _sum: {
                  totalPrintMtrs: true,
                  totalProductionMtrs: true,
                  totalNetWt: true,
                  totalRolls: true,
                },
              }),
              db.printingWastageReport.aggregate({
                where: { date: dateKey },
                _sum: { totalWastageKg: true },
              }),
            ])
          : Promise.resolve(null),

        // 3e. Valvomatic
        showValvomatic
          ? db.valvomaticDailyReport.aggregate({
              where: { date: dateKey },
              _sum: {
                totalProductionPcs: true,
                totalProductionKg: true,
                totalWastageKg: true,
                totalTargetPcs: true,
              },
            })
          : Promise.resolve(null),

        // 3f. Convertex
        showConvertex
          ? db.convertexDailyReport.aggregate({
              where: { date: dateKey },
              _sum: {
                totalProductionPcs: true,
                totalProductionKg: true,
                totalWastageKg: true,
                totalTargetPcs: true,
              },
            })
          : Promise.resolve(null),

        // 3g. Recycling Plant (RP)
        showRp
          ? Promise.all([
              db.rpProductionReport.findUnique({
                where: { date: dateKey },
                select: {
                  totalProductionOnDate: true,
                  totalIssuedToTapePlant: true,
                  totalLumpsOnDate: true,
                  totalClosingStock: true,
                },
              }),
              db.rpWastageCollectionReport.findUnique({
                where: { date: dateKey },
                select: { grandTotalKg: true },
              }),
            ])
          : Promise.resolve(null),

        // 4. HR & Biometrics
        showHr
          ? Promise.all([
              db.dailyAttendance.groupBy({
                by: ["status"],
                where: { date: dbDate },
                _count: { _all: true },
              }),
              db.dailyAttendance.count({
                where: { date: dbDate, isLate: true },
              }),
              db.dailyAttendance.count({
                where: { date: dbDate, firstIn: { not: null }, lastOut: null },
              }),
              db.biometricDevice.findMany({
                where: { isActive: true },
                select: { status: true, lastLogAt: true },
              }),
              db.biometricCommand.count({
                where: { status: "FAILED", createdAt: { gte: istStartUtc, lte: istEndUtc } },
              }),
            ])
          : Promise.resolve(null),

        // 5. Document Control
        showDocs
          ? Promise.all([
              db.issuedDocument.groupBy({
                by: ["channel"],
                where: {
                  status: "ISSUED",
                  issuedAt: { gte: istStartUtc, lte: istEndUtc },
                },
                _count: { _all: true },
              }),
              db.issuedDocument.count({
                where: {
                  status: "RETRACTED",
                  retractedAt: { gte: istStartUtc, lte: istEndUtc },
                },
              }),
              db.issuedDocument.findMany({
                orderBy: { issuedAt: "desc" },
                take: 5,
                select: {
                  id: true,
                  docRef: true,
                  title: true,
                  sourceModule: true,
                  channel: true,
                  status: true,
                  issuedByName: true,
                  issuedAt: true,
                },
              }),
            ])
          : Promise.resolve(null),

        // 6. Recent Audit Logs
        showAudit
          ? db.logEntry.findMany({
              where: {
                severity: { in: ["NOTICE", "WARN", "ERROR", "CRITICAL", "SECURITY"] },
              },
              orderBy: { timestamp: "desc" },
              take: 5,
              select: {
                id: true,
                module: true,
                severity: true,
                action: true,
                timestamp: true,
              },
            })
          : Promise.resolve(null),
      ]);

      const alerts: DashboardAlertItem[] = [];

      // Normalize Gate
      let gate: DashboardOverview["gate"] = null;
      if (gateData) {
        const [stats, bottleNecks] = gateData;
        const oldest = bottleNecks[0];
        const oldestWaitMin = oldest
          ? Math.max(0, Math.round((now.getTime() - oldest.arrivalTime.getTime()) / 60000))
          : 0;
        gate = {
          ...stats,
          oldestHoldTruck: oldest
            ? {
                id: oldest.id,
                entryNumber: oldest.entryNumber,
                truckNumber: oldest.truckNumber,
                status: oldest.status,
                waitMinutes: oldestWaitMin,
              }
            : null,
        };
        for (const entry of bottleNecks) {
          const waitMin = Math.max(
            0,
            Math.round((now.getTime() - entry.arrivalTime.getTime()) / 60000)
          );
          const isHold = entry.status === GateEntryStatus.ON_HOLD;
          alerts.push({
            id: `gate-${entry.id}`,
            severity: isHold || waitMin >= 45 ? "CRITICAL" : "WARN",
            module: "SECURITY_GATE",
            badge: isHold ? "HOLD" : "GATE",
            title: `${entry.truckNumber} (${entry.entryNumber})`,
            detail: `${entry.status.replace(/_/g, " ")} • waiting ${
              waitMin >= 60 ? `${Math.floor(waitMin / 60)}h ${waitMin % 60}m` : `${waitMin}m`
            }`,
            href: `/dashboard/gate/${entry.id}`,
          });
        }
      }

      // Normalize Inventory
      let inventory: DashboardOverview["inventory"] = null;
      if (inventoryData) {
        const [totalItems, candidates, pendingReceipts] = inventoryData;
        const lowList = candidates
          .filter((item) => item.currentStock <= item.minimumStock)
          .sort(
            (a, b) =>
              b.minimumStock - b.currentStock - (a.minimumStock - a.currentStock)
          );

        inventory = {
          totalItems,
          lowStockCount: lowList.length,
          pendingReceipts,
          topLowStock: lowList.slice(0, 3).map((item) => ({
            id: item.id,
            code: item.code,
            name: item.name,
            currentStock: round1(item.currentStock),
            minimumStock: round1(item.minimumStock),
            unit: item.uom?.abbreviation || "unit",
          })),
        };

        for (const low of inventory.topLowStock.slice(0, 2)) {
          alerts.push({
            id: `inv-low-${low.id}`,
            severity: low.currentStock <= 0 ? "CRITICAL" : "WARN",
            module: "INVENTORY",
            badge: "LOW STOCK",
            title: `${low.name} (${low.code})`,
            detail: `${low.currentStock} / min ${low.minimumStock} ${low.unit}`,
            href: "/dashboard/inventory/items",
          });
        }

        if (pendingReceipts > 0) {
          alerts.push({
            id: "inv-pending-grn",
            severity: "INFO",
            module: "INVENTORY",
            badge: "STORE GRN",
            title: `${pendingReceipts} Gate Receipt${pendingReceipts > 1 ? "s" : ""} Pending`,
            detail: "Unloaded vehicle stock awaiting actual store weighment",
            href: "/dashboard/inventory/gate-receipts",
          });
        }
      }

      // Normalize Production Stages
      const stages: StagePulseItem[] = [];
      let totalFabricAndExtrusionKg = 0;
      let totalBagsPcs = 0;
      let totalWasteKg = 0;
      let rpRecoveredKg = 0;

      if (showTape && tapeData) {
        const kg = round1(tapeData._sum.productionDoneKg || 0);
        const waste = round1(tapeData._sum.wasteKg || 0);
        const plan = round1(tapeData._sum.plannedProductionKg || 0);
        const pct = computeWastePct(waste, kg);
        totalFabricAndExtrusionKg += kg;
        totalWasteKg += waste;
        stages.push({
          key: "tape-plant",
          label: "Tape Plant",
          module: Module.TAPE_PLANT,
          href: "/dashboard/production/tape-plant?tab=post-production",
          primaryMetric: kg > 0 ? kg.toLocaleString("en-IN") : "0",
          primaryUnit: "kg",
          secondaryMetric: plan > 0 ? `Plan ${plan.toLocaleString("en-IN")} kg` : "No entries yet",
          wasteKg: waste,
          wastePct: pct,
          status:
            pct !== null && pct > WASTE_WARN_THRESHOLD_PCT
              ? "WARN"
              : kg > 0
                ? "ACTIVE"
                : "IDLE",
        });
      }

      if (showLoom && loomData) {
        const [sheet, cutting] = loomData;
        const cutKg = round1(cutting._sum.totalNettWtKg || 0);
        const sheetKg = round1(sheet._sum.totalLoomProductionKg || 0);
        const kg = cutKg > 0 ? cutKg : sheetKg;
        const meters = round1(sheet._sum.totalLoomProductionMeters || cutting._sum.totalMeters || 0);
        const waste = round1(sheet._sum.totalWastageKg || 0);
        const running = sheet._max.runningLoomsCount || 0;
        const pct = computeWastePct(waste, kg);
        totalFabricAndExtrusionKg += kg;
        totalWasteKg += waste;
        stages.push({
          key: "loom",
          label: "Circular Loom",
          module: Module.LOOM,
          href: "/dashboard/production/loom?tab=summary",
          primaryMetric: kg > 0 ? kg.toLocaleString("en-IN") : meters > 0 ? meters.toLocaleString("en-IN") : "0",
          primaryUnit: kg > 0 ? "kg" : "m",
          secondaryMetric:
            running > 0
              ? `${running} looms • ${cutting._sum.totalRollsCount || 0} rolls`
              : meters > 0
                ? `${meters.toLocaleString("en-IN")} m woven`
                : "No sheets yet",
          wasteKg: waste,
          wastePct: pct,
          status:
            pct !== null && pct > WASTE_WARN_THRESHOLD_PCT
              ? "WARN"
              : kg > 0 || meters > 0
                ? "ACTIVE"
                : "IDLE",
        });
      }

      if (showLam && lamData) {
        const [prod, wasteAgg] = lamData;
        const kg = round1(prod._sum.totalNetWtAfter || 0);
        const mtrs = round1(prod._sum.totalProductionMtrs || 0);
        const waste = round1(wasteAgg._sum.totalWastageKg || 0);
        const pct = computeWastePct(waste, kg);
        totalFabricAndExtrusionKg += kg;
        totalWasteKg += waste;
        stages.push({
          key: "lamination",
          label: "Lamination",
          module: Module.LAMINATION,
          href: "/dashboard/production/lamination/summary",
          primaryMetric: kg > 0 ? kg.toLocaleString("en-IN") : "0",
          primaryUnit: "kg",
          secondaryMetric: mtrs > 0 ? `${mtrs.toLocaleString("en-IN")} m coated` : "No reports yet",
          wasteKg: waste,
          wastePct: pct,
          status:
            pct !== null && pct > WASTE_WARN_THRESHOLD_PCT
              ? "WARN"
              : kg > 0
                ? "ACTIVE"
                : "IDLE",
        });
      }

      if (showPrint && printData) {
        const [prod, wasteAgg] = printData;
        const mtrs = round1(prod._sum.totalPrintMtrs || 0);
        const kg = round1(prod._sum.totalNetWt || 0);
        const rolls = prod._sum.totalRolls || 0;
        const waste = round1(wasteAgg._sum.totalWastageKg || 0);
        const pct = computeWastePct(waste, kg);
        totalWasteKg += waste;
        stages.push({
          key: "printing",
          label: "Printing",
          module: Module.PRINTING,
          href: "/dashboard/production/printing/summary",
          primaryMetric: mtrs > 0 ? mtrs.toLocaleString("en-IN") : "0",
          primaryUnit: "m",
          secondaryMetric:
            rolls > 0 ? `${rolls} rolls • ${kg.toLocaleString("en-IN")} kg` : "No reports yet",
          wasteKg: waste,
          wastePct: pct,
          status:
            pct !== null && pct > WASTE_WARN_THRESHOLD_PCT
              ? "WARN"
              : mtrs > 0 || rolls > 0
                ? "ACTIVE"
                : "IDLE",
        });
      }

      if (showValvomatic && valvoData) {
        const pcs = Math.round(valvoData._sum.totalProductionPcs || 0);
        const kg = round1(valvoData._sum.totalProductionKg || 0);
        const waste = round1(valvoData._sum.totalWastageKg || 0);
        const pct = computeWastePct(waste, kg);
        totalBagsPcs += pcs;
        totalWasteKg += waste;
        stages.push({
          key: "valvomatic",
          label: "Valvomatic",
          module: Module.VALVOMATIC,
          href: "/dashboard/production/valvomatic/summary",
          primaryMetric: pcs > 0 ? pcs.toLocaleString("en-IN") : "0",
          primaryUnit: "pcs",
          secondaryMetric: kg > 0 ? `${kg.toLocaleString("en-IN")} kg bags` : "No reports yet",
          wasteKg: waste,
          wastePct: pct,
          status:
            pct !== null && pct > WASTE_WARN_THRESHOLD_PCT
              ? "WARN"
              : pcs > 0
                ? "ACTIVE"
                : "IDLE",
        });
      }

      if (showConvertex && convertexData) {
        const pcs = Math.round(convertexData._sum.totalProductionPcs || 0);
        const kg = round1(convertexData._sum.totalProductionKg || 0);
        const waste = round1(convertexData._sum.totalWastageKg || 0);
        const pct = computeWastePct(waste, kg);
        totalBagsPcs += pcs;
        totalWasteKg += waste;
        stages.push({
          key: "convertex",
          label: "Convertex",
          module: Module.CONVERTEX,
          href: "/dashboard/production/convertex/summary",
          primaryMetric: pcs > 0 ? pcs.toLocaleString("en-IN") : "0",
          primaryUnit: "pcs",
          secondaryMetric: kg > 0 ? `${kg.toLocaleString("en-IN")} kg bags` : "No reports yet",
          wasteKg: waste,
          wastePct: pct,
          status:
            pct !== null && pct > WASTE_WARN_THRESHOLD_PCT
              ? "WARN"
              : pcs > 0
                ? "ACTIVE"
                : "IDLE",
        });
      }

      if (showRp && rpData) {
        const [rpProd, rpWaste] = rpData;
        const produced = round1(rpProd?.totalProductionOnDate || 0);
        const lumps = round1(rpProd?.totalLumpsOnDate || 0);
        const collected = round1(rpWaste?.grandTotalKg || 0);
        const pct = computeWastePct(lumps, produced + lumps);
        rpRecoveredKg = produced;
        stages.push({
          key: "recycling-plant",
          label: "Recycling (RP)",
          module: Module.RECYCLING_PLANT,
          href: "/dashboard/production/recycling-plant/production",
          primaryMetric: produced > 0 ? produced.toLocaleString("en-IN") : "0",
          primaryUnit: "kg",
          secondaryMetric:
            collected > 0 ? `${collected.toLocaleString("en-IN")} kg scrap in` : "No reports yet",
          wasteKg: lumps,
          wastePct: pct,
          status: produced > 0 || collected > 0 ? "ACTIVE" : "IDLE",
        });
      }

      for (const st of stages) {
        if (st.status === "WARN" && st.wastePct !== null) {
          alerts.push({
            id: `prod-waste-${st.key}`,
            severity: "WARN",
            module: st.module,
            badge: "WASTE",
            title: `${st.label} wastage at ${st.wastePct}%`,
            detail: `${st.wasteKg} kg scrap exceeds ${WASTE_WARN_THRESHOLD_PCT}% threshold`,
            href: st.href,
          });
        }
      }

      const production: DashboardOverview["production"] = showProduction
        ? {
            activeStagesCount: stages.filter((s) => s.status !== "IDLE").length,
            totalVisibleStages: stages.length,
            totalFabricAndExtrusionKg: round1(totalFabricAndExtrusionKg),
            totalBagsPcs,
            totalWasteKg: round1(totalWasteKg),
            avgWastePct: computeWastePct(totalWasteKg, totalFabricAndExtrusionKg),
            rpRecoveredKg,
            stages,
          }
        : null;

      // Normalize HR & Biometrics
      let hr: DashboardOverview["hr"] = null;
      if (hrData) {
        const [statusGroups, lateCount, missPunchCount, devices, failedCommandsToday] = hrData;
        const map = new Map<string, number>();
        for (const g of statusGroups) {
          map.set(g.status, g._count._all);
        }
        const presentCount =
          (map.get("PRESENT") || 0) +
          (map.get("LATE") || 0) +
          (map.get("HALF_DAY") || 0) +
          (map.get("ON_DUTY") || 0);
        const absentCount = map.get("ABSENT") || 0;
        const totalMarked = statusGroups.reduce((sum, g) => sum + g._count._all, 0);
        const devicesOnline = devices.filter((d) => d.status === "ONLINE").length;
        const lastLogDates = devices
          .map((d) => d.lastLogAt)
          .filter((d): d is Date => Boolean(d))
          .sort((a, b) => b.getTime() - a.getTime());

        hr = {
          presentCount,
          lateCount,
          absentCount,
          missPunchCount,
          totalMarked,
          devicesOnline,
          devicesTotal: devices.length,
          failedCommandsToday,
          lastPunchAt: lastLogDates[0] ? lastLogDates[0].toISOString() : null,
        };

        if (devices.length > 0 && devicesOnline < devices.length) {
          const offline = devices.length - devicesOnline;
          alerts.push({
            id: "hr-device-offline",
            severity: "CRITICAL",
            module: "HR",
            badge: "BIOMETRIC",
            title: `${offline} Biometric Terminal${offline > 1 ? "s" : ""} Offline`,
            detail: `${devicesOnline}/${devices.length} terminals reporting ONLINE`,
            href: "/dashboard/hr?tab=devices",
          });
        }
        if (failedCommandsToday > 0) {
          alerts.push({
            id: "hr-cmd-failed",
            severity: "WARN",
            module: "HR",
            badge: "SYNC CMD",
            title: `${failedCommandsToday} Failed Biometric Command${failedCommandsToday > 1 ? "s" : ""}`,
            detail: "Check TimeWatch worker queue on ANKUR",
            href: "/dashboard/hr?tab=devices",
          });
        }
        if (missPunchCount > 0 && scope === "yesterday") {
          alerts.push({
            id: "hr-misspunch",
            severity: "INFO",
            module: "HR",
            badge: "HR PUNCH",
            title: `${missPunchCount} Open Miss-Punch${missPunchCount > 1 ? "es" : ""}`,
            detail: "Employees missing OUT punch on yesterday's roster",
            href: "/dashboard/hr",
          });
        }
      }

      // Normalize Document Control & Audit Logs
      let documents: DashboardOverview["documents"] = null;
      const recentFeed: RecentFeedItem[] = [];

      if (docsData) {
        const [channels, retractedToday, recentDocs] = docsData;
        let printCount = 0;
        let whatsappCount = 0;
        for (const c of channels) {
          if (c.channel === "PDF_DOWNLOAD" || c.channel === "WHATSAPP_PDF") whatsappCount += c._count._all;
          else printCount += c._count._all;
        }
        const docFeed: RecentFeedItem[] = recentDocs.map((doc) => ({
          id: doc.id,
          kind: "DOC",
          title: `${doc.docRef} • ${doc.title}`,
          subtitle: `${doc.issuedByName || "System"} • ${doc.sourceModule.replace(/_/g, " ")}`,
          badge:
            doc.status === "RETRACTED"
              ? "RETRACTED"
              : doc.channel === "PDF_DOWNLOAD" || doc.channel === "WHATSAPP_PDF"
              ? "PDF"
              : "PRINT",
          timestamp: doc.issuedAt.toISOString(),
          href: `/dashboard/documents?ref=${encodeURIComponent(doc.docRef)}`,
        }));
        documents = {
          issuedToday: printCount + whatsappCount,
          printCount,
          whatsappCount,
          retractedToday,
          recentDocs: docFeed,
        };
        recentFeed.push(...docFeed);
      }

      if (logsData) {
        for (const log of logsData) {
          recentFeed.push({
            id: log.id,
            kind: "LOG",
            title: log.action.replace(/_/g, " "),
            subtitle: `${log.module} • ${log.severity}`,
            badge: log.severity,
            timestamp: log.timestamp.toISOString(),
            href: "/dashboard/settings/logs",
          });
        }
      }

      recentFeed.sort(
        (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      );

      const severityRank: Record<DashboardAlertItem["severity"], number> = {
        CRITICAL: 0,
        WARN: 1,
        INFO: 2,
      };
      alerts.sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);

      return {
        scope,
        dateKey,
        generatedAt: new Date().toISOString(),
        visibleSections: {
          gate: showGate,
          inventory: showInventory,
          production: showProduction,
          hr: showHr,
          documents: showDocs,
          audit: showAudit,
        },
        gate,
        inventory,
        production,
        hr,
        documents,
        recentLogs: recentFeed.slice(0, 6),
        alerts: alerts.slice(0, 6),
      };
    });
  }
}
