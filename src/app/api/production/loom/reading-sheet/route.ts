import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { Prisma } from "@/generated/prisma";
import { db } from "@/lib/db";
import { requireLoomApiPermission } from "@/lib/loom/permissions";
import { logAudit } from "@/lib/audit-logger";
import { withResourceLock } from "@/lib/concurrency-lock";
import { emitProductionSync } from "@/lib/realtime/production-bus";
import { triggerOpportunisticPhotoPrune } from "@/lib/production/photo-retention";
import { approvedSheetLockedResponse, isSheetApproved } from "@/lib/production/approval-lock";
import { getNormalizedShiftCandidates } from "@/lib/loom/reading-sheet-google-docs-sync";
import {
  SyncableReadingEntry,
  selectReadingEntriesForRollSync,
  syncReadingEntriesToRollCutting,
} from "@/lib/loom/sync-reading-to-roll-cutting";
import { getTotalFactoryLooms } from "@/lib/loom/loom-config";
import {
  LoomReadingEntryItem,
  IntervalKpiSummary,
  computeIntervalDeltas,
  computeLoomEfficiency,
  countUniqueLoomStatuses,
  DEFAULT_TIME_SLOTS,
  DEFAULT_INITIAL_SLOT,
  ESTIMATED_KG_PER_METER,
} from "@/lib/loom/loom-reading-types";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function safeTrimText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function safeNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

export async function GET(request: NextRequest) {
  triggerOpportunisticPhotoPrune();
  const authResult = await requireLoomApiPermission("canRead");
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  const { searchParams } = new URL(request.url);
  const dateParam = searchParams.get("date") || new Date().toISOString().slice(0, 10);
  const shiftNameParam = searchParams.get("shiftName") || "DAY";
  const search = searchParams.get("search")?.toLowerCase().trim() || "";

  try {
    const TOTAL_FACTORY_LOOMS = await getTotalFactoryLooms();
    const candidateShiftNames = getNormalizedShiftCandidates(shiftNameParam);

    // 1. Fetch available shifts, operators, active loom mappings, tape recipes, and existing sheet concurrently
    const [shifts, operators, mappings, tapeRecipes, existingSheet] = await Promise.all([
      db.shift.findMany({
        where: { isActive: true },
        orderBy: { name: "asc" },
      }),
      db.operator.findMany({
        where: { isActive: true },
        orderBy: [{ section: "asc" }, { name: "asc" }],
      }),
      db.loomMachineMapping.findMany({
        where: { isActive: true },
        orderBy: [{ colorGroup: "asc" }, { qualityCode: "asc" }],
      }),
      db.tapePlantRecipe.findMany({
        where: { isActive: true },
        orderBy: [{ colorGroup: "asc" }, { code: "asc" }],
      }),
      db.loomReadingSheet.findFirst({
        where: {
          date: dateParam,
          shiftName: { in: candidateShiftNames, mode: "insensitive" },
        },
        include: {
          entries: {
            orderBy: { loomNumber: "asc" },
          },
        },
      }),
    ]);

    // Build map of allocated loom specifications (quality, size/reed space, denier)
    const loomAllocationMap = new Map<number, {
      qualityCode: string;
      denier: string;
      size: string;
    }>();

    // Map recipes by code for spec lookup
    const recipeSpecMap = new Map<string, typeof tapeRecipes[0]>();
    tapeRecipes.forEach((r) => {
      recipeSpecMap.set(r.code.toLowerCase().trim(), r);
    });

    for (const mapping of mappings) {
      const spec = recipeSpecMap.get(mapping.qualityCode.toLowerCase().trim());
      for (const num of mapping.loomNumbers) {
        const resolvedDenier = mapping.denier ? String(mapping.denier) : spec?.denier ? String(spec.denier) : "";
        const resolvedSize = mapping.reedSpaceCm ? String(mapping.reedSpaceCm * 10) : mapping.tapeWidth ? String(mapping.tapeWidth) : spec?.spacerSize ? String(spec.spacerSize * 10) : spec?.tapeWidth ? String(spec.tapeWidth) : "";

        loomAllocationMap.set(num, {
          qualityCode: mapping.qualityCode,
          denier: resolvedDenier,
          size: resolvedSize,
        });
      }
    }

    // 2. Build 1..91 entries list (supporting multi-row changeovers per loom)
    const entries: LoomReadingEntryItem[] = [];

    if (existingSheet && existingSheet.entries.length > 0) {
      const entryGroupMap = new Map<number, typeof existingSheet.entries>();
      existingSheet.entries.forEach((e) => {
        const list = entryGroupMap.get(e.loomNumber) || [];
        list.push(e);
        entryGroupMap.set(e.loomNumber, list);
      });

      for (let i = 1; i <= TOTAL_FACTORY_LOOMS; i++) {
        const loomExistingList = entryGroupMap.get(i);
        const alloc = loomAllocationMap.get(i);

        if (loomExistingList && loomExistingList.length > 0) {
          loomExistingList.sort((a, b) => (a.rowSequence || 1) - (b.rowSequence || 1));

          for (const existing of loomExistingList) {
            const quality = existing.qualityType || alloc?.qualityCode || "";
            const bdMinutes = existing.breakdownMinutes || 0;
            const { r1Prod, r2Prod, r3Prod, r4Prod, r5Prod, r6Prod, totalProduction } = computeIntervalDeltas(existing);
            const eff = computeLoomEfficiency(
              totalProduction,
              quality,
              bdMinutes,
              existingSheet.shiftHours || 12
            );

            entries.push({
              id: existing.id,
              loomNumber: i,
              rowSequence: existing.rowSequence || 1,
              operatorName: existing.operatorName || "",
              size: existing.size || alloc?.size || "",
              denier: existing.denier || alloc?.denier || "",
              qualityType: quality,
              initialReading: existing.initialReading,
              r1Reading: existing.r1Reading,
              r1Prod,
              r2Reading: existing.r2Reading,
              r2Prod,
              r3Reading: existing.r3Reading,
              r3Prod,
              r4Reading: existing.r4Reading,
              r4Prod,
              r5Reading: existing.r5Reading,
              r5Prod,
              r6Reading: existing.r6Reading,
              r6Prod,
              totalProduction,
              breakdownReason: existing.breakdownReason || null,
              breakdownMinutes: bdMinutes,
              changeoverTargetQuality: existing.changeoverTargetQuality || null,
              efficiencyPct: eff.efficiencyPct,
              status: (existing.status as any) || "RUNNING",
              remarks: existing.remarks || "",
              photoUrl: existing.photoUrl || null,
              intervalPhotos: (existing.intervalPhotos as any) || null,
            });
          }
        } else {
          entries.push({
            loomNumber: i,
            rowSequence: 1,
            operatorName: "",
            size: alloc?.size || "",
            denier: alloc?.denier || "",
            qualityType: alloc?.qualityCode || "",
            initialReading: null,
            r1Reading: null,
            r1Prod: null,
            r2Reading: null,
            r2Prod: null,
            r3Reading: null,
            r3Prod: null,
            r4Reading: null,
            r4Prod: null,
            r5Reading: null,
            r5Prod: null,
            r6Reading: null,
            r6Prod: null,
            totalProduction: 0,
            breakdownReason: null,
            breakdownMinutes: 0,
            changeoverTargetQuality: null,
            efficiencyPct: 0,
            status: alloc ? "RUNNING" : "IDLE",
            remarks: "",
            photoUrl: null,
            intervalPhotos: null,
          });
        }
      }
    } else {
      // Default fresh 1..91 entries from allocation spec
      for (let i = 1; i <= TOTAL_FACTORY_LOOMS; i++) {
        const alloc = loomAllocationMap.get(i);
        entries.push({
          loomNumber: i,
          rowSequence: 1,
          operatorName: "",
          size: alloc?.size || "",
          denier: alloc?.denier || "",
          qualityType: alloc?.qualityCode || "",
          initialReading: null,
          r1Reading: null,
          r1Prod: null,
          r2Reading: null,
          r2Prod: null,
          r3Reading: null,
          r3Prod: null,
          r4Reading: null,
          r4Prod: null,
          r5Reading: null,
          r5Prod: null,
          r6Reading: null,
          r6Prod: null,
          totalProduction: 0,
          breakdownReason: null,
          breakdownMinutes: 0,
          changeoverTargetQuality: null,
          efficiencyPct: 0,
          status: alloc ? "RUNNING" : "IDLE",
          remarks: "",
          photoUrl: null,
          intervalPhotos: null,
        });
      }
    }

    // 3. Compute interval KPI summaries (Dynamic Day vs Night shift intervals)
    const isNightShift = candidateShiftNames.some(
      (n) => n.toUpperCase().includes("NIGHT") || n.toUpperCase().includes("SHIFT B")
    );
    const dynamicInitialSlot = isNightShift ? "20:00" : "08:00";
    const dynamicTimeSlots = isNightShift
      ? ["22:00", "00:00", "02:00", "04:00", "06:00", "08:00"]
      : ["10:00", "12:00", "14:00", "16:00", "18:00", "20:00"];

    const timeSlots = existingSheet?.timeSlots?.length ? existingSheet.timeSlots : dynamicTimeSlots;
    const initialTimeSlot = existingSheet?.initialTimeSlot || dynamicInitialSlot;

    let totalShiftMeters = 0;
    let runningLoomsCount = 0;
    let idleLoomsCount = 0;
    let totalBreakdownMins = 0;
    let totalRunningEffSum = 0;
    let runningWithEffCount = 0;

    const interval1Sum = entries.reduce((s, e) => s + (e.r1Prod || 0), 0);
    const interval2Sum = entries.reduce((s, e) => s + (e.r2Prod || 0), 0);
    const interval3Sum = entries.reduce((s, e) => s + (e.r3Prod || 0), 0);
    const interval4Sum = entries.reduce((s, e) => s + (e.r4Prod || 0), 0);
    const interval5Sum = entries.reduce((s, e) => s + (e.r5Prod || 0), 0);
    const interval6Sum = entries.reduce((s, e) => s + (e.r6Prod || 0), 0);

    const r1Count = entries.filter((e) => (e.r1Prod || 0) > 0 || e.r1Reading !== null).length;
    const r2Count = entries.filter((e) => (e.r2Prod || 0) > 0 || e.r2Reading !== null).length;
    const r3Count = entries.filter((e) => (e.r3Prod || 0) > 0 || e.r3Reading !== null).length;
    const r4Count = entries.filter((e) => (e.r4Prod || 0) > 0 || e.r4Reading !== null).length;
    const r5Count = entries.filter((e) => (e.r5Prod || 0) > 0 || e.r5Reading !== null).length;
    const r6Count = entries.filter((e) => (e.r6Prod || 0) > 0 || e.r6Reading !== null).length;

    entries.forEach((e) => {
      totalShiftMeters += e.totalProduction || 0;
      totalBreakdownMins += Number(e.breakdownMinutes) || 0;
      const isRunning = (e.status === "RUNNING" || e.status === "CHANGEOVER" || (e.totalProduction && e.totalProduction > 0)) && e.status !== "STOP";
      if (isRunning && typeof e.efficiencyPct === "number" && e.efficiencyPct > 0) {
        totalRunningEffSum += e.efficiencyPct;
        runningWithEffCount++;
      }
    });

    const uniqueCounts = countUniqueLoomStatuses(entries, { mode: "running" });
    runningLoomsCount = uniqueCounts.runningLooms;
    idleLoomsCount = uniqueCounts.idleLooms;

    const averageEfficiency = runningWithEffCount > 0
      ? Math.round((totalRunningEffSum / runningWithEffCount) * 10) / 10
      : 0;

    const intervalSums = [interval1Sum, interval2Sum, interval3Sum, interval4Sum, interval5Sum, interval6Sum];
    const intervalCounts = [r1Count, r2Count, r3Count, r4Count, r5Count, r6Count];

    let runningCumulative = 0;
    const intervalTotals: IntervalKpiSummary[] = timeSlots.map((slot, idx) => {
      const intervalMeters = intervalSums[idx] || 0;
      runningCumulative += intervalMeters;
      return {
        slot,
        index: idx + 1,
        intervalMeters,
        cumulativeMeters: runningCumulative,
        runningCount: intervalCounts[idx] || 0,
      };
    });

    const totalShiftKg = Math.round(totalShiftMeters * ESTIMATED_KG_PER_METER * 100) / 100;

    // Optional Search Filter for UI display
    let filteredEntries = entries;
    if (search) {
      filteredEntries = entries.filter((e) =>
        `#${e.loomNumber}`.includes(search) ||
        String(e.loomNumber).includes(search) ||
        (e.operatorName && e.operatorName.toLowerCase().includes(search)) ||
        (e.qualityType && e.qualityType.toLowerCase().includes(search)) ||
        (e.size && e.size.toLowerCase().includes(search)) ||
        (e.denier && e.denier.toLowerCase().includes(search)) ||
        (e.breakdownReason && e.breakdownReason.toLowerCase().includes(search)) ||
        (e.remarks && e.remarks.toLowerCase().includes(search))
      );
    }

    return NextResponse.json({
      sheet: {
        id: existingSheet?.id || null,
        date: dateParam,
        shiftName: existingSheet?.shiftName || shiftNameParam,
        shiftId: existingSheet?.shiftId || null,
        shiftHours: existingSheet?.shiftHours || 12,
        timeSlots,
        initialTimeSlot,
        preparedBy: existingSheet?.preparedBy || "",
        checkedBy: existingSheet?.checkedBy || "",
        approvedBy: existingSheet?.approvedBy || "",
        totalLoomProductionMeters: existingSheet?.totalLoomProductionMeters || totalShiftMeters,
        totalLoomProductionKg: existingSheet?.totalLoomProductionKg || totalShiftKg,
        totalWastageKg: existingSheet?.totalWastageKg || 0,
        runningLoomsCount,
        idleLoomsCount,
        averageEfficiency: existingSheet?.averageEfficiency ?? averageEfficiency,
        totalBreakdownMins: existingSheet?.totalBreakdownMins ?? totalBreakdownMins,
        remarks: existingSheet?.remarks || "",
        status: existingSheet?.status || "DRAFT",
        createdAt: existingSheet?.createdAt?.toISOString(),
        updatedAt: existingSheet?.updatedAt?.toISOString(),
      },
      entries: filteredEntries,
      allEntriesCount: entries.length,
      kpis: {
        totalLooms: TOTAL_FACTORY_LOOMS,
        runningLoomsCount,
        idleLoomsCount,
        totalShiftMeters: Math.round(totalShiftMeters * 100) / 100,
        totalShiftKg,
        totalWastageKg: existingSheet?.totalWastageKg || 0,
        averageEfficiency,
        totalBreakdownMins,
        intervalTotals,
      },
      availableShifts: shifts.map((s) => ({ id: s.id, name: s.name })),
      availableOperators: operators.map((o) => ({
        id: o.id,
        name: o.name,
        employeeCode: o.code,
        section: o.section,
        designation: o.designation,
      })),
      availableQualities: (() => {
        const qualityMap = new Map<string, {
          code: string;
          colorGroup: string;
          colour: string;
          denier: number | null;
          reedSpaceCm: number | null;
          size: string;
        }>();

        tapeRecipes.forEach((r) => {
          qualityMap.set(r.code, {
            code: r.code,
            colorGroup: r.colorGroup || "Standard",
            colour: r.colour || "White",
            denier: r.denier ?? null,
            reedSpaceCm: r.spacerSize ?? null,
            size: r.spacerSize ? String(r.spacerSize * 10) : r.tapeWidth ? String(r.tapeWidth) : "",
          });
        });

        mappings.forEach((m) => {
          const existing = qualityMap.get(m.qualityCode);
          qualityMap.set(m.qualityCode, {
            code: m.qualityCode,
            colorGroup: m.colorGroup || existing?.colorGroup || "Standard",
            colour: m.colour || existing?.colour || "White",
            denier: m.denier ?? existing?.denier ?? null,
            reedSpaceCm: m.reedSpaceCm ?? existing?.reedSpaceCm ?? null,
            size: m.reedSpaceCm ? String(m.reedSpaceCm * 10) : m.tapeWidth ? String(m.tapeWidth) : existing?.size || "",
          });
        });

        return Array.from(qualityMap.values()).sort((a, b) => a.code.localeCompare(b.code));
      })(),
    });
  } catch (error: any) {
    console.error("GET /api/production/loom/reading-sheet error:", error);
    return NextResponse.json({ error: error.message || "Failed to fetch loom reading sheet" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const authResult = await requireLoomApiPermission("canWrite");
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  try {
    const TOTAL_FACTORY_LOOMS = await getTotalFactoryLooms();
    const body = await request.json();
    const action = body.action || "SAVE_SHEET";
    const date = body.date || new Date().toISOString().slice(0, 10);
    const shiftName = body.shiftName || "Day Shift";
    const userEmail = authResult.session?.user?.email || "System User";

    // -------------------------------------------------------------
    // ACTION 1: SAVE_SHEET
    // -------------------------------------------------------------
    if (action === "SAVE_SHEET") {
      const {
        entries = [],
        preparedBy = "",
        checkedBy = "",
        approvedBy = "",
        totalWastageKg = 0,
        remarks = "",
        status = "DRAFT",
        shiftHours = 12,
        incremental = false,
      } = body;

      const safeShiftHours = Number(shiftHours) > 0 ? Number(shiftHours) : 12;

      const loomRowSeqTracker = new Map<number, number>();
      const processedEntries = (entries as LoomReadingEntryItem[])
        .filter((e) => e && Number.isFinite(Number(e.loomNumber)))
        .map((e) => {
          const { r1Prod, r2Prod, r3Prod, r4Prod, r5Prod, r6Prod, totalProduction } = computeIntervalDeltas(e);
          const bdMinutes = Math.round(Number(e.breakdownMinutes) || 0);
          const bdReason = safeTrimText(e.breakdownReason);
          const qualityType = safeTrimText(e.qualityType);
          const effCalc = computeLoomEfficiency(totalProduction, qualityType, bdMinutes, safeShiftHours);
          const efficiencyPct = effCalc.efficiencyPct;

          const loomNum = Number(e.loomNumber);
          const nextSeq = (loomRowSeqTracker.get(loomNum) || 0) + 1;
          loomRowSeqTracker.set(loomNum, nextSeq);
          const rowSeq = typeof e.rowSequence === "number" && e.rowSequence > 0 ? e.rowSequence : nextSeq;

          return {
            loomNumber: loomNum,
            rowSequence: rowSeq,
            operatorName: safeTrimText(e.operatorName),
            size: safeTrimText(e.size),
            denier: safeTrimText(e.denier),
            qualityType,
            initialReading: safeNullableNumber(e.initialReading),
            r1Reading: safeNullableNumber(e.r1Reading),
            r1Prod,
            r2Reading: safeNullableNumber(e.r2Reading),
            r2Prod,
            r3Reading: safeNullableNumber(e.r3Reading),
            r3Prod,
            r4Reading: safeNullableNumber(e.r4Reading),
            r4Prod,
            r5Reading: safeNullableNumber(e.r5Reading),
            r5Prod,
            r6Reading: safeNullableNumber(e.r6Reading),
            r6Prod,
            totalProduction,
            breakdownReason: bdReason,
            breakdownMinutes: bdMinutes,
            changeoverTargetQuality: safeTrimText(e.changeoverTargetQuality),
            efficiencyPct,
            status: safeTrimText(e.status) || "RUNNING",
            remarks: safeTrimText(e.remarks),
            photoUrl: safeTrimText(e.photoUrl),
            intervalPhotos: e.intervalPhotos ?? null,
          };
        });

      const validDeletions = Array.isArray(body.deletedEntries)
        ? body.deletedEntries
            .filter((del: any) => del && del.loomNumber && del.rowSequence)
            .map((del: any) => ({
              loomNumber: Number(del.loomNumber),
              rowSequence: Number(del.rowSequence),
            }))
        : [];
      const deletionKeySet = new Set(validDeletions.map((d: any) => `${d.loomNumber}_${d.rowSequence}`));

      let sheetTotalMeters = 0;
      let runningCount = 0;
      let idleCount = 0;
      let totalBreakdownMins = 0;
      let averageEfficiency = 0;
      let totalShiftKg = 0;
      let resolvedShiftNameForSync = shiftName;
      let mergedEntriesForRollSync: SyncableReadingEntry[] = [];

      const lockKey = `loom_reading_sheet:${date}:${shiftName}`;
      const savedSheet = await withResourceLock(lockKey, async () => {
        const candidateShiftNames = getNormalizedShiftCandidates(shiftName);
        const existingSheet = await db.loomReadingSheet.findFirst({
          where: {
            date,
            shiftName: { in: candidateShiftNames, mode: "insensitive" },
          },
          include: {
            entries: true,
          },
        });

        const targetShiftName = existingSheet?.shiftName || shiftName;
        resolvedShiftNameForSync = targetShiftName;

        if (existingSheet && isSheetApproved(existingSheet.status)) {
          throw Object.assign(
            new Error(
              `Loom 2-Hr Reading Sheet is already APPROVED${existingSheet.approvedBy ? ` by ${existingSheet.approvedBy}` : ""} and locked from edits. Return it to Draft in Shift Approvals before editing.`
            ),
            { statusCode: 409 }
          );
        }

        const isNight = candidateShiftNames.some(
          (n) => n.toUpperCase().includes("NIGHT") || n.toUpperCase().includes("SHIFT B")
        );
        const resolvedInitialTimeSlot = body.initialTimeSlot || (isNight ? "20:00" : "08:00");
        const resolvedTimeSlots = body.timeSlots || (isNight
          ? ["22:00", "00:00", "02:00", "04:00", "06:00", "08:00"]
          : ["10:00", "12:00", "14:00", "16:00", "18:00", "20:00"]);

        const existingEntries = existingSheet?.entries || [];
        const existingEntryMap = new Map<string, (typeof existingEntries)[number]>();
        existingEntries.forEach((ex) => {
          existingEntryMap.set(`${ex.loomNumber}_${ex.rowSequence || 1}`, ex);
        });

        // Merge incoming delta/full entries with existing persisted rows for accurate KPIs & roll sync
        const mergedForTotals = new Map<string, SyncableReadingEntry & { efficiencyPct: number }>();
        for (const [k, ex] of existingEntryMap.entries()) {
          if (deletionKeySet.has(k)) continue;
          mergedForTotals.set(k, {
            loomNumber: ex.loomNumber,
            rowSequence: ex.rowSequence || 1,
            operatorName: ex.operatorName ?? null,
            size: ex.size ?? null,
            denier: ex.denier ?? null,
            qualityType: ex.qualityType ?? null,
            initialReading: ex.initialReading ?? null,
            r1Reading: ex.r1Reading ?? null,
            r2Reading: ex.r2Reading ?? null,
            r3Reading: ex.r3Reading ?? null,
            r4Reading: ex.r4Reading ?? null,
            r5Reading: ex.r5Reading ?? null,
            r6Reading: ex.r6Reading ?? null,
            totalProduction: ex.totalProduction || 0,
            breakdownReason: ex.breakdownReason ?? null,
            breakdownMinutes: ex.breakdownMinutes || 0,
            changeoverTargetQuality: ex.changeoverTargetQuality ?? null,
            efficiencyPct: ex.efficiencyPct || 0,
            status: ex.status || "RUNNING",
            remarks: ex.remarks ?? null,
            photoUrl: ex.photoUrl ?? null,
          });
        }
        for (const item of processedEntries) {
          const k = `${item.loomNumber}_${item.rowSequence}`;
          if (deletionKeySet.has(k)) continue;
          mergedForTotals.set(k, {
            loomNumber: item.loomNumber,
            rowSequence: item.rowSequence,
            operatorName: item.operatorName,
            size: item.size,
            denier: item.denier,
            qualityType: item.qualityType,
            initialReading: item.initialReading,
            r1Reading: item.r1Reading,
            r2Reading: item.r2Reading,
            r3Reading: item.r3Reading,
            r4Reading: item.r4Reading,
            r5Reading: item.r5Reading,
            r6Reading: item.r6Reading,
            totalProduction: item.totalProduction,
            breakdownReason: item.breakdownReason,
            breakdownMinutes: item.breakdownMinutes,
            changeoverTargetQuality: item.changeoverTargetQuality,
            efficiencyPct: item.efficiencyPct,
            status: item.status,
            remarks: item.remarks,
            photoUrl: item.photoUrl,
          });
        }

        const mergedList = Array.from(mergedForTotals.values());
        mergedEntriesForRollSync = mergedList;

        let totalRunningEffSum = 0;
        let runningWithEffCount = 0;
        sheetTotalMeters = 0;
        totalBreakdownMins = 0;

        for (const row of mergedList) {
          sheetTotalMeters += row.totalProduction;
          totalBreakdownMins += row.breakdownMinutes;
          const isRunning = (row.status === "RUNNING" || row.status === "CHANGEOVER" || row.totalProduction > 0) && row.status !== "STOP";
          if (isRunning && row.efficiencyPct > 0) {
            totalRunningEffSum += row.efficiencyPct;
            runningWithEffCount++;
          }
        }

        const uniqueLoomCounts = countUniqueLoomStatuses(mergedList, {
          totalFactoryLooms: TOTAL_FACTORY_LOOMS,
          incrementalPartialSheet: Boolean(incremental),
          mode: "running",
        });
        runningCount = uniqueLoomCounts.runningLooms;
        idleCount = uniqueLoomCounts.idleLooms;

        averageEfficiency = runningWithEffCount > 0
          ? Math.round((totalRunningEffSum / runningWithEffCount) * 10) / 10
          : 0;
        totalShiftKg = Math.round(sheetTotalMeters * ESTIMATED_KG_PER_METER * 100) / 100;

        // Filter only changed rows to minimize SQL write volume
        const changedEntries = processedEntries.filter((item) => {
          const existing = existingEntryMap.get(`${item.loomNumber}_${item.rowSequence}`);
          if (!existing) return true;
          return (
            (existing.operatorName ?? null) !== (item.operatorName ?? null) ||
            (existing.size ?? null) !== (item.size ?? null) ||
            (existing.denier ?? null) !== (item.denier ?? null) ||
            (existing.qualityType ?? null) !== (item.qualityType ?? null) ||
            (existing.initialReading ?? null) !== (item.initialReading ?? null) ||
            (existing.r1Reading ?? null) !== (item.r1Reading ?? null) ||
            (existing.r2Reading ?? null) !== (item.r2Reading ?? null) ||
            (existing.r3Reading ?? null) !== (item.r3Reading ?? null) ||
            (existing.r4Reading ?? null) !== (item.r4Reading ?? null) ||
            (existing.r5Reading ?? null) !== (item.r5Reading ?? null) ||
            (existing.r6Reading ?? null) !== (item.r6Reading ?? null) ||
            (existing.totalProduction ?? 0) !== (item.totalProduction ?? 0) ||
            (existing.breakdownReason ?? null) !== (item.breakdownReason ?? null) ||
            (existing.breakdownMinutes ?? 0) !== (item.breakdownMinutes ?? 0) ||
            (existing.changeoverTargetQuality ?? null) !== (item.changeoverTargetQuality ?? null) ||
            (existing.efficiencyPct ?? 0) !== (item.efficiencyPct ?? 0) ||
            (existing.status ?? "RUNNING") !== (item.status ?? "RUNNING") ||
            (existing.remarks ?? null) !== (item.remarks ?? null) ||
            (existing.photoUrl ?? null) !== (item.photoUrl ?? null) ||
            JSON.stringify(existing.intervalPhotos ?? null) !== JSON.stringify(item.intervalPhotos ?? null)
          );
        });

        // Atomic transaction ensures sheet header and changed entries always commit together
        const sheet = await db.$transaction(async (tx) => {
          const upsertedSheet = await tx.loomReadingSheet.upsert({
            where: {
              date_shiftName: {
                date,
                shiftName: targetShiftName,
              },
            },
            update: {
              preparedBy,
              checkedBy,
              approvedBy,
              totalLoomProductionMeters: sheetTotalMeters,
              totalLoomProductionKg: totalShiftKg,
              totalWastageKg: Number(totalWastageKg) || 0,
              runningLoomsCount: runningCount,
              idleLoomsCount: idleCount,
              averageEfficiency,
              totalBreakdownMins,
              remarks,
              status,
              timeSlots: resolvedTimeSlots,
              initialTimeSlot: resolvedInitialTimeSlot,
            },
            create: {
              date,
              shiftName: targetShiftName,
              preparedBy,
              checkedBy,
              approvedBy,
              totalLoomProductionMeters: sheetTotalMeters,
              totalLoomProductionKg: totalShiftKg,
              totalWastageKg: Number(totalWastageKg) || 0,
              runningLoomsCount: runningCount,
              idleLoomsCount: idleCount,
              averageEfficiency,
              totalBreakdownMins,
              remarks,
              status,
              timeSlots: resolvedTimeSlots,
              initialTimeSlot: resolvedInitialTimeSlot,
            },
          });

          if (validDeletions.length > 0) {
            await tx.loomReadingEntry.deleteMany({
              where: {
                sheetId: upsertedSheet.id,
                OR: validDeletions,
              },
            });
          }

          const toCreate: Prisma.LoomReadingEntryCreateManyInput[] = [];
          const toUpdate: typeof changedEntries = [];

          for (const item of changedEntries) {
            const key = `${item.loomNumber}_${item.rowSequence}`;
            if (existingEntryMap.has(key)) {
              toUpdate.push(item);
            } else {
              toCreate.push({
                id: randomUUID(),
                sheetId: upsertedSheet.id,
                loomNumber: item.loomNumber,
                rowSequence: item.rowSequence,
                operatorName: item.operatorName,
                size: item.size,
                denier: item.denier,
                qualityType: item.qualityType,
                initialReading: item.initialReading,
                r1Reading: item.r1Reading,
                r1Prod: item.r1Prod,
                r2Reading: item.r2Reading,
                r2Prod: item.r2Prod,
                r3Reading: item.r3Reading,
                r3Prod: item.r3Prod,
                r4Reading: item.r4Reading,
                r4Prod: item.r4Prod,
                r5Reading: item.r5Reading,
                r5Prod: item.r5Prod,
                r6Reading: item.r6Reading,
                r6Prod: item.r6Prod,
                totalProduction: item.totalProduction,
                breakdownReason: item.breakdownReason,
                breakdownMinutes: item.breakdownMinutes,
                changeoverTargetQuality: item.changeoverTargetQuality,
                efficiencyPct: item.efficiencyPct,
                status: item.status,
                remarks: item.remarks,
                photoUrl: item.photoUrl,
                intervalPhotos:
                  item.intervalPhotos !== null && item.intervalPhotos !== undefined
                    ? (item.intervalPhotos as Prisma.InputJsonValue)
                    : Prisma.DbNull,
              });
            }
          }

          if (toCreate.length > 0) {
            await tx.loomReadingEntry.createMany({
              data: toCreate,
              skipDuplicates: true,
            });
          }

          const UPDATE_CHUNK_SIZE = 10;
          for (let i = 0; i < toUpdate.length; i += UPDATE_CHUNK_SIZE) {
            const chunk = toUpdate.slice(i, i + UPDATE_CHUNK_SIZE);
            await Promise.all(
              chunk.map((item) =>
                tx.loomReadingEntry.update({
                  where: {
                    sheetId_loomNumber_rowSequence: {
                      sheetId: upsertedSheet.id,
                      loomNumber: item.loomNumber,
                      rowSequence: item.rowSequence,
                    },
                  },
                  data: {
                    operatorName: item.operatorName,
                    size: item.size,
                    denier: item.denier,
                    qualityType: item.qualityType,
                    initialReading: item.initialReading,
                    r1Reading: item.r1Reading,
                    r1Prod: item.r1Prod,
                    r2Reading: item.r2Reading,
                    r2Prod: item.r2Prod,
                    r3Reading: item.r3Reading,
                    r3Prod: item.r3Prod,
                    r4Reading: item.r4Reading,
                    r4Prod: item.r4Prod,
                    r5Reading: item.r5Reading,
                    r5Prod: item.r5Prod,
                    r6Reading: item.r6Reading,
                    r6Prod: item.r6Prod,
                    totalProduction: item.totalProduction,
                    breakdownReason: item.breakdownReason,
                    breakdownMinutes: item.breakdownMinutes,
                    changeoverTargetQuality: item.changeoverTargetQuality,
                    efficiencyPct: item.efficiencyPct,
                    status: item.status,
                    remarks: item.remarks,
                    photoUrl: item.photoUrl,
                    intervalPhotos:
                      item.intervalPhotos !== null && item.intervalPhotos !== undefined
                        ? (item.intervalPhotos as Prisma.InputJsonValue)
                        : Prisma.DbNull,
                  },
                })
              )
            );
          }

          return upsertedSheet;
        });

      if (processedEntries.length > 0) {

        // -------------------------------------------------------------
        // Automatic Changeover Execution & Roll Stock WIP Preservation
        // -------------------------------------------------------------
        const changeoverEntries = processedEntries.filter(
          (e) =>
            (e.breakdownReason === "Change Over" || e.status === "CHANGEOVER") &&
            Boolean(e.changeoverTargetQuality && e.changeoverTargetQuality.trim())
        );

        for (const co of changeoverEntries) {
          const targetQuality = co.changeoverTargetQuality!.trim();
          const loomNum = co.loomNumber;
          const prevQuality = co.qualityType || "Unassigned";

          try {
            // 1. Reassign loom machine mapping (free from previous, assign to target quality)
            const otherMappings = await db.loomMachineMapping.findMany({
              where: {
                loomNumbers: { has: loomNum },
                qualityCode: { not: targetQuality },
              },
            });

            for (const om of otherMappings) {
              const updatedLooms = om.loomNumbers.filter((n) => n !== loomNum);
              await db.loomMachineMapping.update({
                where: { id: om.id },
                data: { loomNumbers: updatedLooms, totalLooms: updatedLooms.length },
              });
            }

            const targetMapping = await db.loomMachineMapping.findUnique({
              where: { qualityCode: targetQuality },
            });

            if (targetMapping) {
              const updatedLooms = Array.from(new Set([...(targetMapping.loomNumbers || []), loomNum])).sort((a, b) => a - b);
              await db.loomMachineMapping.update({
                where: { id: targetMapping.id },
                data: { loomNumbers: updatedLooms, totalLooms: updatedLooms.length, isActive: true },
              });
            } else {
              const recipe = await db.tapePlantRecipe.findFirst({
                where: { code: { equals: targetQuality, mode: "insensitive" } },
              });
              await db.loomMachineMapping.create({
                data: {
                  qualityCode: targetQuality,
                  tapePlantRecipeId: recipe?.id || null,
                  colorGroup: recipe?.colorGroup || "Standard",
                  colour: recipe?.colour || "White",
                  denier: recipe?.denier ?? null,
                  tapeWidth: recipe?.tapeWidth ?? null,
                  bobbinMarking: recipe?.bobbinMarking || "Changeover",
                  loomNumbers: [loomNum],
                  totalLooms: 1,
                  allocationDate: date,
                  activeShifts: [targetShiftName],
                  isActive: true,
                },
              });
            }

            // 2. Upsert LoomChangeover tracking record (completed production roll sync runs via syncReadingEntriesToRollCutting)
            await db.loomChangeover.upsert({
              where: { loomNumber: loomNum },
              create: {
                loomNumber: loomNum,
                currentQuality: prevQuality,
                nextQualityCode: targetQuality,
                status: "COMPLETED",
                targetDate: date,
                targetShiftName: targetShiftName,
                remarks: co.remarks || `Changeover from ${prevQuality} to ${targetQuality}`,
                updatedBy: preparedBy || userEmail || "Operator",
              },
              update: {
                currentQuality: prevQuality,
                nextQualityCode: targetQuality,
                status: "COMPLETED",
                targetDate: date,
                targetShiftName: targetShiftName,
                remarks: co.remarks || `Changeover from ${prevQuality} to ${targetQuality}`,
                updatedBy: preparedBy || userEmail || "Operator",
              },
            }).catch((coErr) => console.error("Changeover log notice:", coErr?.message));
          } catch (err) {
            console.error(`Error processing changeover for Loom #${loomNum}:`, err);
          }
        }
      }

      return sheet;
    });

      const syncUser = {
        name: authResult.session?.user?.name || authResult.session?.user?.email || "Operator",
        email: authResult.session?.user?.email || undefined,
        role: (authResult.session?.user as any)?.roleName || (authResult.session?.user as any)?.role || "Staff",
      };

      // Sync completed old changeover entries immediately AND all produced entries on SUBMITTED/APPROVED
      const isSheetSubmitted = status === "SUBMITTED" || status === "APPROVED";
      const entriesToRollSync = selectReadingEntriesForRollSync(
        mergedEntriesForRollSync,
        isSheetSubmitted
      );
      let rollSyncCount = 0;

      if (entriesToRollSync.length > 0) {
        try {
          const syncRes = await syncReadingEntriesToRollCutting({
            date,
            shiftName: resolvedShiftNameForSync,
            preparedBy: preparedBy || userEmail,
            entriesToSync: entriesToRollSync,
            triggerSource: isSheetSubmitted ? "SUBMIT" : "CHANGEOVER",
          });
          rollSyncCount = syncRes.syncedCount;

          if (syncRes.createdCount > 0 || syncRes.updatedCount > 0) {
            const syncAction = isSheetSubmitted ? "SUBMIT" : "CHANGEOVER_SYNC";
            emitProductionSync({
              module: "loom",
              sheet: "roll-cutting",
              action: syncAction,
              date,
              shift: syncRes.shiftName,
              clientId: body.clientId,
              user: syncUser,
            });
            emitProductionSync({
              module: "loom",
              sheet: "roll-stock",
              action: syncAction,
              date,
              shift: syncRes.shiftName,
              clientId: body.clientId,
              user: syncUser,
            });
          }
        } catch (syncErr) {
          console.error("Failed syncing reading entries to Roll Cutting / Roll Stock:", syncErr);
        }
      }

      await logAudit({
        action: "UPDATE",
        module: "LOOM",
        entityId: savedSheet.id,
        newValues: {
          details: `Saved 2 Hours Loom Reading Sheet for ${date} (${resolvedShiftNameForSync}): ${sheetTotalMeters.toLocaleString()} meters, ${runningCount} running looms, Avg Eff: ${averageEfficiency}%${rollSyncCount > 0 ? `, synced ${rollSyncCount} roll(s) to Roll Cutting & Stock` : ""}.`,
        },
      });

      emitProductionSync({
        module: "loom",
        sheet: "reading-sheet",
        action: isSheetSubmitted ? "SUBMIT" : "SAVE",
        date,
        shift: resolvedShiftNameForSync,
        clientId: body.clientId,
        user: syncUser,
      });

      const hasChangeovers = processedEntries.some(
        (e) =>
          (e.breakdownReason === "Change Over" || e.status === "CHANGEOVER") &&
          Boolean(e.changeoverTargetQuality && e.changeoverTargetQuality.trim())
      );
      if (hasChangeovers) {
        emitProductionSync({
          module: "loom",
          sheet: "summary",
          action: "CHANGEOVER_SYNC",
          clientId: body.clientId,
          user: syncUser,
        });
        emitProductionSync({
          module: "loom",
          sheet: "changeover",
          action: "CHANGEOVER_LOG",
          clientId: body.clientId,
          user: syncUser,
        });
      }

      return NextResponse.json({
        success: true,
        sheetId: savedSheet.id,
        totalMeters: sheetTotalMeters,
        totalKg: totalShiftKg,
        runningCount,
        averageEfficiency,
        totalBreakdownMins,
        rollSyncCount,
        message: "Loom 2 Hours Reading Sheet saved successfully",
      });
    }

    // -------------------------------------------------------------
    // ACTION 2: BULK_ASSIGN_OPERATOR (e.g. Ravinder -> Looms 31 to 34)
    // -------------------------------------------------------------
    if (action === "BULK_ASSIGN_OPERATOR") {
      const { startLoom, endLoom, operatorName, qualityType, size, denier } = body;
      const start = Math.max(1, Number(startLoom) || 1);
      const end = Math.min(TOTAL_FACTORY_LOOMS, Number(endLoom) || TOTAL_FACTORY_LOOMS);

      const candidateShiftNames = getNormalizedShiftCandidates(shiftName);
      let sheet = await db.loomReadingSheet.findFirst({
        where: {
          date,
          shiftName: { in: candidateShiftNames, mode: "insensitive" },
        },
      });

      if (!sheet) {
        sheet = await db.loomReadingSheet.create({
          data: {
            date,
            shiftName,
            status: "DRAFT",
          },
        });
      }

      const updates: any[] = [];
      for (let l = start; l <= end; l++) {
        const updateData: any = {};
        if (operatorName !== undefined) updateData.operatorName = operatorName;
        if (qualityType !== undefined) updateData.qualityType = qualityType;
        if (size !== undefined) updateData.size = size;
        if (denier !== undefined) updateData.denier = denier;

        updates.push(
          db.loomReadingEntry.upsert({
            where: {
              sheetId_loomNumber_rowSequence: {
                sheetId: sheet.id,
                loomNumber: l,
                rowSequence: 1,
              },
            },
            update: updateData,
            create: {
              sheetId: sheet.id,
              loomNumber: l,
              rowSequence: 1,
              ...updateData,
            },
          })
        );
      }

      await db.$transaction(updates);

      await logAudit({
        action: "UPDATE",
        module: "LOOM",
        entityId: sheet.id,
        newValues: {
          details: `Bulk assigned operator '${operatorName}' to looms #${start}-#${end} on ${date} (${shiftName})`,
        },
      });

      emitProductionSync({
        module: "loom",
        sheet: "reading-sheet",
        action: "UPDATE",
        date,
        shift: shiftName,
        clientId: body.clientId,
        user: {
          name: authResult.session?.user?.name || authResult.session?.user?.email || "Operator",
          email: authResult.session?.user?.email || undefined,
          role: (authResult.session?.user as any)?.roleName || (authResult.session?.user as any)?.role || "Staff",
        },
      });

      return NextResponse.json({
        success: true,
        message: `Assigned operator to looms #${start} - #${end}`,
      });
    }

    // -------------------------------------------------------------
    // ACTION 3: RESET_SHEET
    // -------------------------------------------------------------
    if (action === "RESET_SHEET") {
      const delAuth = await requireLoomApiPermission("canDelete");
      if (!delAuth.ok) {
        return NextResponse.json({ error: delAuth.error }, { status: delAuth.status });
      }
      const candidateShiftNames = getNormalizedShiftCandidates(shiftName);
      const existing = await db.loomReadingSheet.findFirst({
        where: {
          date,
          shiftName: { in: candidateShiftNames, mode: "insensitive" },
        },
      });

      if (existing) {
        await db.loomReadingSheet.delete({
          where: { id: existing.id },
        });

        await logAudit({
          action: "DELETE",
          module: "LOOM",
          entityId: existing.id,
          newValues: {
            details: `Reset 2 Hours Loom Reading Sheet for ${date} (${existing.shiftName})`,
          },
        });
      }

      emitProductionSync({
        module: "loom",
        sheet: "reading-sheet",
        action: "CLEAR",
        date,
        shift: existing?.shiftName || shiftName,
        clientId: body.clientId,
        user: {
          name: authResult.session?.user?.name || authResult.session?.user?.email || "Operator",
          email: authResult.session?.user?.email || undefined,
          role: (authResult.session?.user as any)?.roleName || (authResult.session?.user as any)?.role || "Staff",
        },
      });

      return NextResponse.json({
        success: true,
        message: "Loom reading sheet reset to clean blank state",
      });
    }

    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
  } catch (error: any) {
    const status = typeof error?.statusCode === "number" ? error.statusCode : 500;
    if (status >= 500) {
      console.error("POST /api/production/loom/reading-sheet error:", error);
    }
    return NextResponse.json({ error: error.message || "Failed to process reading sheet action" }, { status });
  }
}
