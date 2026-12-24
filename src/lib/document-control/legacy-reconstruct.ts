import { db } from "@/lib/db";
import { GateService } from "@/services/gate.service";
import { generateTransportSlipHtml, GatePrintEntry } from "@/lib/gate/print-transport-slip";
import { traceRollByNumber } from "@/lib/production/roll-trace";
import { generateRollTraceHtml } from "@/lib/production/print-roll-trace";
import { generateLaminationReportHtml } from "@/lib/lamination/print-lamination-report";
import { generateRawMaterialReportHtml } from "@/lib/lamination/print-raw-material-report";
import { generateWastageReportHtml } from "@/lib/lamination/print-wastage-report";
import { generateLoomChangeoverHtml } from "@/lib/loom/print-loom-changeover";
import type { LaminationProductionReportData } from "@/lib/lamination/lamination-types";
import type { LaminationRawMaterialReportData } from "@/lib/lamination/lamination-raw-material-types";
import type { LaminationWastageReportData } from "@/lib/lamination/lamination-wastage-types";
import type { LoomChangeoverLogItem } from "@/app/api/production/loom/changeover/route";

export interface LegacyIssuedDocMetadata {
  docRef: string;
  baseRef: string;
  sourceModule: string;
  docType: string;
  businessDate?: string | null;
  shiftName?: string | null;
  machineNo?: string | null;
  referenceTag?: string | null;
  sourceEntityId?: string | null;
  summarySnapshot?: unknown;
}

function asSnapshotObj(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null;
}

async function reconstructGateTransportSlip(
  doc: LegacyIssuedDocMetadata
): Promise<string | null> {
  const candidates = [
    doc.sourceEntityId,
    doc.referenceTag,
    doc.baseRef.replace(/^GATE-/i, ""),
  ].filter((v): v is string => Boolean(v && v.trim()));

  for (const idOrNumber of candidates) {
    const entry = await GateService.getGateEntry(idOrNumber);
    if (entry) {
      return generateTransportSlipHtml(entry as unknown as GatePrintEntry);
    }
  }
  return null;
}

async function reconstructRollTraceTraveler(
  doc: LegacyIssuedDocMetadata
): Promise<string | null> {
  const rollNumber = (doc.referenceTag || doc.baseRef.replace(/^TRC-/i, "")).trim();
  if (!rollNumber) return null;

  const trace = await traceRollByNumber(rollNumber);
  if (
    !trace ||
    (!trace.stages.loom &&
      !trace.stages.lamination &&
      !trace.stages.printing &&
      !trace.stages.conversion)
  ) {
    return null;
  }

  return generateRollTraceHtml(trace);
}

async function reconstructLaminationProduction(
  doc: LegacyIssuedDocMetadata
): Promise<string | null> {
  const repo = db.laminationProductionReport;
  if (!repo?.findFirst) return null;

  const where = doc.sourceEntityId
    ? { id: doc.sourceEntityId }
    : doc.businessDate
    ? {
        date: doc.businessDate,
        ...(doc.shiftName
          ? { shiftName: { equals: doc.shiftName, mode: "insensitive" as const } }
          : {}),
      }
    : null;

  if (!where) return null;

  const report = await repo.findFirst({
    where,
    include: { entries: { orderBy: { sequence: "asc" } } },
  });
  if (!report) return null;

  const mapped: LaminationProductionReportData = {
    id: report.id,
    date: report.date,
    shiftName: report.shiftName,
    operatorName: report.operatorName ?? undefined,
    operatorId: report.operatorId ?? undefined,
    helperCount: report.helperCount,
    supervisorName: report.supervisorName ?? undefined,
    status: report.status as LaminationProductionReportData["status"],
    remarks: report.remarks ?? undefined,
    breakdownMinutes: report.breakdownMinutes ?? 0,
    breakdownReason: report.breakdownReason ?? undefined,
    totalRollMtrs: report.totalRollMtrs ?? 0,
    totalNetWtBefore: report.totalNetWtBefore ?? 0,
    avgWtBefore: report.avgWtBefore ?? 0,
    totalProductionMtrs: report.totalProductionMtrs ?? 0,
    totalNetWtAfter: report.totalNetWtAfter ?? 0,
    totalWeightDiffKg: report.totalWeightDiffKg ?? 0,
    avgWtAfter: report.avgWtAfter ?? 0,
    avgCoating: report.avgCoating ?? 0,
    entries: report.entries.map((e) => ({
      id: e.id,
      sequence: e.sequence,
      quality: e.quality,
      size: e.size ?? undefined,
      loomNumber: e.loomNumber,
      rollNumber: e.rollNumber,
      rollMeter: e.rollMeter,
      netWeightBefore: e.netWeightBefore,
      avgWeightBefore: e.avgWeightBefore,
      productionMeter: e.productionMeter,
      netWeightAfter: e.netWeightAfter,
      weightDiffKg: e.weightDiffKg ?? 0,
      avgWeightAfter: e.avgWeightAfter,
      coating: e.coating,
      remarks: e.remarks ?? undefined,
      loomRollCuttingEntryId: e.loomRollCuttingEntryId ?? undefined,
    })),
    createdAt: report.createdAt.toISOString(),
    updatedAt: report.updatedAt.toISOString(),
  };

  return generateLaminationReportHtml(mapped);
}

async function reconstructLaminationRawMaterial(
  doc: LegacyIssuedDocMetadata
): Promise<string | null> {
  const repo = db.laminationRawMaterialReport;
  if (!repo?.findFirst) return null;

  const where = doc.sourceEntityId
    ? { id: doc.sourceEntityId }
    : doc.businessDate
    ? {
        date: doc.businessDate,
        ...(doc.shiftName
          ? { shiftName: { equals: doc.shiftName, mode: "insensitive" as const } }
          : {}),
      }
    : null;

  if (!where) return null;

  const report = await repo.findFirst({
    where,
    include: { entries: { orderBy: { sequence: "asc" } } },
  });
  if (!report) return null;

  const mapped: LaminationRawMaterialReportData = {
    id: report.id,
    date: report.date,
    shiftName: report.shiftName,
    materialType: (report.materialType === "PATCH" ? "PATCH" : "BODY"),
    operatorName: report.operatorName,
    supervisorName: report.supervisorName,
    manualTotalKg: report.manualTotalKg,
    machineTotalKg: report.machineTotalKg,
    diffTotalKg: report.diffTotalKg,
    status: report.status as LaminationRawMaterialReportData["status"],
    remarks: report.remarks,
    entries: report.entries.map((e) => ({
      id: e.id,
      rawMaterialId: e.rawMaterialId,
      materialName: e.materialName,
      percentage: e.percentage,
      manualKg: e.manualKg,
      machineKg: e.machineKg,
      diffKg: e.diffKg,
      sequence: e.sequence,
      remarks: e.remarks,
    })),
    createdAt: report.createdAt.toISOString(),
    updatedAt: report.updatedAt.toISOString(),
  };

  return generateRawMaterialReportHtml(mapped);
}

async function reconstructLaminationWastage(
  doc: LegacyIssuedDocMetadata
): Promise<string | null> {
  const repo = db.laminationWastageReport;
  if (!repo?.findFirst) return null;

  const where = doc.sourceEntityId
    ? { id: doc.sourceEntityId }
    : doc.businessDate
    ? {
        date: doc.businessDate,
        ...(doc.shiftName
          ? { shiftName: { equals: doc.shiftName, mode: "insensitive" as const } }
          : {}),
      }
    : null;

  if (!where) return null;

  const report = await repo.findFirst({ where });
  if (!report) return null;

  const mapped: LaminationWastageReportData = {
    id: report.id,
    date: report.date,
    shiftName: report.shiftName,
    operatorName: report.operatorName,
    operatorId: report.operatorId,
    contractorName: report.contractorName,
    contractorId: report.contractorId,
    supervisorName: report.supervisorName,
    rawMaterialUsedKg: report.rawMaterialUsedKg,
    lumpsWastageKg: report.lumpsWastageKg,
    lumpsWastagePct: report.lumpsWastagePct,
    fabricNetWeightKg: report.fabricNetWeightKg,
    fabricWastageKg: report.fabricWastageKg,
    fabricWastagePct: report.fabricWastagePct,
    totalBaseKg: report.totalBaseKg,
    totalWastageKg: report.totalWastageKg,
    totalWastagePct: report.totalWastagePct,
    status: report.status as LaminationWastageReportData["status"],
    remarks: report.remarks,
    createdAt: report.createdAt.toISOString(),
    updatedAt: report.updatedAt.toISOString(),
  };

  return generateWastageReportHtml(mapped);
}

async function reconstructLoomChangeover(
  doc: LegacyIssuedDocMetadata
): Promise<string | null> {
  const repo = db.loomReadingEntry;
  if (!repo?.findMany) return null;

  const snapshot = asSnapshotObj(doc.summarySnapshot);
  const rawFilterDate =
    typeof snapshot?.filterDate === "string" ? snapshot.filterDate : doc.businessDate || "";
  const filterDate = rawFilterDate === "All" ? "" : rawFilterDate;

  const rawFilterShift =
    typeof snapshot?.filterShift === "string" ? snapshot.filterShift : doc.shiftName || "";
  const filterShift =
    rawFilterShift === "ALL" || rawFilterShift === "All Shifts" ? "" : rawFilterShift;

  const sheetEvents = await repo.findMany({
    where: {
      OR: [
        { breakdownReason: { not: null } },
        { breakdownMinutes: { gt: 0 } },
        { changeoverTargetQuality: { not: null } },
        { status: { equals: "CHANGEOVER", mode: "insensitive" } },
      ],
    },
    include: {
      sheet: {
        select: {
          id: true,
          date: true,
          shiftName: true,
          preparedBy: true,
        },
      },
    },
    orderBy: [{ sheet: { date: "desc" } }, { loomNumber: "asc" }],
  });

  if (!Array.isArray(sheetEvents) || sheetEvents.length === 0) return null;

  const changeoverLogsRaw: LoomChangeoverLogItem[] = [];
  const breakdownLogsRaw: LoomChangeoverLogItem[] = [];

  for (const e of sheetEvents) {
    const reason = (e.breakdownReason || "").trim();
    const targetQ = (e.changeoverTargetQuality || "").trim();
    const mins = Number(e.breakdownMinutes) || 0;
    const isChangeover =
      reason.toLowerCase() === "change over" ||
      e.status?.toUpperCase() === "CHANGEOVER" ||
      Boolean(targetQ);

    if (isChangeover && Boolean(targetQ)) {
      changeoverLogsRaw.push({
        id: `co_${e.id}`,
        eventType: "CHANGEOVER",
        source: "READING_SHEET",
        date: e.sheet?.date || "—",
        shiftName: e.sheet?.shiftName || "—",
        loomNumber: e.loomNumber,
        operatorName: e.operatorName || "—",
        fromQuality: e.qualityType || "Unassigned",
        toQuality: targetQ,
        breakdownReason: reason || "Change Over",
        downtimeMinutes: mins,
        status: "COMPLETED",
        remarks: e.remarks || "",
        loggedBy: e.sheet?.preparedBy || "Loom Operator",
        createdAt: e.createdAt.toISOString(),
      });
    }

    if (Boolean(reason) || mins > 0) {
      breakdownLogsRaw.push({
        id: `bd_${e.id}`,
        eventType: isChangeover ? "CHANGEOVER" : "BREAKDOWN",
        source: "READING_SHEET",
        date: e.sheet?.date || "—",
        shiftName: e.sheet?.shiftName || "—",
        loomNumber: e.loomNumber,
        operatorName: e.operatorName || "—",
        fromQuality: e.qualityType || "Unassigned",
        toQuality: targetQ || "—",
        breakdownReason: reason || (mins > 0 ? "Downtime Recorded" : "Breakdown"),
        downtimeMinutes: mins,
        status: isChangeover && targetQ ? "COMPLETED" : "LOGGED",
        remarks: e.remarks || "",
        loggedBy: e.sheet?.preparedBy || "Loom Operator",
        createdAt: e.createdAt.toISOString(),
      });
    }
  }

  const filterList = (items: LoomChangeoverLogItem[]) => {
    let out = items;
    if (filterDate) out = out.filter((item) => item.date === filterDate);
    if (filterShift) {
      out = out.filter((item) =>
        item.shiftName.toLowerCase().includes(filterShift.toLowerCase())
      );
    }
    return out.sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      if (a.shiftName !== b.shiftName) return a.shiftName.localeCompare(b.shiftName);
      return a.loomNumber - b.loomNumber;
    });
  };

  const logs = filterList(changeoverLogsRaw);
  const breakdownLogs = filterList(breakdownLogsRaw);
  const totalChangeoverDowntime = logs.reduce((acc, l) => acc + (l.downtimeMinutes || 0), 0);
  const totalBreakdownDowntime = breakdownLogs.reduce(
    (acc, l) => acc + (l.downtimeMinutes || 0),
    0
  );

  return generateLoomChangeoverHtml({
    logs,
    breakdownLogs,
    kpis: {
      totalLogs: logs.length,
      breakdownCount: breakdownLogs.length,
      totalDowntimeMinutes: totalChangeoverDowntime,
      totalBreakdownMinutes: totalBreakdownDowntime,
      totalDowntimeHours: Math.round((totalBreakdownDowntime / 60) * 10) / 10,
      avgDowntimeMinutes:
        logs.length > 0 ? Math.round((totalChangeoverDowntime / logs.length) * 10) / 10 : 0,
      uniqueLoomsCount: new Set(logs.map((l) => l.loomNumber)).size,
    },
    filterDate: filterDate || undefined,
    filterShift: filterShift || undefined,
  });
}

/**
 * Reconstructs actual printable document HTML from live source module records
 * for legacy IssuedDocument rows created before `documentHtmlGz` persistence was added.
 */
export async function reconstructLegacyDocumentHtml(
  doc: LegacyIssuedDocMetadata
): Promise<string | null> {
  try {
    const key = `${doc.sourceModule.toUpperCase()}:${doc.docType.toUpperCase()}`;
    switch (key) {
      case "SECURITY_GATE:GATE_TRANSPORT_SLIP":
        return await reconstructGateTransportSlip(doc);
      case "PRODUCTION:ROLL_TRACE_TRAVELER":
        return await reconstructRollTraceTraveler(doc);
      case "LAMINATION:DAILY_PRODUCTION":
        return await reconstructLaminationProduction(doc);
      case "LAMINATION:RAW_MATERIAL_REPORT":
        return await reconstructLaminationRawMaterial(doc);
      case "LAMINATION:WASTAGE_REPORT":
        return await reconstructLaminationWastage(doc);
      case "LOOM:LOOM_CHANGEOVER":
        return await reconstructLoomChangeover(doc);
      default:
        return null;
    }
  } catch (err) {
    console.warn(`[DocumentControl] Legacy reconstruction skipped for ${doc.docRef}:`, err);
    return null;
  }
}
