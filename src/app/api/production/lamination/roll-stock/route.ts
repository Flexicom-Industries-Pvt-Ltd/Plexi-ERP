import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireLaminationApiPermission } from "@/lib/lamination/permissions";
import {
  computeLamRollStockSummary,
  LamRollStockItem,
} from "@/lib/lamination/lam-roll-stock-types";
import {
  getRollsConsumedByPrinting,
  isRollConsumedByPrinting,
  parseLoomNumberFromSearch,
  parseSafeLoomNumberFilter,
} from "@/lib/lamination/roll-stock-sync";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: NextRequest) {
  const authResult = await requireLaminationApiPermission("canRead");
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  const { searchParams } = new URL(request.url);
  const search = (searchParams.get("search") || "").trim().toLowerCase();
  const quality = (searchParams.get("quality") || "ALL").trim();
  const shiftName = (searchParams.get("shiftName") || "ALL").trim();
  const loomNumberParam = searchParams.get("loomNumber") || "ALL";
  const dateFrom = searchParams.get("dateFrom") || "";
  const dateTo = searchParams.get("dateTo") || "";
  const singleDate = searchParams.get("date") || "";

  try {
    const whereCondition: any = {
      rollNumber: { not: "" },
    };

    if (singleDate) {
      whereCondition.report = {
        date: singleDate,
      };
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
      whereCondition.report.shiftName = {
        contains: shiftName,
        mode: "insensitive",
      };
    }

    if (quality && quality !== "ALL") {
      whereCondition.quality = {
        equals: quality,
        mode: "insensitive",
      };
    }

    if (loomNumberParam && loomNumberParam !== "ALL") {
      const parsedLoom = parseSafeLoomNumberFilter(loomNumberParam);
      if (parsedLoom !== null) {
        whereCondition.loomNumber = parsedLoom;
      }
    }

    if (search) {
      const searchNum = parseLoomNumberFromSearch(search);
      whereCondition.OR = [
        { rollNumber: { contains: search, mode: "insensitive" } },
        { quality: { contains: search, mode: "insensitive" } },
        { size: { contains: search, mode: "insensitive" } },
        { remarks: { contains: search, mode: "insensitive" } },
        ...(searchNum !== null ? [{ loomNumber: searchNum }] : []),
      ];
    }

    const [entries, consumedByPrinting, shifts, allQualitiesRaw] = await Promise.all([
      db.laminationProductionEntry.findMany({
        where: whereCondition,
        include: {
          report: {
            select: {
              id: true,
              date: true,
              shiftName: true,
              operatorName: true,
              supervisorName: true,
              contractorName: true,
              status: true,
            },
          },
        },
        orderBy: [
          { report: { date: "desc" } },
          { createdAt: "desc" },
          { sequence: "asc" },
        ],
        take: 1000,
      }),
      getRollsConsumedByPrinting(),
      db.shift.findMany({
        where: { isActive: true },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      db.laminationProductionEntry.findMany({
        where: { rollNumber: { not: "" }, quality: { not: "" } },
        select: { quality: true },
        distinct: ["quality"],
        orderBy: { quality: "asc" },
      }),
    ]);

    const activeLamEntries = entries.filter(
      (e) => !isRollConsumedByPrinting(e.rollNumber, consumedByPrinting)
    );

    const rolls: LamRollStockItem[] = activeLamEntries.map((e) => {
      const netBefore = Number(e.netWeightBefore) || 0;
      const netAfter = Number(e.netWeightAfter) || 0;
      const weightDiffKg =
        e.weightDiffKg !== undefined && e.weightDiffKg !== null && (netAfter > 0 || netBefore > 0)
          ? Math.round(Number(e.weightDiffKg) * 100) / 100
          : netAfter > 0 || netBefore > 0
            ? Math.round((netAfter - netBefore) * 100) / 100
            : 0;

      return {
        id: e.id,
        sequence: e.sequence,
        rollNumber: e.rollNumber,
        loomNumber: e.loomNumber,
        size: e.size || "",
        quality: (e.quality || "STANDARD").trim(),
        rollMeter: Number(e.rollMeter) || 0,
        netWeightBefore: netBefore,
        avgWeightBefore: Number(e.avgWeightBefore) || 0,
        productionMeter: Number(e.productionMeter) || 0,
        netWeightAfter: netAfter,
        weightDiffKg,
        avgWeightAfter: Number(e.avgWeightAfter) || 0,
        coating: Number(e.coating) || 0,
        remarks: e.remarks || "",
        date: e.report?.date || e.createdAt.toISOString().slice(0, 10),
        shiftName: e.report?.shiftName || "Day Shift",
        operatorName: e.report?.operatorName || "",
        supervisorName: e.report?.supervisorName || "",
        contractorName: e.report?.contractorName || "",
        reportId: e.reportId,
        status: e.report?.status || "DRAFT",
        loomRollCuttingEntryId: e.loomRollCuttingEntryId || null,
        createdAt: e.createdAt.toISOString(),
      };
    });

    const summary = computeLamRollStockSummary(rolls);

    const qualitySet = new Set<string>();
    allQualitiesRaw.forEach((q) => {
      if (q.quality?.trim()) qualitySet.add(q.quality.trim());
    });
    rolls.forEach((r) => {
      if (r.quality?.trim()) qualitySet.add(r.quality.trim());
    });

    const availableQualities = Array.from(qualitySet)
      .sort((a, b) => a.localeCompare(b))
      .map((code) => ({ code }));

    const availableLooms = Array.from(new Set(rolls.map((r) => r.loomNumber).filter((n) => n > 0))).sort(
      (a, b) => a - b
    );

    return NextResponse.json({
      success: true,
      rolls,
      summary,
      availableQualities,
      availableShifts: shifts,
      availableLooms,
    });
  } catch (error: any) {
    console.error("GET /api/production/lamination/roll-stock error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to fetch Lam Roll Stock" },
      { status: 500 }
    );
  }
}
