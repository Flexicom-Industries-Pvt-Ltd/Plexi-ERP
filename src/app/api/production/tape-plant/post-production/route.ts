import { NextRequest, NextResponse } from "next/server";
import { approvedSheetLockedResponse } from "@/lib/production/approval-lock";
import { db } from "@/lib/db";
import { requireTapePlantApiPermission } from "@/lib/tape-plant/permissions";
import { emitProductionSync } from "@/lib/realtime/production-bus";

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
    if (shiftId.toUpperCase() === "ALL") {
      const allPlans = await db.tapePlantPlan.findMany({
        where: { date },
        orderBy: [{ shiftId: "asc" }, { createdAt: "asc" }],
        include: {
          shift: true,
        },
      });

      const seenContinuousQualities = new Set<string>();
      const effectivePlans: any[] = [];

      for (const p of allPlans) {
        const qualityKey = (p.recipeQuality || "").trim().toUpperCase();
        if (p.isDayNight) {
          if (seenContinuousQualities.has(qualityKey)) {
            continue;
          }
          seenContinuousQualities.add(qualityKey);
          effectivePlans.push({
            ...p,
            shiftName: "Day + Night (24h)",
          });
        } else {
          const sName = p.shift?.name || (p.shiftId === "shift_night" ? "Night Shift" : "Day Shift");
          effectivePlans.push({
            ...p,
            shiftName: sName,
          });
        }
      }

      const allPostProds = await db.tapePlantPostProduction.findMany({
        where: { date },
      });

      const allSavedEntries = allPostProds.flatMap((pp) =>
        Array.isArray(pp.entries) ? (pp.entries as any[]) : []
      );

      let entries: any[] = [];
      if (effectivePlans.length > 0) {
        const mappedQualities = new Set<string>();
        entries = effectivePlans
          .filter((plan) => {
            const key = (plan.recipeQuality || "").trim();
            if (!key || mappedQualities.has(key)) return false;
            mappedQualities.add(key);
            return true;
          })
          .map((plan, idx) => {
            const matchingEntry =
              allSavedEntries.find((e) => e.planId === plan.id || e.id === plan.id) ||
              allSavedEntries.find((e) => e.recipeQuality === plan.recipeQuality) ||
              allSavedEntries[idx];

            const plannedKg = plan.plannedQtyKg ?? 0;
            const doneKg =
              matchingEntry?.productionDoneKg !== undefined &&
              matchingEntry?.productionDoneKg !== null &&
              matchingEntry?.productionDoneKg !== ""
                ? Number(matchingEntry.productionDoneKg)
                : "";
            const wasteKg =
              matchingEntry?.wasteKg !== undefined &&
              matchingEntry?.wasteKg !== null &&
              matchingEntry?.wasteKg !== ""
                ? Number(matchingEntry.wasteKg)
                : "";
            const numDone = Number(doneKg) || 0;
            const numWaste = Number(wasteKg) || 0;
            const gapKg = plannedKg - numDone;
            const netKg = numDone - numWaste;
            const wastePercent =
              matchingEntry?.wastePercent !== undefined &&
              matchingEntry?.wastePercent !== null &&
              matchingEntry?.wastePercent !== ""
                ? matchingEntry.wastePercent
                : numDone > 0
                ? Number(((numWaste / numDone) * 100).toFixed(2))
                : "";

            return {
              id: plan.id,
              planId: plan.id,
              recipeQuality: plan.recipeQuality,
              plannedProductionKg: plannedKg,
              productionDoneKg: doneKg,
              gapKg,
              wasteKg,
              wastePercent,
              netProductionKg: netKg,
              remarks: matchingEntry?.remarks || "",
              shiftId: plan.shiftId,
              shiftName: plan.shiftName,
            };
          });
      }

      return NextResponse.json(
        {
          postProduction: allPostProds[0] || null,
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

    const record = await db.tapePlantPostProduction.findUnique({
      where: {
        date_shiftId: { date, shiftId },
      },
      include: {
        shift: true,
      },
    });

    // Fetch planned recipe runs specifically for this shift
    const shiftPlans = await db.tapePlantPlan.findMany({
      where: {
        date,
        shiftId,
      },
      orderBy: { createdAt: "asc" },
    });

    // Also fetch continuous Day+Night runs on that date from other shifts (if not already planned under shiftId)
    const otherContinuousPlans = await db.tapePlantPlan.findMany({
      where: {
        date,
        isDayNight: true,
        shiftId: { not: shiftId },
      },
      orderBy: { createdAt: "asc" },
    });

    const existingQualities = new Set(shiftPlans.map((p) => (p.recipeQuality || "").trim()));
    const seenContinuous = new Set<string>();
    const unlistedContinuous = otherContinuousPlans.filter((cp) => {
      const key = (cp.recipeQuality || "").trim();
      if (!key || existingQualities.has(key) || seenContinuous.has(key)) return false;
      seenContinuous.add(key);
      return true;
    });

    // Final deduplicated list of plans for this shift
    const plans = [...shiftPlans, ...unlistedContinuous];

    // Build per-recipe post-production entries by aligning with planned recipes
    const savedEntries = Array.isArray(record?.entries) ? (record.entries as any[]) : [];

    let entries: any[] = [];

    if (plans.length > 0) {
      const mappedQualities = new Set<string>();
      entries = plans
        .filter((plan) => {
          const key = (plan.recipeQuality || "").trim();
          if (!key || mappedQualities.has(key)) return false;
          mappedQualities.add(key);
          return true;
        })
        .map((plan, idx) => {
          const matchingEntry =
            savedEntries.find((e) => e.planId === plan.id || e.id === plan.id) ||
            savedEntries.find((e) => e.recipeQuality === plan.recipeQuality) ||
            savedEntries[idx];

          const plannedKg = plan.plannedQtyKg ?? 0;
          const doneKg =
            matchingEntry?.productionDoneKg !== undefined &&
            matchingEntry?.productionDoneKg !== null &&
            matchingEntry?.productionDoneKg !== ""
              ? Number(matchingEntry.productionDoneKg)
              : "";
          const wasteKg =
            matchingEntry?.wasteKg !== undefined &&
            matchingEntry?.wasteKg !== null &&
            matchingEntry?.wasteKg !== ""
              ? Number(matchingEntry.wasteKg)
              : "";
          const numDone = Number(doneKg) || 0;
          const numWaste = Number(wasteKg) || 0;
          const gapKg = plannedKg - numDone;
          const netKg = numDone - numWaste;
          const wastePercent =
            matchingEntry?.wastePercent !== undefined &&
            matchingEntry?.wastePercent !== null &&
            matchingEntry?.wastePercent !== ""
              ? matchingEntry.wastePercent
              : numDone > 0
              ? Number(((numWaste / numDone) * 100).toFixed(2))
              : "";

          return {
            id: plan.id,
            planId: plan.id,
            recipeQuality: plan.recipeQuality,
            plannedProductionKg: plannedKg,
            productionDoneKg: doneKg,
            gapKg,
            wasteKg,
            wastePercent,
            netProductionKg: netKg,
            remarks: matchingEntry?.remarks || "",
          };
        });
    }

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
    const { date, shiftId, entries, status, recipeQuality, plannedProductionKg, productionDoneKg, wasteKg, wastePercent, operatorName, operatorId } = body;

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
      // Find all active plans on this date to resolve shiftId for each entry
      const allPlans = await db.tapePlantPlan.findMany({
        where: { date },
      });

      const defaultShift = await db.shift.findFirst({ where: { isActive: true }, orderBy: { name: "asc" } });
      const fallbackShiftId = defaultShift?.id || "shift_day";

      // Group entries by their shiftId
      const entriesByShift = new Map<string, any[]>();
      for (const e of entries) {
        const matchingPlan = allPlans.find((p) => p.id === e.planId || p.id === e.id || p.recipeQuality === e.recipeQuality);
        const targetShiftId = e.shiftId || matchingPlan?.shiftId || fallbackShiftId;
        if (!entriesByShift.has(targetShiftId)) {
          entriesByShift.set(targetShiftId, []);
        }
        entriesByShift.get(targetShiftId)!.push(e);
      }

      const results = [];
      for (const [targetShiftId, shiftEntries] of entriesByShift.entries()) {
        let totalPlanned = 0;
        let totalDone = 0;
        let totalWaste = 0;

        const processed = shiftEntries.map((e, index) => {
          const plannedKg = Number(e.plannedProductionKg) || 0;
          const doneKg = e.productionDoneKg !== "" && e.productionDoneKg !== null && e.productionDoneKg !== undefined ? Number(e.productionDoneKg) : 0;
          const waste = e.wasteKg !== "" && e.wasteKg !== null && e.wasteKg !== undefined ? Number(e.wasteKg) : 0;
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
          };
        });

        const totalGap = totalPlanned - totalDone;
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

    const totalGap = totalPlanned - totalDone;
    const totalNet = totalDone - totalWaste;
    const totalWastePct = totalDone > 0 ? Number(((totalWaste / totalDone) * 100).toFixed(2)) : (wastePercent ? Number(wastePercent) : null);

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
