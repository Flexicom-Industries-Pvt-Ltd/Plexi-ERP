import { NextRequest, NextResponse } from "next/server";
import { approvedSheetLockedResponse } from "@/lib/production/approval-lock";
import { db } from "@/lib/db";
import { requireTapePlantApiPermission } from "@/lib/tape-plant/permissions";
import { emitProductionSync } from "@/lib/realtime/production-bus";
import {
  TAPE_PLANT_SHIFT_MINUTES,
  buildAllShiftsPostProductionEntries,
  buildSingleShiftPostProductionEntries,
  sanitizeBreakdownMinutes,
} from "@/lib/tape-plant/post-production-sync";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: NextRequest) {
  const authResult = await requireTapePlantApiPermission("canRead");
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  const { searchParams } = new URL(request.url);
  const date = searchParams.get("date");
  const shiftId = searchParams.get("shiftId");

  if (!date || !shiftId) {
    return NextResponse.json({ error: "Date and Shift are required" }, { status: 400 });
  }

  try {
    const [shifts, allPlans, allPostProds] = await Promise.all([
      db.shift.findMany({ where: { isActive: true }, orderBy: { startTime: "asc" } }),
      db.tapePlantPlan.findMany({
        where: { date },
        orderBy: [{ shiftId: "asc" }, { createdAt: "asc" }],
        include: { shift: true },
      }),
      db.tapePlantPostProduction.findMany({
        where: { date },
        include: { shift: true },
      }),
    ]);

    if (shiftId.toUpperCase() === "ALL") {
      const { plans: effectivePlans, entries } = buildAllShiftsPostProductionEntries({
        allPlans,
        allPostProds,
        shifts,
      });

      const aggregateStatus =
        allPostProds.length > 0 && allPostProds.every((p) => p.status === "APPROVED")
          ? "APPROVED"
          : allPostProds.some((p) => p.status === "SUBMITTED")
          ? "SUBMITTED"
          : allPostProds[0]?.status || "SAVED";

      const totalBreakdownMinutes = sanitizeBreakdownMinutes(
        allPostProds.reduce((sum, p) => sum + (Number(p.breakdownMinutes) || 0), 0),
        TAPE_PLANT_SHIFT_MINUTES * 2
      );
      const breakdownReasonParts = allPostProds
        .filter((p) => (Number(p.breakdownMinutes) || 0) > 0 || Boolean(p.breakdownReason?.trim()))
        .map((p) => {
          const sLabel = p.shift?.name || p.shiftId;
          const mins = Number(p.breakdownMinutes) || 0;
          const reasonText = p.breakdownReason?.trim() || "Downtime";
          return `${sLabel}: ${reasonText}${mins > 0 ? ` (${mins}m)` : ""}`;
        });

      return NextResponse.json(
        {
          postProduction: allPostProds[0]
            ? {
                ...allPostProds[0],
                status: aggregateStatus,
                breakdownMinutes: totalBreakdownMinutes,
                breakdownReason: breakdownReasonParts.join(" | ") || null,
              }
            : null,
          plans: effectivePlans,
          entries,
        },
        {
          headers: {
            "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
            Pragma: "no-cache",
            Expires: "0",
          },
        }
      );
    }

    const record = allPostProds.find((pp) => pp.shiftId === shiftId) || null;
    const currentShift = shifts.find((s) => s.id === shiftId);
    const { plans, entries } = buildSingleShiftPostProductionEntries({
      shiftId,
      shiftName: currentShift?.name || record?.shift?.name,
      allPlans,
      allPostProds,
      shifts,
    });

    return NextResponse.json(
      {
        postProduction: record,
        plans,
        entries,
      },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
          Pragma: "no-cache",
          Expires: "0",
        },
      }
    );
  } catch (error) {
    console.error("Error fetching Tape Plant post production:", error);
    return NextResponse.json({ error: "Failed to fetch post production data" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const authResult = await requireTapePlantApiPermission("canWrite");
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  try {
    const body = await request.json();
    const {
      date,
      shiftId,
      entries,
      status,
      recipeQuality,
      plannedProductionKg,
      productionDoneKg,
      wasteKg,
      wastePercent,
      operatorName,
      operatorId,
      breakdownMinutes,
      breakdownReason,
    } = body;

    if (!date || !shiftId) {
      return NextResponse.json({ error: "Date and Shift are required" }, { status: 400 });
    }

    const existingApproved = await db.tapePlantPostProduction.findFirst({
      where: shiftId.toUpperCase() === "ALL" ? { date, status: "APPROVED" } : { date, shiftId, status: "APPROVED" },
      select: { approvedBy: true },
    });
    if (existingApproved) {
      return approvedSheetLockedResponse("Tape Plant Post-Production", existingApproved.approvedBy);
    }

    if (shiftId.toUpperCase() === "ALL" && Array.isArray(entries) && entries.length > 0) {
      // Find all active plans & existing post-production records on this date
      const [allPlans, existingRecords] = await Promise.all([
        db.tapePlantPlan.findMany({ where: { date } }),
        db.tapePlantPostProduction.findMany({ where: { date } }),
      ]);

      const defaultShift = await db.shift.findFirst({ where: { isActive: true }, orderBy: { startTime: "asc" } });
      const fallbackShiftId = defaultShift?.id || "shift_day";
      const continuousPlanKeys = new Set(
        allPlans.filter((p) => p.isDayNight).map((p) => p.recipeQuality.trim().toUpperCase())
      );

      // Group ONLY single-shift entries by shiftId; Day+Night (24h) runs are aggregated in ALL
      // and must be preserved from their individual Day / Night shift entries without overwriting.
      const entriesByShift = new Map<string, any[]>();
      for (const e of entries) {
        const matchingPlan = allPlans.find(
          (p) => p.id === e.planId || p.id === e.id || p.recipeQuality === e.recipeQuality
        );
        const isBoth =
          Boolean(e.isDayNight) ||
          Boolean(matchingPlan?.isDayNight) ||
          continuousPlanKeys.has(String(e.recipeQuality || "").trim().toUpperCase());
        if (isBoth) continue;

        const targetShiftId = e.shiftId || matchingPlan?.shiftId || fallbackShiftId;
        if (!entriesByShift.has(targetShiftId)) {
          entriesByShift.set(targetShiftId, []);
        }
        entriesByShift.get(targetShiftId)!.push(e);
      }

      const results = [];
      for (const [targetShiftId, singleShiftEntries] of entriesByShift.entries()) {
        const existingRec = existingRecords.find((r) => r.shiftId === targetShiftId);
        const existingContinuousEntries = Array.isArray(existingRec?.entries)
          ? (existingRec.entries as any[]).filter((ee) =>
              Boolean(ee?.isDayNight) ||
              continuousPlanKeys.has(String(ee?.recipeQuality || "").trim().toUpperCase())
            )
          : [];

        const mergedEntries = [...singleShiftEntries, ...existingContinuousEntries];
        let totalPlanned = 0;
        let totalDone = 0;
        let totalWaste = 0;

        const processed = mergedEntries.map((e, index) => {
          const plannedKg = Number(e.plannedProductionKg) || 0;
          const doneKg = e.productionDoneKg !== "" && e.productionDoneKg !== null && e.productionDoneKg !== undefined ? Number(e.productionDoneKg) : 0;
          const waste = e.wasteKg !== "" && e.wasteKg !== null && e.wasteKg !== undefined ? Number(e.wasteKg) : 0;
          const gap = doneKg - plannedKg;
          const net = doneKg - waste;
          const calculatedWastePct =
            e.wastePercent !== "" && e.wastePercent !== null && e.wastePercent !== undefined
              ? Number(e.wastePercent)
              : doneKg > 0
              ? Number(((waste / doneKg) * 100).toFixed(2))
              : null;

          totalPlanned += plannedKg;
          totalDone += doneKg;
          totalWaste += waste;

          return {
            id: e.id || `entry-${index + 1}`,
            planId: e.planId || null,
            recipeQuality: e.recipeQuality ? String(e.recipeQuality).trim() : "—",
            plannedProductionKg: plannedKg,
            productionDoneKg: e.productionDoneKg !== "" && e.productionDoneKg !== null ? Number(e.productionDoneKg) : "",
            gapKg: gap,
            wasteKg: e.wasteKg !== "" && e.wasteKg !== null ? Number(e.wasteKg) : "",
            wastePercent: calculatedWastePct,
            netProductionKg: net,
            remarks: e.remarks ? String(e.remarks).trim() : "",
            isDayNight: Boolean(e.isDayNight),
          };
        });

        const totalGap = totalDone - totalPlanned;
        const totalNet = totalDone - totalWaste;
        const totalWastePct = totalDone > 0 ? Number(((totalWaste / totalDone) * 100).toFixed(2)) : null;
        const combinedRecipeQuality = Array.from(new Set(processed.map((e) => e.recipeQuality).filter(Boolean))).join(", ");

        const record = await db.tapePlantPostProduction.upsert({
          where: { date_shiftId: { date, shiftId: targetShiftId } },
          create: {
            date,
            shiftId: targetShiftId,
            operatorName: operatorName ? String(operatorName).trim() : null,
            operatorId: operatorId ? String(operatorId).trim() : null,
            recipeQuality: combinedRecipeQuality || null,
            plannedProductionKg: totalPlanned,
            productionDoneKg: totalDone,
            gapKg: totalGap,
            wasteKg: totalWaste,
            wastePercent: totalWastePct,
            netProductionKg: totalNet,
            entries: processed,
            qualityChecks: [],
            status: status || "SAVED",
          },
          update: {
            operatorName: operatorName !== undefined ? (operatorName ? String(operatorName).trim() : null) : undefined,
            operatorId: operatorId !== undefined ? (operatorId ? String(operatorId).trim() : null) : undefined,
            recipeQuality: combinedRecipeQuality || null,
            plannedProductionKg: totalPlanned,
            productionDoneKg: totalDone,
            gapKg: totalGap,
            wasteKg: totalWaste,
            wastePercent: totalWastePct,
            netProductionKg: totalNet,
            entries: processed,
            status: status || "SAVED",
          },
        });
        results.push(record);
      }

      if (status === "SUBMITTED") {
        await db.tapePlantPostProduction.updateMany({
          where: { date, status: { not: "APPROVED" } },
          data: { status: "SUBMITTED" },
        });
      }

      emitProductionSync({
        module: "tape-plant",
        sheet: "post-production",
        action: status === "SUBMITTED" ? "SUBMIT" : "SAVE",
        date,
        shift: shiftId,
        clientId: body.clientId,
        user: {
          name: authResult.session?.user?.name || "Floor Admin",
          email: authResult.session?.user?.email || undefined,
          role: (authResult.session?.user as any)?.roleName || (authResult.session?.user as any)?.role || "Staff",
        },
      });

      return NextResponse.json({ success: true, count: results.length, records: results });
    }

    let processedEntries: any[] = [];
    let totalPlanned = 0;
    let totalDone = 0;
    let totalWaste = 0;
    let combinedRecipeQuality = "";

    if (Array.isArray(entries) && entries.length > 0) {
      processedEntries = entries.map((e: any, index: number) => {
        const plannedKg = Number(e.plannedProductionKg) || 0;
        const doneKg = e.productionDoneKg !== "" && e.productionDoneKg !== null && e.productionDoneKg !== undefined
          ? Number(e.productionDoneKg)
          : 0;
        const waste = e.wasteKg !== "" && e.wasteKg !== null && e.wasteKg !== undefined
          ? Number(e.wasteKg)
          : 0;
        const gap = plannedKg - doneKg;
        const net = doneKg - waste;
        const calculatedWastePct =
          e.wastePercent !== "" && e.wastePercent !== null && e.wastePercent !== undefined
            ? Number(e.wastePercent)
            : doneKg > 0
            ? Number(((waste / doneKg) * 100).toFixed(2))
            : null;

        totalPlanned += plannedKg;
        totalDone += doneKg;
        totalWaste += waste;

        return {
          id: e.id || `entry-${index + 1}`,
          planId: e.planId || null,
          recipeQuality: e.recipeQuality ? String(e.recipeQuality).trim() : "—",
          plannedProductionKg: plannedKg,
          productionDoneKg: e.productionDoneKg !== "" && e.productionDoneKg !== null ? Number(e.productionDoneKg) : "",
          gapKg: gap,
          wasteKg: e.wasteKg !== "" && e.wasteKg !== null ? Number(e.wasteKg) : "",
          wastePercent: calculatedWastePct,
          netProductionKg: net,
          remarks: e.remarks ? String(e.remarks).trim() : "",
          isDayNight: Boolean(e.isDayNight),
        };
      });

      const uniqueRecipes = Array.from(new Set(processedEntries.map((e) => e.recipeQuality).filter(Boolean)));
      combinedRecipeQuality = uniqueRecipes.join(", ");
    } else {
      // Legacy fallback
      const planned = Number(plannedProductionKg) || 0;
      const done = Number(productionDoneKg) || 0;
      const waste = Number(wasteKg) || 0;
      totalPlanned = planned;
      totalDone = done;
      totalWaste = waste;
      combinedRecipeQuality = recipeQuality ? String(recipeQuality).trim() : "";
    }

    const totalGap = totalDone - totalPlanned;
    const totalNet = totalDone - totalWaste;
    const totalWastePct = totalDone > 0 ? Number(((totalWaste / totalDone) * 100).toFixed(2)) : (wastePercent ? Number(wastePercent) : null);
    const safeBreakdownMinutes = sanitizeBreakdownMinutes(breakdownMinutes, TAPE_PLANT_SHIFT_MINUTES);
    const cleanBreakdownReason = breakdownReason ? String(breakdownReason).trim() || null : null;

    const record = await db.tapePlantPostProduction.upsert({
      where: {
        date_shiftId: { date, shiftId },
      },
      create: {
        date,
        shiftId,
        operatorName: operatorName ? String(operatorName).trim() : null,
        operatorId: operatorId ? String(operatorId).trim() : null,
        recipeQuality: combinedRecipeQuality || null,
        plannedProductionKg: totalPlanned,
        productionDoneKg: totalDone,
        gapKg: totalGap,
        wasteKg: totalWaste,
        wastePercent: totalWastePct,
        netProductionKg: totalNet,
        entries: processedEntries,
        qualityChecks: [],
        breakdownMinutes: safeBreakdownMinutes,
        breakdownReason: cleanBreakdownReason,
        status: status || "SAVED",
      },
      update: {
        operatorName: operatorName !== undefined ? (operatorName ? String(operatorName).trim() : null) : undefined,
        operatorId: operatorId !== undefined ? (operatorId ? String(operatorId).trim() : null) : undefined,
        recipeQuality: combinedRecipeQuality || null,
        plannedProductionKg: totalPlanned,
        productionDoneKg: totalDone,
        gapKg: totalGap,
        wasteKg: totalWaste,
        wastePercent: totalWastePct,
        netProductionKg: totalNet,
        entries: processedEntries,
        breakdownMinutes: safeBreakdownMinutes,
        breakdownReason: cleanBreakdownReason,
        status: status || "SAVED",
      },
    });

    emitProductionSync({
      module: "tape-plant",
      sheet: "post-production",
      action: status === "SUBMITTED" ? "SUBMIT" : "SAVE",
      date,
      shift: shiftId,
      clientId: body.clientId,
      user: {
        name: authResult.session?.user?.name || "Floor Admin",
        email: authResult.session?.user?.email || undefined,
        role: (authResult.session?.user as any)?.roleName || (authResult.session?.user as any)?.role || "Staff",
      },
    });

    return NextResponse.json(record);
  } catch (error) {
    console.error("Error saving Tape Plant post production:", error);
    return NextResponse.json({ error: "Failed to save post production" }, { status: 500 });
  }
}
