import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireLoomApiPermission } from "@/lib/loom/permissions";
import {
  LoomRollStockItem,
  computeRollStockSummary,
} from "@/lib/loom/loom-roll-stock-types";
import {
  getLoomRollsConsumedByLamination,
  getRollsConsumedByPrinting,
  isLoomRollConsumed,
  isRollConsumedByPrinting,
  parseLoomNumberFromSearch,
  parseSafeLoomNumberFilter,
} from "@/lib/lamination/roll-stock-sync";
import { inferTapeTypeFromCode } from "@/lib/master-data/quality-utils";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: NextRequest) {
  const authResult = await requireLoomApiPermission("canRead");
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  const { searchParams } = new URL(request.url);
  const search = (searchParams.get("search") || "").trim().toLowerCase();
  const quality = (searchParams.get("quality") || "ALL").trim();
  const tapeTypeParam = (searchParams.get("tapeType") || "ALL").trim().toUpperCase();
  const shiftName = (searchParams.get("shiftName") || "ALL").trim();
  const loomNumberParam = searchParams.get("loomNumber") || "ALL";
  const dateFrom = searchParams.get("dateFrom") || "";
  const dateTo = searchParams.get("dateTo") || "";
  const singleDate = searchParams.get("date") || "";

  try {
    // Build Prisma query condition
    const whereCondition: any = {};

    // Date filtering (via related report)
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

    // Shift filtering (via related report)
    if (shiftName && shiftName !== "ALL") {
      if (!whereCondition.report) whereCondition.report = {};
      whereCondition.report.shiftName = {
        contains: shiftName,
        mode: "insensitive",
      };
    }

    // Quality filtering
    if (quality && quality !== "ALL") {
      whereCondition.qualityType = {
        equals: quality,
        mode: "insensitive",
      };
    }

    // Loom Number filtering
    if (loomNumberParam && loomNumberParam !== "ALL") {
      const parsedLoom = parseSafeLoomNumberFilter(loomNumberParam);
      if (parsedLoom !== null) {
        whereCondition.loomNumber = parsedLoom;
      }
    }

    // Text Search
    if (search) {
      const searchNum = parseLoomNumberFromSearch(search);
      whereCondition.OR = [
        { rollNumber: { contains: search, mode: "insensitive" } },
        { qualityType: { contains: search, mode: "insensitive" } },
        { contractor: { contains: search, mode: "insensitive" } },
        { size: { contains: search, mode: "insensitive" } },
        { supervisorSign: { contains: search, mode: "insensitive" } },
        { remarks: { contains: search, mode: "insensitive" } },
        ...(searchNum !== null ? [{ loomNumber: searchNum }] : []),
      ];
    }

    // Concurrent DB fetching
    const [entries, consumedByLamination, consumedByPrinting, shifts, qualityMasters, tapeRecipes, loomMappings] = await Promise.all([
      db.loomRollCuttingEntry.findMany({
        where: whereCondition,
        include: {
          report: {
            select: {
              date: true,
              shiftName: true,
              supervisorName: true,
              status: true,
            },
          },
        },
        orderBy: [
          { report: { date: "desc" } },
          { sequence: "desc" },
          { createdAt: "desc" },
        ],
        take: 5000,
      }),
      getLoomRollsConsumedByLamination(),
      getRollsConsumedByPrinting(),
      db.shift.findMany({
        where: { isActive: true },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      db.qualityMaster.findMany({
        where: { isActive: true },
        select: { code: true, tapeType: true, colorGroup: true, colour: true, denier: true },
        orderBy: { qualityId: "asc" },
      }),
      db.tapePlantRecipe.findMany({
        where: { isActive: true },
        select: { code: true, tapeType: true, colour: true, colorGroup: true, denier: true, spacerSize: true },
        orderBy: { code: "asc" },
      }),
      db.loomMachineMapping.findMany({
        where: { isActive: true },
        select: { qualityCode: true, colour: true, colorGroup: true, denier: true, reedSpaceCm: true },
        orderBy: { qualityCode: "asc" },
      }),
    ]);

    // Construct quality catalog (QualityMaster is authoritative first, enriched by TapePlantRecipe & LoomMachineMapping)
    const qualityMap = new Map<string, { code: string; tapeType: string; colorGroup: string; colour: string }>();
    qualityMasters.forEach((q) => {
      qualityMap.set(q.code.toUpperCase(), {
        code: q.code,
        tapeType: (q.tapeType || inferTapeTypeFromCode(q.code)).toUpperCase(),
        colorGroup: q.colorGroup || "Standard",
        colour: q.colour || "White",
      });
    });
    tapeRecipes.forEach((r) => {
      const k = r.code.toUpperCase();
      if (!qualityMap.has(k)) {
        qualityMap.set(k, {
          code: r.code,
          tapeType: (r.tapeType || inferTapeTypeFromCode(r.code)).toUpperCase(),
          colorGroup: r.colorGroup || "Standard",
          colour: r.colour || "White",
        });
      }
    });
    loomMappings.forEach((m) => {
      const k = m.qualityCode.toUpperCase();
      if (!qualityMap.has(k)) {
        qualityMap.set(k, {
          code: m.qualityCode,
          tapeType: inferTapeTypeFromCode(m.qualityCode),
          colorGroup: m.colorGroup || "Standard",
          colour: m.colour || "White",
        });
      }
    });

    // Exclude rolls already laminated (moved to Lam Roll Stock) or printed (moved to Printed Roll Stock)
    const activeLoomEntries = entries.filter(
      (e) =>
        !isLoomRollConsumed({ id: e.id, rollNumber: e.rollNumber }, consumedByLamination) &&
        !isRollConsumedByPrinting(e.rollNumber, consumedByPrinting)
    );

    const resolveEntryTapeType = (qualityCode: string): string => {
      const hit = qualityMap.get((qualityCode || "").trim().toUpperCase());
      return hit?.tapeType || inferTapeTypeFromCode(qualityCode);
    };

    let ppCount = 0;
    let lppCount = 0;
    for (const e of activeLoomEntries) {
      const t = resolveEntryTapeType(e.qualityType);
      if (t === "PP") ppCount += 1;
      else if (t === "LPP") lppCount += 1;
    }

    const filteredLoomEntries =
      tapeTypeParam && tapeTypeParam !== "ALL"
        ? activeLoomEntries.filter((e) => resolveEntryTapeType(e.qualityType) === tapeTypeParam)
        : activeLoomEntries;

    const rolls: LoomRollStockItem[] = filteredLoomEntries.map((e) => {
      const qKey = (e.qualityType || "").trim().toUpperCase();
      const qMeta = qualityMap.get(qKey);
      const tapeType = qMeta?.tapeType || inferTapeTypeFromCode(e.qualityType);

      if (e.qualityType && !qMeta) {
        qualityMap.set(qKey, {
          code: e.qualityType,
          tapeType,
          colorGroup: "Standard",
          colour: "White",
        });
      }

      return {
        id: e.id,
        sequence: e.sequence,
        rollNumber: e.rollNumber,
        loomNumber: e.loomNumber,
        size: e.size || "",
        qualityType: e.qualityType,
        tapeType,
        initialReading: e.initialReading,
        finalReading: e.finalReading,
        meter: e.meter,
        grossWeightKg: e.grossWeightKg,
        tareWeightKg: e.tareWeightKg,
        nettWeightKg: e.nettWeightKg,
        avgWeightPerMeter: e.avgWeightPerMeter || 0,
        contractor: e.contractor || "",
        supervisorSign: e.supervisorSign || e.report?.supervisorName || "",
        remarks: e.remarks || "",
        date: e.report?.date || e.createdAt.toISOString().slice(0, 10),
        shiftName: e.report?.shiftName || "Day Shift",
        photoUrl: e.photoUrl || null,
        reportId: e.reportId,
        status: e.report?.status || "LOGGED",
        createdAt: e.createdAt.toISOString(),
      };
    });

    // Compute live stock summary
    const summary = computeRollStockSummary(rolls);

    const availableQualities = Array.from(qualityMap.values()).sort((a, b) => a.code.localeCompare(b.code));
    const availableLooms = Array.from(new Set(rolls.map((r) => r.loomNumber))).sort((a, b) => a - b);
    const availableContractors = Array.from(
      new Set(rolls.map((r) => r.contractor).filter(Boolean))
    ).sort();

    return NextResponse.json({
      success: true,
      rolls,
      summary,
      availableQualities,
      availableShifts: shifts,
      availableLooms,
      availableContractors,
      typeCounts: {
        all: activeLoomEntries.length,
        pp: ppCount,
        lpp: lppCount,
      },
    });
  } catch (error: any) {
    console.error("GET /api/production/loom/roll-stock error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to fetch Loom Roll Stock" },
      { status: 500 }
    );
  }
}
