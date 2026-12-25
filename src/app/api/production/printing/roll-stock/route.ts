import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requirePrintingApiPermission } from "@/lib/printing/permissions";
import {
  computePrintedRollStockSummary,
  PrintedRollStockItem,
  PrintedStockOrigin,
} from "@/lib/printing/printed-roll-stock-types";
import {
  loadQualityPartyCatalog,
  resolveRollQualityAndParties,
} from "@/lib/production/roll-quality-enrichment";
import { normalizeRollNumberKey } from "@/lib/lamination/roll-stock-sync";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: NextRequest) {
  const authResult = await requirePrintingApiPermission("canRead");
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  const { searchParams } = new URL(request.url);
  const search = (searchParams.get("search") || "").trim().toLowerCase();
  const quality = (searchParams.get("quality") || "ALL").trim();
  const shiftName = (searchParams.get("shiftName") || "ALL").trim();
  const machineNo = (searchParams.get("machineNo") || "ALL").trim();
  const companyName = (searchParams.get("companyName") || "ALL").trim();
  const stockTypeFilter = (searchParams.get("stockType") || "ALL").trim().toUpperCase();
  const dateFrom = searchParams.get("dateFrom") || "";
  const dateTo = searchParams.get("dateTo") || "";
  const singleDate = searchParams.get("date") || "";

  try {
    const whereCondition: any = {
      rollNumber: { not: "" },
    };

    if (singleDate) {
      whereCondition.report = { date: singleDate };
    } else if (dateFrom || dateTo) {
      whereCondition.report = {
        date: {
          ...(dateFrom ? { gte: dateFrom } : {}),
          ...(dateTo ? { lte: dateTo } : {}),
        },
      };
    }

    if (shiftName && shiftName !== "ALL") {
      if (!whereCondition.report) whereCondition.report = {};
      whereCondition.report.shiftName = { contains: shiftName, mode: "insensitive" };
    }

    if (machineNo && machineNo !== "ALL") {
      if (!whereCondition.report) whereCondition.report = {};
      whereCondition.report.machineNo = machineNo;
    }

    if (companyName && companyName !== "ALL") {
      whereCondition.companyName = { equals: companyName, mode: "insensitive" };
    }

    const [entries, lamEntries, shifts, catalog] = await Promise.all([
      db.printingDailyReportEntry.findMany({
        where: whereCondition,
        include: {
          report: {
            select: {
              id: true,
              date: true,
              shiftName: true,
              machineNo: true,
              operatorName: true,
              supervisorName: true,
              status: true,
            },
          },
        },
        orderBy: [{ report: { date: "desc" } }, { createdAt: "desc" }, { sequence: "asc" }],
        take: 1000,
      }),
      db.laminationProductionEntry.findMany({
        where: { rollNumber: { not: "" } },
        select: { rollNumber: true, coating: true },
      }),
      db.shift.findMany({
        where: { isActive: true },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      loadQualityPartyCatalog(),
    ]);

    const lamRollCoatingMap = new Map<string, number>();
    for (const le of lamEntries) {
      const key = normalizeRollNumberKey(le.rollNumber);
      if (key && !lamRollCoatingMap.has(key)) {
        lamRollCoatingMap.set(key, Number(le.coating) || 0);
      }
    }

    const allMappedRolls: PrintedRollStockItem[] = entries.map((e) => {
      const normRoll = normalizeRollNumberKey(e.rollNumber);
      const isLam = lamRollCoatingMap.has(normRoll);
      const stockType: PrintedStockOrigin = isLam ? "LAM" : "UNLAM";
      const resolved = resolveRollQualityAndParties(e.quality, catalog);
      const prodMtr = Number(e.productionMeter) || 0;
      const printMtr = Number(e.printMeter) || 0;
      const netWt = Number(e.netWeight) || 0;
      const avgGsm =
        prodMtr > 0 && netWt > 0
          ? Math.round(((netWt * 1000) / prodMtr) * 10) / 10
          : Number(e.avgWeight) || 0;

      const comp = (e.companyName || "").trim();
      const unit = (e.unitName || "").trim();
      const partyDisplayName = comp ? (unit ? `${comp} - ${unit}` : comp) : "—";

      return {
        id: e.id,
        sequence: e.sequence,
        rollNumber: e.rollNumber.trim(),
        loomNumber: (e.loomNumber || "").trim() || "—",
        companyName: comp || "—",
        unitName: unit || "—",
        partyDisplayName,
        grade: (e.grade || "").trim() || "—",
        drumSize: (e.drumSize || "").trim() || "—",
        quality: resolved.canonicalQuality,
        qualityId: resolved.qualityId,
        stockType,
        productionMeter: prodMtr,
        printMeter: printMtr,
        varianceMeter: Math.round((printMtr - prodMtr) * 100) / 100,
        netWeightKg: netWt,
        avgWeightGsm: avgGsm,
        coatingGsm: isLam ? lamRollCoatingMap.get(normRoll) ?? null : null,
        date: e.report?.date || e.createdAt.toISOString().slice(0, 10),
        shiftName: e.report?.shiftName || "Day Shift",
        machineNo: e.report?.machineNo || "Machine-1",
        operatorName: e.report?.operatorName || "",
        supervisorName: e.report?.supervisorName || "",
        reportId: e.reportId,
        status: e.report?.status || "DRAFT",
        remarks: (e.remarks || "").trim(),
        createdAt: e.createdAt.toISOString(),
      };
    });

    const filteredRolls = allMappedRolls.filter((r) => {
      if (stockTypeFilter === "LAM" && r.stockType !== "LAM") return false;
      if (stockTypeFilter === "UNLAM" && r.stockType !== "UNLAM") return false;
      if (quality && quality !== "ALL") {
        if (
          r.quality.toUpperCase() !== quality.toUpperCase() &&
          (r.qualityId || "").toUpperCase() !== quality.toUpperCase()
        ) {
          return false;
        }
      }
      if (search) {
        const hay = [
          r.rollNumber,
          r.loomNumber,
          r.quality,
          r.qualityId || "",
          r.companyName,
          r.unitName,
          r.grade,
          r.stockType,
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const summary = computePrintedRollStockSummary(filteredRolls);

    const availableQualities = Array.from(
      new Set(allMappedRolls.map((r) => r.quality).filter(Boolean))
    )
      .sort((a, b) => a.localeCompare(b))
      .map((code) => ({ code }));

    const availableCompanies = Array.from(
      new Set(allMappedRolls.map((r) => r.companyName).filter((c) => c && c !== "—"))
    ).sort((a, b) => a.localeCompare(b));

    return NextResponse.json({
      success: true,
      rolls: filteredRolls,
      summary,
      availableQualities,
      availableShifts: shifts,
      availableCompanies,
      availableMachines: ["Machine-1", "Machine-2"],
    });
  } catch (error: any) {
    console.error("GET /api/production/printing/roll-stock error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to fetch Printed Roll Stock" },
      { status: 500 }
    );
  }
}
