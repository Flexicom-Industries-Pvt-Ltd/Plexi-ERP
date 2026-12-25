import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireLoomApiPermission } from "@/lib/loom/permissions";
import { getTotalFactoryLooms } from "@/lib/loom/loom-config";
import { emitProductionSync } from "@/lib/realtime/production-bus";
import { resolveQualityFromCatalog } from "@/lib/master-data/quality-utils";
import {
  BOBBIN_WEIGHT_KG,
  CRATE_WEIGHT_KG,
  BOBBINS_PER_CRATE,
} from "@/lib/tape-plant/bobbin-stock";

export const dynamic = "force-dynamic";
export const revalidate = 0;

import {
  LoomIssueAllocationEntry,
  RecipeLoomSummaryItem,
  LoomMachineSummaryItem,
} from "@/lib/loom/loom-summary-types";

export type { LoomIssueAllocationEntry, RecipeLoomSummaryItem, LoomMachineSummaryItem };

export async function GET(request: NextRequest) {
  const authResult = await requireLoomApiPermission("canRead");
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  const { searchParams } = new URL(request.url);
  const dateFilter = searchParams.get("date"); // YYYY-MM-DD or "ALL"
  const dateFrom = searchParams.get("dateFrom");
  const dateTo = searchParams.get("dateTo");
  const shiftFilter = searchParams.get("shiftId"); // shift ID or "ALL"
  const search = searchParams.get("search");
  const loomNumberFilter = searchParams.get("loomNumber");

  try {
    const TOTAL_LOOMS = await getTotalFactoryLooms();

    // 1. Fetch live Tape Plant Recipes, QualityMaster, Shifts, and Manual Loom Machine Mappings
    const [tapeRecipes, qualityMasters, shifts, mappings, bobbinIssuesRaw] = await Promise.all([
      db.tapePlantRecipe.findMany({
        where: { isActive: true },
        orderBy: [{ colorGroup: "asc" }, { code: "asc" }],
      }),
      db.qualityMaster.findMany({
        where: { isActive: true },
        select: { id: true, qualityId: true, code: true, aliases: true, reedSpaceCm: true, denier: true, colour: true, colorGroup: true },
      }),
      db.shift.findMany({
        where: { isActive: true },
        orderBy: { createdAt: "asc" },
      }),
      db.loomMachineMapping.findMany({
        where: { isActive: true },
        orderBy: [{ totalLooms: "desc" }, { colorGroup: "asc" }, { qualityCode: "asc" }],
      }),
      db.tapePlantBobbinIssue.findMany({
        where: { status: { not: "CANCELLED" } },
        include: {
          shift: { select: { id: true, name: true } },
        },
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      }),
    ]);

    // Build map of recipes for spec lookup (resolving canonical codes & aliases)
    const recipeSpecMap = new Map<string, typeof tapeRecipes[0]>();
    tapeRecipes.forEach((r) => {
      recipeSpecMap.set(r.code.toLowerCase().trim(), r);
    });
    const findSpec = (qCode: string) => {
      const direct = recipeSpecMap.get(qCode.toLowerCase().trim());
      if (direct) return direct;
      const qm = resolveQualityFromCatalog(qCode, qualityMasters);
      if (qm) {
        return recipeSpecMap.get(qm.code.toLowerCase().trim()) || tapeRecipes.find((r) => r.qualityMasterId === qm.id);
      }
      return undefined;
    };

    // Filter bobbin issues if date/shift filter specified
    let filteredBobbinIssues = bobbinIssuesRaw;
    if (dateFilter && dateFilter !== "ALL") {
      filteredBobbinIssues = filteredBobbinIssues.filter((i) => i.date === dateFilter);
    } else if (dateFrom && dateTo) {
      filteredBobbinIssues = filteredBobbinIssues.filter((i) => i.date >= dateFrom && i.date <= dateTo);
    } else if (dateFrom) {
      filteredBobbinIssues = filteredBobbinIssues.filter((i) => i.date >= dateFrom);
    } else if (dateTo) {
      filteredBobbinIssues = filteredBobbinIssues.filter((i) => i.date <= dateTo);
    }

    if (shiftFilter && shiftFilter !== "ALL") {
      filteredBobbinIssues = filteredBobbinIssues.filter((i) => i.shiftId === shiftFilter);
    }

    // Available dates list
    const availableDates = Array.from(new Set(bobbinIssuesRaw.map((i) => i.date))).sort().reverse().slice(0, 45);

    // 2. Flatten all multi-loom allocations and single-loom issues into normalized transactions
    const normalizedAllocations: LoomIssueAllocationEntry[] = [];

    for (const issue of filteredBobbinIssues) {
      const shiftName = issue.shift?.name || issue.shiftName || "General Shift";
      const recipe = (issue.recipeQuality || "").trim();
      if (!recipe) continue;

      const multiAllocations = Array.isArray(issue.loomAllocations) ? (issue.loomAllocations as any[]) : [];

      if (multiAllocations.length > 0) {
        for (const alloc of multiAllocations) {
          const lNum = alloc.loomNumber ? Number(alloc.loomNumber) : null;
          const lIdent = alloc.loomIdentifier || (lNum ? `Loom #${lNum}` : "Loom Shed");
          const cCount = Number(alloc.crateCount) || 0;
          if (cCount <= 0) continue;

          const bCount = alloc.bobbinCount ? Number(alloc.bobbinCount) : Number((cCount * BOBBINS_PER_CRATE).toFixed(2));
          const wKg = alloc.weightKg ? Number(alloc.weightKg) : Number((cCount * CRATE_WEIGHT_KG).toFixed(2));

          normalizedAllocations.push({
            issueId: issue.id,
            slipNumber: issue.slipNumber,
            date: issue.date,
            shiftId: issue.shiftId || "shift_day",
            shiftName,
            recipeQuality: recipe,
            loomNumber: lNum,
            loomIdentifier: lIdent,
            crateCount: cCount,
            bobbinCount: bCount,
            weightKg: wKg,
            issuedBy: issue.issuedBy,
            receivedBy: issue.receivedBy,
            remarks: alloc.remarks || issue.remarks,
          });
        }
      } else {
        const lNum = issue.loomNumber ? Number(issue.loomNumber) : null;
        const lIdent = issue.loomIdentifier || (lNum ? `Loom #${lNum}` : "Loom Shed");
        const cCount = Number(issue.crateCount) || 0;
        const bCount = Number(issue.bobbinCount) || Number((cCount * BOBBINS_PER_CRATE).toFixed(2));
        const wKg = Number(issue.weightKg) || Number((cCount * CRATE_WEIGHT_KG).toFixed(2));

        normalizedAllocations.push({
          issueId: issue.id,
          slipNumber: issue.slipNumber,
          date: issue.date,
          shiftId: issue.shiftId || "shift_day",
          shiftName,
          recipeQuality: recipe,
          loomNumber: lNum,
          loomIdentifier: lIdent,
          crateCount: cCount,
          bobbinCount: bCount,
          weightKg: wKg,
          issuedBy: issue.issuedBy,
          receivedBy: issue.receivedBy,
          remarks: issue.remarks,
        });
      }
    }

    // 3. Build Recipe-Wise Summary Map using Authoritative LoomMachineMapping + Bobbin Issues
    const recipeMap = new Map<string, {
      recipeQuality: string;
      colorGroup: string;
      colour: string;
      denier: number | null;
      tapeWidth: number | null;
      bobbinMarking: string;
      reedSpaceCm: number | null;
      mesh: string;
      assignedLoomsSet: Set<number>;
      assignedLoomIdentsSet: Set<string>;
      allocationDate: string | null;
      activeShiftsSet: Set<string>;
      totalCrates: number;
      totalBobbins: number;
      totalWeightKg: number;
      latestDate: string;
      issuesCount: number;
      issuersSet: Set<string>;
      receiversSet: Set<string>;
      recentIssues: any[];
    }>();

    // First populate from LoomMachineMapping (manual assignments with assigned looms)
    for (const mapping of mappings) {
      const q = mapping.qualityCode;
      const matchedSpec = findSpec(q);
      const qmMatch = resolveQualityFromCatalog(q, qualityMasters);
      const looms = (mapping.loomNumbers || []).filter((n) => typeof n === "number" && n >= 1 && n <= TOTAL_LOOMS);
      if (looms.length === 0) continue; // Don't include empty recipe mappings

      recipeMap.set(q, {
        recipeQuality: q,
        colorGroup: mapping.colorGroup || matchedSpec?.colorGroup || "Standard",
        colour: mapping.colour || matchedSpec?.colour || "White",
        denier: mapping.denier ?? matchedSpec?.denier ?? qmMatch?.denier ?? null,
        tapeWidth: mapping.tapeWidth ?? matchedSpec?.tapeWidth ?? null,
        bobbinMarking: mapping.bobbinMarking || matchedSpec?.bobbinMarking || "Bobbin Issue",
        reedSpaceCm: mapping.reedSpaceCm ?? qmMatch?.reedSpaceCm ?? null,
        mesh: mapping.mesh || "Standard",
        assignedLoomsSet: new Set<number>(looms),
        assignedLoomIdentsSet: new Set<string>(looms.map((n) => `Loom #${n}`)),
        allocationDate: mapping.allocationDate || null,
        activeShiftsSet: new Set<string>(mapping.activeShifts || []),
        totalCrates: 0,
        totalBobbins: 0,
        totalWeightKg: 0,
        latestDate: "",
        issuesCount: 0,
        issuersSet: new Set<string>(),
        receiversSet: new Set<string>(),
        recentIssues: [],
      });
    }

    // Next aggregate bobbin issue allocations into the recipeMap (resolve via QualityMaster aliases if needed)
    for (const alloc of normalizedAllocations) {
      const q = alloc.recipeQuality;
      let entry = recipeMap.get(q);
      if (!entry) {
        const qm = resolveQualityFromCatalog(q, qualityMasters);
        if (qm) {
          for (const [, candidate] of recipeMap) {
            const cQm = resolveQualityFromCatalog(candidate.recipeQuality, qualityMasters);
            if (cQm?.id === qm.id) {
              entry = candidate;
              break;
            }
          }
        }
      }
      if (!entry) continue; // Only aggregate into active manual recipe allocations

      if (alloc.loomNumber && alloc.loomNumber >= 1 && alloc.loomNumber <= TOTAL_LOOMS) {
        if (entry.assignedLoomsSet.has(alloc.loomNumber)) {
          entry.totalCrates += alloc.crateCount;
          entry.totalBobbins += alloc.bobbinCount;
          entry.totalWeightKg += alloc.weightKg;
          entry.activeShiftsSet.add(alloc.shiftName);
          entry.issuesCount += 1;
          if (alloc.date && (!entry.latestDate || alloc.date > entry.latestDate)) {
            entry.latestDate = alloc.date;
          }
          if (alloc.issuedBy) entry.issuersSet.add(alloc.issuedBy);
          if (alloc.receivedBy) entry.receiversSet.add(alloc.receivedBy);

          if (entry.recentIssues.length < 5) {
            entry.recentIssues.push({
              slipNumber: alloc.slipNumber,
              date: alloc.date,
              shiftName: alloc.shiftName,
              crateCount: alloc.crateCount,
              weightKg: alloc.weightKg,
              loomIdentifier: alloc.loomIdentifier,
            });
          }
        }
      }
    }

    const allRecipeSummaries: RecipeLoomSummaryItem[] = Array.from(recipeMap.values())
      .filter((r) => r.assignedLoomsSet.size > 0)
      .map((r) => ({
        recipeQuality: r.recipeQuality,
        totalLoomsCount: r.assignedLoomsSet.size,
        assignedLooms: Array.from(r.assignedLoomsSet).sort((a, b) => a - b),
        assignedLoomIdentifiers: Array.from(r.assignedLoomsSet).sort((a, b) => a - b).map((n) => `Loom #${n}`),
        allocationDate: r.allocationDate,
        activeShifts: Array.from(r.activeShiftsSet),
        totalCratesIssued: Number(r.totalCrates.toFixed(2)),
        totalBobbinsIssued: Number(r.totalBobbins.toFixed(2)),
        totalWeightIssuedKg: Number(r.totalWeightKg.toFixed(2)),
        latestIssueDate: r.latestDate || r.allocationDate || "Assigned",
        issuesCount: r.issuesCount,
        issuers: Array.from(r.issuersSet),
        receivers: Array.from(r.receiversSet),
        recentIssues: r.recentIssues,
      }));

    // Sort recipes by assigned looms count descending, then quality code
    allRecipeSummaries.sort((a, b) => b.totalLoomsCount - a.totalLoomsCount || a.recipeQuality.localeCompare(b.recipeQuality));

    // 4. Build Loom-Wise Summary (Looms 1 to 91) strictly based on Authoritative Manual Mappings
    const loomSummaries: LoomMachineSummaryItem[] = [];

    // Map each loom 1..91 to its assigned mapping
    const loomToMappingMap = new Map<number, typeof mappings[0]>();
    for (const m of mappings) {
      for (const num of m.loomNumbers || []) {
        if (num >= 1 && num <= TOTAL_LOOMS && !loomToMappingMap.has(num)) {
          loomToMappingMap.set(num, m);
        }
      }
    }

    for (let loomNo = 1; loomNo <= TOTAL_LOOMS; loomNo++) {
      const assignedMapping = loomToMappingMap.get(loomNo);
      const isActive = Boolean(assignedMapping);
      const activeRecipe = assignedMapping ? assignedMapping.qualityCode : null;
      const allRecipes = activeRecipe ? [activeRecipe] : [];

      const loomAllocs = isActive
        ? normalizedAllocations.filter((a) => {
            if (a.loomNumber !== loomNo) return false;
            if (a.recipeQuality.toLowerCase() === activeRecipe?.toLowerCase()) return true;
            const aQm = resolveQualityFromCatalog(a.recipeQuality, qualityMasters);
            const rQm = resolveQualityFromCatalog(activeRecipe, qualityMasters);
            return Boolean(aQm && rQm && aQm.id === rQm.id);
          })
        : [];

      const totalCrates = loomAllocs.reduce((sum, a) => sum + a.crateCount, 0);
      const totalBobbins = loomAllocs.reduce((sum, a) => sum + a.bobbinCount, 0);
      const totalWeightKg = loomAllocs.reduce((sum, a) => sum + a.weightKg, 0);

      const latestAlloc = loomAllocs[0] || null;
      const assignedSpec = assignedMapping ? findSpec(assignedMapping.qualityCode) : undefined;
      const assignedQm = assignedMapping ? resolveQualityFromCatalog(assignedMapping.qualityCode, qualityMasters) : null;

      const resolvedDenier = assignedMapping?.denier ?? assignedSpec?.denier ?? assignedQm?.denier;
      const resolvedSize = assignedMapping?.reedSpaceCm
        ? `${assignedMapping.reedSpaceCm * 10}`
        : assignedQm?.reedSpaceCm
          ? `${assignedQm.reedSpaceCm * 10}`
          : assignedMapping?.tapeWidth
            ? `${assignedMapping.tapeWidth}`
            : assignedSpec?.spacerSize
              ? `${assignedSpec.spacerSize * 10}`
              : assignedSpec?.tapeWidth
                ? `${assignedSpec.tapeWidth}`
                : null;

      loomSummaries.push({
        loomNumber: loomNo,
        loomIdentifier: `Loom #${loomNo}`,
        isActive,
        activeRecipe,
        size: resolvedSize,
        denier: resolvedDenier ?? null,
        reedSpaceCm: assignedMapping?.reedSpaceCm ?? null,
        allocationDate: assignedMapping?.allocationDate || null,
        activeShifts: assignedMapping?.activeShifts || [],
        allRecipes,
        totalCrates: Number(totalCrates.toFixed(2)),
        totalBobbins: Number(totalBobbins.toFixed(2)),
        totalWeightKg: Number(totalWeightKg.toFixed(2)),
        latestDate: latestAlloc ? latestAlloc.date : (assignedMapping?.allocationDate || (assignedMapping ? "Assigned" : null)),
        latestShiftName: latestAlloc ? latestAlloc.shiftName : (assignedMapping?.activeShifts?.length ? assignedMapping.activeShifts.join(", ") : null),
        lastIssuedBy: latestAlloc?.issuedBy || null,
        lastReceivedBy: latestAlloc?.receivedBy || null,
        allocationsCount: loomAllocs.length,
        recentIssues: loomAllocs.slice(0, 3).map((a) => ({
          slipNumber: a.slipNumber,
          date: a.date,
          shiftName: a.shiftName,
          recipeQuality: a.recipeQuality,
          crateCount: a.crateCount,
          weightKg: a.weightKg,
        })),
      });
    }

    // 5. Compute Grand KPIs
    const activeLoomsCount = loomSummaries.filter((l) => l.isActive).length;
    const idleLoomsCount = TOTAL_LOOMS - activeLoomsCount;
    const totalCratesDispatched = loomSummaries.reduce((sum, l) => sum + l.totalCrates, 0);
    const totalBobbinsDispatched = loomSummaries.reduce((sum, l) => sum + l.totalBobbins, 0);
    const totalWeightDispatchedKg = loomSummaries.reduce((sum, l) => sum + l.totalWeightKg, 0);

    // Filter results if search query or loom filter provided
    let filteredRecipes = allRecipeSummaries;
    let filteredLooms = loomSummaries;

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      filteredRecipes = allRecipeSummaries.filter(
        (r) =>
          r.recipeQuality.toLowerCase().includes(q) ||
          r.assignedLooms.some((n) => String(n).includes(q)) ||
          r.assignedLoomIdentifiers.some((ident) => ident.toLowerCase().includes(q))
      );

      filteredLooms = loomSummaries.filter(
        (l) =>
          String(l.loomNumber).includes(q) ||
          l.loomIdentifier.toLowerCase().includes(q) ||
          (l.activeRecipe && l.activeRecipe.toLowerCase().includes(q)) ||
          l.allRecipes.some((rec) => rec.toLowerCase().includes(q))
      );
    }

    if (loomNumberFilter && !isNaN(Number(loomNumberFilter))) {
      const targetNo = Number(loomNumberFilter);
      filteredLooms = loomSummaries.filter((l) => l.loomNumber === targetNo);
      filteredRecipes = allRecipeSummaries.filter((r) => r.assignedLooms.includes(targetNo));
    }

    // Construct backward-compatible qualities array for existing print/export helpers
    const backwardQualities = filteredRecipes.map((r, idx) => {
      const m = mappings.find((mapping) => mapping.qualityCode.toLowerCase() === r.recipeQuality.toLowerCase());
      const spec = recipeSpecMap.get(r.recipeQuality.toLowerCase());
      return {
        id: m?.id || `recipe-${idx}`,
        qualityCode: r.recipeQuality,
        colorGroup: m?.colorGroup || spec?.colorGroup || "Standard",
        colour: m?.colour || spec?.colour || "White",
        denier: m?.denier ?? spec?.denier ?? null,
        tapeWidth: m?.tapeWidth ?? spec?.tapeWidth ?? null,
        bobbinMarking: m?.bobbinMarking || spec?.bobbinMarking || "Bobbin Issue",
        reedSpaceCm: m?.reedSpaceCm ?? null,
        mesh: m?.mesh || "Standard",
        targetPpm: m?.targetPpm ?? null,
        remarks: m?.remarks || null,
        loomNumbers: r.assignedLooms,
        totalLooms: r.totalLoomsCount,
        status: (r.totalLoomsCount > 0 ? "RUNNING" : "STANDBY") as "RUNNING" | "STANDBY",
        lastRunDate: r.latestIssueDate,
        latestOperator: r.issuers[0] || null,
        activeShifts: r.activeShifts,
        actualOutputKg: r.totalWeightIssuedKg,
      };
    });

    // Construct 91 matrix nodes
    const loomMatrixNodes = loomSummaries.map((l) => {
      const m = loomToMappingMap.get(l.loomNumber);
      return {
        loomNumber: l.loomNumber,
        isAllocated: l.isActive,
        qualityId: m?.id || (l.activeRecipe ? `quality-${l.loomNumber}` : null),
        qualityCode: l.activeRecipe,
        colorGroup: m?.colorGroup || (l.isActive ? "Active" : "Idle"),
        colour: m?.colour || (l.isActive ? "Assigned" : "Unassigned"),
        denier: m?.denier ?? null,
        tapeWidth: m?.tapeWidth ?? null,
        reedSpaceCm: m?.reedSpaceCm ?? null,
        bobbinMarking: m?.bobbinMarking || (l.isActive ? `${l.totalCrates} Crates` : "Idle"),
        status: (l.isActive ? "RUNNING" : "UNALLOCATED") as "RUNNING" | "UNALLOCATED",
        latestOperator: l.lastIssuedBy,
        activeShifts: l.latestShiftName ? [l.latestShiftName] : [],
      };
    });

    return NextResponse.json({
      selectedDate: dateFilter || "ALL",
      selectedShiftId: shiftFilter || "ALL",
      availableDates,
      availableShifts: shifts.map((s) => ({
        id: s.id,
        name: s.name,
        startTime: s.startTime,
        endTime: s.endTime,
      })),
      availableRecipes: tapeRecipes.map((r) => {
        const matchingMapping = mappings.find((m) => m.qualityCode.toLowerCase() === r.code.toLowerCase());
        const resolvedSize = matchingMapping?.reedSpaceCm ? `${matchingMapping.reedSpaceCm * 10}` : r.spacerSize ? `${r.spacerSize * 10}` : r.tapeWidth ? `${r.tapeWidth}` : "";
        const resolvedReedSpace = matchingMapping?.reedSpaceCm ?? r.spacerSize ?? null;
        return {
          id: r.id,
          code: r.code,
          tapeType: r.tapeType,
          colorGroup: r.colorGroup,
          colour: r.colour,
          denier: r.denier,
          tapeWidth: r.tapeWidth,
          spacerSize: r.spacerSize,
          reedSpaceCm: resolvedReedSpace,
          size: resolvedSize,
          bobbinMarking: r.bobbinMarking,
        };
      }),
      recipeSummaries: filteredRecipes,
      loomSummaries: filteredLooms,
      qualities: backwardQualities,
      loomMatrix: loomMatrixNodes,
      kpis: {
        totalLooms: TOTAL_LOOMS,
        activeLoomsCount,
        idleLoomsCount,
        uniqueRecipesCount: filteredRecipes.length,
        totalCratesDispatched: Number(totalCratesDispatched.toFixed(2)),
        totalBobbinsDispatched: Number(totalBobbinsDispatched.toFixed(2)),
        totalWeightDispatchedKg: Number(totalWeightDispatchedKg.toFixed(2)),
        totalIssueSlipsCount: filteredBobbinIssues.length,
        totalFactoryLooms: TOTAL_LOOMS,
        totalAllocatedLooms: activeLoomsCount,
        totalRunningLooms: activeLoomsCount,
        totalPlannedLooms: 0,
        totalStandbyLooms: idleLoomsCount,
        totalUnallocatedLooms: idleLoomsCount,
        runningQualitiesCount: filteredRecipes.length,
        plannedQualitiesCount: 0,
        totalQualitiesCount: filteredRecipes.length,
        totalTapePlannedKg: 0,
        totalTapeProducedKg: Number(totalWeightDispatchedKg.toFixed(2)),
      },
    });
  } catch (error: any) {
    console.error("Error fetching loom summary:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to fetch loom summary" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const authResult = await requireLoomApiPermission("canUpdate");
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  try {
    const body = await request.json();
    const { action, loomNumber, qualityCode, loomNumbers, date, shifts } = body;
    const TOTAL_LOOMS = await getTotalFactoryLooms();

    const cleanDate = typeof date === "string" && date.trim() ? date.trim() : null;
    const cleanShifts = Array.isArray(shifts)
      ? shifts.map((s: any) => String(s).trim()).filter(Boolean)
      : typeof shifts === "string" && shifts.trim()
      ? [shifts.trim()]
      : [];

    const notifySync = (act: string) => {
      emitProductionSync({
        module: "loom",
        sheet: "summary",
        action: act,
        user: {
          name: authResult.session?.user?.name || "Floor Admin",
          email: authResult.session?.user?.email || undefined,
          role: (authResult.session?.user as any)?.roleName || (authResult.session?.user as any)?.role || "Staff",
        },
      });
    };

    // Action: Reset all loom assignments to blank
    if (action === "RESET_ALL_MAPPINGS") {
      const delAuth = await requireLoomApiPermission("canDelete");
      if (!delAuth.ok) {
        return NextResponse.json({ error: delAuth.error }, { status: delAuth.status });
      }
      await db.loomMachineMapping.updateMany({
        data: { loomNumbers: [], totalLooms: 0, allocationDate: null, activeShifts: [] },
      });
      notifySync("RESET");
      return NextResponse.json({
        success: true,
        message: "All circular loom assignments have been reset to blank (Idle).",
      });
    }

    // Action: Delete all loom assignments for a specific recipe quality
    if (action === "DELETE_RECIPE_MAPPING" || action === "CLEAR_RECIPE_LOOMS") {
      const delAuth = await requireLoomApiPermission("canDelete");
      if (!delAuth.ok) {
        return NextResponse.json({ error: delAuth.error }, { status: delAuth.status });
      }
      if (!qualityCode || typeof qualityCode !== "string") {
        return NextResponse.json({ error: "Quality Code is required." }, { status: 400 });
      }

      const cleanCode = qualityCode.trim();
      await db.loomMachineMapping.updateMany({
        where: { qualityCode: { equals: cleanCode, mode: "insensitive" } },
        data: { loomNumbers: [], totalLooms: 0, allocationDate: null, activeShifts: [] },
      });

      notifySync("CLEAR");
      return NextResponse.json({
        success: true,
        message: `Deleted loom assignment for quality "${cleanCode}".`,
      });
    }

    // Action 1: Assign a single loom to a quality (or unassign if qualityCode is empty)
    if (action === "ASSIGN_LOOM") {
      const lNum = Number(loomNumber);
      if (isNaN(lNum) || lNum < 1 || lNum > TOTAL_LOOMS) {
        return NextResponse.json({ error: `Invalid loom number: ${loomNumber}. Must be between 1 and ${TOTAL_LOOMS}.` }, { status: 400 });
      }

      if (!qualityCode || typeof qualityCode !== "string" || !qualityCode.trim()) {
        // Unassign loom
        const delAuth = await requireLoomApiPermission("canDelete");
        if (!delAuth.ok) {
          return NextResponse.json({ error: delAuth.error }, { status: delAuth.status });
        }
        const existingMappings = await db.loomMachineMapping.findMany({
          where: { loomNumbers: { has: lNum } },
        });

        for (const m of existingMappings) {
          const updatedLooms = m.loomNumbers.filter((n) => n !== lNum);
          await db.loomMachineMapping.update({
            where: { id: m.id },
            data: { loomNumbers: updatedLooms, totalLooms: updatedLooms.length },
          });
        }

        notifySync("UNASSIGN");
        return NextResponse.json({
          success: true,
          message: `Loom #${lNum} has been unassigned and set to Idle.`,
        });
      }

      const cleanCode = qualityCode.trim();

      // Guard: Check if loom is already occupied by another quality
      const occupiedByOther = await db.loomMachineMapping.findFirst({
        where: {
          loomNumbers: { has: lNum },
          qualityCode: { not: cleanCode },
        },
      });

      if (occupiedByOther) {
        return NextResponse.json({
          error: `Cannot assign Loom #${lNum} because it is currently occupied by "${occupiedByOther.qualityCode}". Please unassign it first to free the machine.`,
        }, { status: 400 });
      }

      // Find or create mapping for this quality
      let targetMapping = await db.loomMachineMapping.findUnique({
        where: { qualityCode: cleanCode },
      });

      if (!targetMapping) {
        const recipe = await db.tapePlantRecipe.findFirst({
          where: { code: { equals: cleanCode, mode: "insensitive" } },
        });

        targetMapping = await db.loomMachineMapping.create({
          data: {
            qualityCode: cleanCode,
            tapePlantRecipeId: recipe?.id || null,
            colorGroup: recipe?.colorGroup || "Standard",
            colour: recipe?.colour || "White",
            denier: recipe?.denier ?? null,
            tapeWidth: recipe?.tapeWidth ?? null,
            bobbinMarking: recipe?.bobbinMarking || "Bobbin Issue",
            loomNumbers: [lNum],
            totalLooms: 1,
            allocationDate: cleanDate,
            activeShifts: cleanShifts,
            isActive: true,
          },
        });
      } else {
        // Add lNum to targetMapping
        const targetLooms = Array.from(new Set([...(targetMapping.loomNumbers || []), lNum])).sort((a, b) => a - b);
        const updateData: any = {
          loomNumbers: targetLooms,
          totalLooms: targetLooms.length,
          isActive: true,
        };
        if (cleanDate !== null) updateData.allocationDate = cleanDate;
        if (cleanShifts.length > 0) updateData.activeShifts = cleanShifts;

        await db.loomMachineMapping.update({
          where: { id: targetMapping.id },
          data: updateData,
        });
      }

      notifySync("ASSIGN");
      return NextResponse.json({
        success: true,
        message: `Loom #${lNum} successfully assigned to quality "${cleanCode}".`,
      });
    }

    // Action 2: Unassign single loom
    if (action === "UNASSIGN_LOOM") {
      const lNum = Number(loomNumber);
      if (isNaN(lNum) || lNum < 1 || lNum > TOTAL_LOOMS) {
        return NextResponse.json({ error: `Invalid loom number: ${loomNumber}.` }, { status: 400 });
      }

      const existingMappings = await db.loomMachineMapping.findMany({
        where: { loomNumbers: { has: lNum } },
      });

      for (const m of existingMappings) {
        const updatedLooms = m.loomNumbers.filter((n) => n !== lNum);
        await db.loomMachineMapping.update({
          where: { id: m.id },
          data: { loomNumbers: updatedLooms, totalLooms: updatedLooms.length },
        });
      }

      notifySync("UNASSIGN");
      return NextResponse.json({
        success: true,
        message: `Loom #${lNum} set to Idle.`,
      });
    }

    // Action 3: Assign a list of looms to a quality in bulk (strictly rejecting pre-occupied looms)
    if (action === "ASSIGN_RECIPE_LOOMS") {
      if (!qualityCode || typeof qualityCode !== "string" || !qualityCode.trim()) {
        return NextResponse.json({ error: "Quality Code is required." }, { status: 400 });
      }

      const cleanCode = qualityCode.trim();
      const sanitizedLooms: number[] = Array.isArray(loomNumbers)
        ? Array.from(
            new Set(
              loomNumbers
                .map((n: any) => Number(n))
                .filter((n: number) => !isNaN(n) && n >= 1 && n <= TOTAL_LOOMS)
            )
          ).sort((a: number, b: number) => a - b)
        : [];

      // Guard: Check if any requested loom is already occupied by ANOTHER recipe
      const otherMappings = await db.loomMachineMapping.findMany({
        where: {
          qualityCode: { not: cleanCode },
        },
      });

      for (const other of otherMappings) {
        const conflicts = (other.loomNumbers || []).filter((num) => sanitizedLooms.includes(num));
        if (conflicts.length > 0) {
          return NextResponse.json({
            error: `Cannot assign Loom(s) ${conflicts.map((n) => `#${n}`).join(", ")} because they are already occupied by "${other.qualityCode}". Please unassign them from "${other.qualityCode}" first.`,
          }, { status: 400 });
        }
      }

      // Find or create target mapping
      let targetMapping = await db.loomMachineMapping.findUnique({
        where: { qualityCode: cleanCode },
      });

      if (!targetMapping) {
        const recipe = await db.tapePlantRecipe.findFirst({
          where: { code: { equals: cleanCode, mode: "insensitive" } },
        });

        targetMapping = await db.loomMachineMapping.create({
          data: {
            qualityCode: cleanCode,
            tapePlantRecipeId: recipe?.id || null,
            colorGroup: recipe?.colorGroup || "Standard",
            colour: recipe?.colour || "White",
            denier: recipe?.denier ?? null,
            tapeWidth: recipe?.tapeWidth ?? null,
            bobbinMarking: recipe?.bobbinMarking || "Bobbin Issue",
            loomNumbers: sanitizedLooms,
            totalLooms: sanitizedLooms.length,
            allocationDate: cleanDate,
            activeShifts: cleanShifts,
            isActive: true,
          },
        });
      } else {
        const updateData: any = {
          loomNumbers: sanitizedLooms,
          totalLooms: sanitizedLooms.length,
          isActive: true,
        };
        if (cleanDate !== null) updateData.allocationDate = cleanDate;
        if (cleanShifts.length > 0) updateData.activeShifts = cleanShifts;

        await db.loomMachineMapping.update({
          where: { id: targetMapping.id },
          data: updateData,
        });
      }

      notifySync("ALLOCATE");
      return NextResponse.json({
        success: true,
        message: `Allocated ${sanitizedLooms.length} looms to quality "${cleanCode}".`,
      });
    }

    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
  } catch (error: any) {
    console.error("Error in Loom Summary assignment:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to update loom assignment" },
      { status: 500 }
    );
  }
}
