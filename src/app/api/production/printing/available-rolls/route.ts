import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requirePrintingApiPermission } from "@/lib/printing/permissions";
import { AvailablePrintingRoll } from "@/lib/printing/printing-types";
import {
  getLoomRollsConsumedByLamination,
  getRollsConsumedByPrinting,
  isLoomRollConsumed,
  isRollConsumedByPrinting,
} from "@/lib/lamination/roll-stock-sync";
import {
  loadQualityPartyCatalog,
  resolveRollQualityAndParties,
} from "@/lib/production/roll-quality-enrichment";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function formatLoomWithShift(loomNumber: number | string, shiftName?: string | null): string {
  const s = (shiftName || "").toLowerCase();
  const suffix = s.includes("day") ? "S1" : s.includes("night") ? "S2" : "";
  return suffix ? `${loomNumber} ${suffix}` : String(loomNumber);
}

export async function GET(request: NextRequest) {
  const authResult = await requirePrintingApiPermission("canRead");
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  const { searchParams } = new URL(request.url);
  const search = (searchParams.get("search") || "").trim().toLowerCase();
  const quality = (searchParams.get("quality") || "").trim();
  const stateFilter = (searchParams.get("laminationState") || "ALL").trim().toUpperCase();
  const limit = Math.min(Number(searchParams.get("limit")) || 2500, 5000);

  try {
    const [lamEntries, cuttingEntries, consumedByLamination, consumedByPrinting, catalog] = await Promise.all([
      stateFilter === "UNLAM"
        ? Promise.resolve([])
        : db.laminationProductionEntry.findMany({
            where: { rollNumber: { not: "" } },
            include: {
              report: { select: { date: true, shiftName: true } },
            },
            orderBy: [{ report: { date: "desc" } }, { createdAt: "desc" }],
            take: limit,
          }),
      stateFilter === "LAM"
        ? Promise.resolve([])
        : db.loomRollCuttingEntry.findMany({
            where: { rollNumber: { not: "" } },
            include: {
              report: { select: { date: true, shiftName: true } },
            },
            orderBy: [{ report: { date: "desc" } }, { createdAt: "desc" }],
            take: limit,
          }),
      getLoomRollsConsumedByLamination(),
      getRollsConsumedByPrinting(),
      loadQualityPartyCatalog(),
    ]);

    const seenRollKeys = new Set<string>();
    const combinedRolls: AvailablePrintingRoll[] = [];

    // 1. Laminated Rolls from Lam Roll Stock (excluding rolls already used in Printing)
    for (const e of lamEntries) {
      if (isRollConsumedByPrinting(e.rollNumber, consumedByPrinting)) continue;
      const rn = (e.rollNumber || "").trim();
      if (!rn) continue;
      const normKey = rn.toUpperCase();
      if (seenRollKeys.has(normKey)) continue;
      seenRollKeys.add(normKey);

      const resolved = resolveRollQualityAndParties(e.quality, catalog);
      const meter = Number(e.productionMeter) || Number(e.rollMeter) || 0;
      const nettWeightKg = Number(e.netWeightAfter) || Number(e.netWeightBefore) || 0;
      const avg =
        meter > 0 && nettWeightKg > 0
          ? Math.round(((nettWeightKg * 1000) / meter) * 10) / 10
          : Number(e.avgWeightAfter) || Number(e.avgWeightBefore) || 0;

      combinedRolls.push({
        id: `lam:${e.id}`,
        rollNumber: rn,
        loomNumber: formatLoomWithShift(e.loomNumber, e.report?.shiftName),
        qualityType: resolved.canonicalQuality,
        qualityId: resolved.qualityId,
        laminationState: "LAM",
        sourceStock: "LAM_ROLL_STOCK",
        size: e.size || resolved.resolvedSize,
        denier: resolved.denier,
        colour: resolved.colour,
        coatingGsm: Number.isFinite(Number(e.coating)) ? Number(e.coating) : null,
        meter,
        nettWeightKg,
        avgWeightPerMeter: avg,
        date: e.report?.date || "",
        shiftName: e.report?.shiftName || "",
        linkedParties: resolved.linkedParties,
      });
    }

    // 2. Unlaminated Rolls from Loom Roll Stock (excluding already laminated or already printed rolls)
    for (const e of cuttingEntries) {
      if (
        isLoomRollConsumed({ id: e.id, rollNumber: e.rollNumber }, consumedByLamination) ||
        isRollConsumedByPrinting(e.rollNumber, consumedByPrinting)
      ) {
        continue;
      }
      const rn = (e.rollNumber || "").trim();
      if (!rn) continue;
      const normKey = rn.toUpperCase();
      if (seenRollKeys.has(normKey)) continue;
      seenRollKeys.add(normKey);

      const resolved = resolveRollQualityAndParties(e.qualityType, catalog);
      const meter = Number(e.meter) || 0;
      const nettWeightKg = Number(e.nettWeightKg) || 0;
      const avg =
        meter > 0 && nettWeightKg > 0
          ? Math.round(((nettWeightKg * 1000) / meter) * 10) / 10
          : Number(e.avgWeightPerMeter) || 0;

      combinedRolls.push({
        id: `unlam:${e.id}`,
        rollNumber: rn,
        loomNumber: formatLoomWithShift(e.loomNumber, e.report?.shiftName),
        qualityType: resolved.canonicalQuality,
        qualityId: resolved.qualityId,
        laminationState: "UNLAM",
        sourceStock: "LOOM_ROLL_STOCK",
        size: e.size || resolved.resolvedSize,
        denier: resolved.denier,
        colour: resolved.colour,
        coatingGsm: null,
        meter,
        nettWeightKg,
        avgWeightPerMeter: avg,
        date: e.report?.date || "",
        shiftName: e.report?.shiftName || "",
        linkedParties: resolved.linkedParties,
      });
    }

    const qualityUpper = quality.toUpperCase();
    const filteredRolls = combinedRolls.filter((r) => {
      if (quality && qualityUpper !== "ALL") {
        if (
          r.qualityType.toUpperCase() !== qualityUpper &&
          (r.qualityId || "").toUpperCase() !== qualityUpper
        ) {
          return false;
        }
      }
      if (search) {
        const hay = [
          r.rollNumber,
          r.qualityType,
          r.qualityId || "",
          r.laminationState,
          String(r.loomNumber),
          r.size || "",
          ...(r.linkedParties || []).map((p) => p.displayName),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const lamCount = filteredRolls.filter((r) => r.laminationState === "LAM").length;
    const unlamCount = filteredRolls.filter((r) => r.laminationState === "UNLAM").length;

    return NextResponse.json({
      success: true,
      counts: {
        total: filteredRolls.length,
        lam: lamCount,
        unlam: unlamCount,
      },
      rolls: filteredRolls,
    });
  } catch (error: any) {
    console.error("GET /api/production/printing/available-rolls error:", error);
    return NextResponse.json(
      { error: "Failed to fetch available rolls for printing" },
      { status: 500 }
    );
  }
}
