import { GateEntryStatus, IssuedDocumentStatus, Module } from "@/generated/prisma";
import { db } from "@/lib/db";
import cache from "@/lib/cache";
import { hasModulePermission, PermissionRecord } from "@/lib/rbac-modules";
import {
  ApprovalUserContext,
  ProductionApprovalsService,
} from "@/services/production-approvals.service";

export interface NotificationBellItem {
  id: string;
  severity: "CRITICAL" | "WARN" | "INFO";
  module: string;
  title: string;
  detail: string;
  count: number;
  href: string;
}

export interface NotificationsSummary {
  totalCount: number;
  criticalCount: number;
  generatedAt: string;
  items: NotificationBellItem[];
}

const CACHE_TTL_SECONDS = 20;

export class NotificationsService {
  static async getSummary(
    ctx: ApprovalUserContext,
    forceRefresh = false
  ): Promise<NotificationsSummary> {
    const canRead = (mod: Module | Module[]) =>
      ctx.isSuperAdmin || hasModulePermission(ctx.permissions, mod, "canRead");

    const showGate = canRead(Module.SECURITY_GATE);
    const showInventory = canRead(Module.INVENTORY);
    const showDocuments = canRead(Module.DOCUMENT_CONTROL);
    const showHr = canRead(Module.HR);
    const showSettings = canRead(Module.SETTINGS);
    const showProduction =
      ctx.isSuperAdmin ||
      canRead([
        Module.PRODUCTION,
        Module.TAPE_PLANT,
        Module.LOOM,
        Module.LAMINATION,
        Module.PRINTING,
        Module.CONVERTEX,
        Module.VALVOMATIC,
        Module.RECYCLING_PLANT,
      ]);

    const fp = ctx.isSuperAdmin
      ? "SUPER"
      : `${Number(showGate)}${Number(showInventory)}${Number(showDocuments)}${Number(showHr)}${Number(showSettings)}:${ctx.permissions
          .filter((p) => p.canRead)
          .map((p) => p.module)
          .sort()
          .join(",")}`;

    const cacheKey = `notifications:${fp}`;
    if (forceRefresh) {
      await cache.del(cacheKey);
    }

    return cache.remember<NotificationsSummary>(
      cacheKey,
      CACHE_TTL_SECONDS,
      async () => {
        const since7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
        const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

        const [
          gateHoldRes,
          gateVerifyRes,
          pendingGrnRes,
          lowStockItemsRes,
          pendingApprovalsRes,
          retractedDocsRes,
          hrDevicesRes,
          hrFailedCmdRes,
          failedJobsRes,
        ] = await Promise.allSettled([
          showGate
            ? db.gateEntry.count({ where: { status: GateEntryStatus.ON_HOLD } })
            : Promise.resolve(0),
          showGate
            ? db.gateEntry.count({
                where: { status: GateEntryStatus.DOCUMENT_VERIFICATION },
              })
            : Promise.resolve(0),
          showInventory
            ? db.gateEntry.count({
                where: {
                  status: { in: ["UNLOADING", "COMPLETED", "GATE_OUT"] },
                  stockDetails: { some: { actualQuantity: null } },
                },
              })
            : Promise.resolve(0),
          showInventory
            ? db.inventoryItem.findMany({
                where: { isActive: true, minimumStock: { gt: 0 } },
                select: { currentStock: true, minimumStock: true },
              })
            : Promise.resolve([]),
          showProduction
            ? ProductionApprovalsService.countSubmitted(ctx)
            : Promise.resolve(0),
          showDocuments
            ? db.issuedDocument.count({
                where: {
                  status: IssuedDocumentStatus.RETRACTED,
                  retractedAt: { gte: since7d },
                },
              })
            : Promise.resolve(0),
          showHr
            ? db.biometricDevice.findMany({
                where: { isActive: true },
                select: { status: true },
              })
            : Promise.resolve([]),
          showHr
            ? db.biometricCommand.count({
                where: { status: "FAILED", createdAt: { gte: since24h } },
              })
            : Promise.resolve(0),
          showSettings
            ? db.backgroundJobRecord.count({
                where: { status: "FAILED", createdAt: { gte: since24h } },
              })
            : Promise.resolve(0),
        ]);

        const items: NotificationBellItem[] = [];

        const gateHold =
          gateHoldRes.status === "fulfilled" ? gateHoldRes.value : 0;
        const gateVerify =
          gateVerifyRes.status === "fulfilled" ? gateVerifyRes.value : 0;
        if (gateHold > 0) {
          items.push({
            id: "gate-on-hold",
            severity: "CRITICAL",
            module: "Gate",
            title: `${gateHold} truck${gateHold === 1 ? "" : "s"} ON HOLD at gate`,
            detail: "Requires immediate security or supervisor clearance",
            count: gateHold,
            href: "/dashboard/gate",
          });
        }
        if (gateVerify > 0) {
          items.push({
            id: "gate-verify",
            severity: "WARN",
            module: "Gate",
            title: `${gateVerify} truck${gateVerify === 1 ? "" : "s"} awaiting verification`,
            detail: "Pending document check before yard entry",
            count: gateVerify,
            href: "/dashboard/gate",
          });
        }

        const pendingGrn =
          pendingGrnRes.status === "fulfilled" ? pendingGrnRes.value : 0;
        if (pendingGrn > 0) {
          items.push({
            id: "inventory-grn",
            severity: "WARN",
            module: "Inventory",
            title: `${pendingGrn} gate receipt${pendingGrn === 1 ? "" : "s"} pending store commit`,
            detail: "Verify actual weights and post to stock ledger",
            count: pendingGrn,
            href: "/dashboard/inventory/gate-receipts",
          });
        }

        const lowStockCount =
          lowStockItemsRes.status === "fulfilled"
            ? lowStockItemsRes.value.filter(
                (i) => i.currentStock <= i.minimumStock
              ).length
            : 0;
        if (lowStockCount > 0) {
          items.push({
            id: "inventory-low-stock",
            severity: "WARN",
            module: "Inventory",
            title: `${lowStockCount} SKU${lowStockCount === 1 ? "" : "s"} at or below min stock`,
            detail: "Review reorder thresholds in inventory master",
            count: lowStockCount,
            href: "/dashboard/inventory/items",
          });
        }

        const pendingApprovals =
          pendingApprovalsRes.status === "fulfilled"
            ? pendingApprovalsRes.value
            : 0;
        if (pendingApprovals > 0) {
          items.push({
            id: "production-approvals",
            severity: "WARN",
            module: "Production",
            title: `${pendingApprovals} shift report${pendingApprovals === 1 ? "" : "s"} awaiting approval`,
            detail: "Submitted across your permitted production lines",
            count: pendingApprovals,
            href: "/dashboard/production/approvals",
          });
        }

        const retractedDocs =
          retractedDocsRes.status === "fulfilled" ? retractedDocsRes.value : 0;
        if (retractedDocs > 0) {
          items.push({
            id: "docs-retracted",
            severity: "INFO",
            module: "Docs",
            title: `${retractedDocs} retracted document${retractedDocs === 1 ? "" : "s"} (7d)`,
            detail: "Check superseded or cancelled slips in Document Control",
            count: retractedDocs,
            href: "/dashboard/documents",
          });
        }

        const devices =
          hrDevicesRes.status === "fulfilled" ? hrDevicesRes.value : [];
        const offlineDevices = devices.filter(
          (d) => d.status?.toUpperCase() !== "ONLINE"
        ).length;
        const hrFailedCmd =
          hrFailedCmdRes.status === "fulfilled" ? hrFailedCmdRes.value : 0;
        if (devices.length > 0 && (offlineDevices > 0 || hrFailedCmd > 0)) {
          items.push({
            id: "hr-biometrics",
            severity: offlineDevices === devices.length ? "CRITICAL" : "WARN",
            module: "HR",
            title:
              offlineDevices > 0
                ? `${offlineDevices}/${devices.length} biometric terminal${offlineDevices === 1 ? "" : "s"} offline`
                : `${hrFailedCmd} failed biometric sync command${hrFailedCmd === 1 ? "" : "s"} (24h)`,
            detail: "Inspect TimeWatch device connectivity",
            count: offlineDevices > 0 ? offlineDevices : hrFailedCmd,
            href: "/dashboard/hr",
          });
        }

        const failedJobs =
          failedJobsRes.status === "fulfilled" ? failedJobsRes.value : 0;
        if (failedJobs > 0) {
          items.push({
            id: "settings-failed-jobs",
            severity: "WARN",
            module: "System",
            title: `${failedJobs} failed background export job${failedJobs === 1 ? "" : "s"} (24h)`,
            detail: "Open System Health to review error details",
            count: failedJobs,
            href: "/dashboard/settings/system",
          });
        }

        const totalCount = items.reduce((sum, item) => sum + item.count, 0);
        const criticalCount = items
          .filter((i) => i.severity === "CRITICAL")
          .reduce((sum, item) => sum + item.count, 0);

        return {
          totalCount,
          criticalCount,
          generatedAt: new Date().toISOString(),
          items,
        };
      }
    );
  }
}
