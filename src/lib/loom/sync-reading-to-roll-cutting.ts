import { randomUUID } from "crypto";
import { db } from "@/lib/db";
import { withResourceLock } from "@/lib/concurrency-lock";
import { LoomReadingEntryItem } from "./loom-reading-types";
import { computeRollMeters, computeRollWeightsAndAvg } from "./loom-roll-cutting-types";
import { getNormalizedShiftCandidates } from "./reading-sheet-google-docs-sync";

export interface SyncableReadingEntry {
  loomNumber: number;
  rowSequence: number;
  operatorName: string | null;
  size: string | null;
  denier: string | null;
  qualityType: string | null;
  initialReading: number | null;
  r1Reading: number | null;
  r2Reading: number | null;
  r3Reading: number | null;
  r4Reading: number | null;
  r5Reading: number | null;
  r6Reading: number | null;
  totalProduction: number;
  breakdownReason: string | null;
  breakdownMinutes: number;
  changeoverTargetQuality: string | null;
  status: string;
  remarks: string | null;
  photoUrl: string | null;
}

export interface SyncReadingToRollCuttingResult {
  reportId: string | null;
  shiftName: string;
  syncedCount: number;
  createdCount: number;
  updatedCount: number;
}

export function getShiftSlug(shiftName: string): "D" | "N" {
  const upper = (shiftName || "").toUpperCase();
  return upper.includes("NIGHT") || upper.includes("SHIFT B") ? "N" : "D";
}

export function buildReadingSourceKey(
  date: string,
  shiftName: string,
  loomNumber: number,
  rowSequence: number = 1
): string {
  const datePart = (date || "").replace(/-/g, "");
  return `RS-${datePart}-${getShiftSlug(shiftName)}-L${loomNumber}-S${rowSequence || 1}`;
}

export function isOldChangeoverEntry(
  entry: Pick<LoomReadingEntryItem | SyncableReadingEntry, "breakdownReason" | "status" | "changeoverTargetQuality">
): boolean {
  return (
    (entry.breakdownReason === "Change Over" || entry.status === "CHANGEOVER") &&
    Boolean(entry.changeoverTargetQuality && entry.changeoverTargetQuality.trim())
  );
}

/**
 * Selects reading sheet rows that represent completed production ready for
 * Roll Cutting Report & Roll Stock:
 * - Old changeover entries qualify immediately (even while sheet is DRAFT)
 * - Remaining produced entries qualify when the sheet is SUBMITTED / APPROVED
 */
export function selectReadingEntriesForRollSync<
  T extends Pick<
    SyncableReadingEntry,
    "loomNumber" | "rowSequence" | "totalProduction" | "breakdownReason" | "status" | "changeoverTargetQuality"
  >
>(entries: ReadonlyArray<T>, isSheetSubmitted: boolean): T[] {
  const selectedByKey = new Map<string, T>();

  for (const entry of entries) {
    if (!entry || (entry.totalProduction ?? 0) <= 0) continue;
    const shouldSync = isSheetSubmitted || isOldChangeoverEntry(entry);
    if (!shouldSync) continue;

    const key = `${entry.loomNumber}_${entry.rowSequence || 1}`;
    selectedByKey.set(key, entry);
  }

  return Array.from(selectedByKey.values()).sort((a, b) => {
    if (a.loomNumber !== b.loomNumber) return a.loomNumber - b.loomNumber;
    return (a.rowSequence || 1) - (b.rowSequence || 1);
  });
}

/**
 * Resolves start/end loom meter counter values from a 2-hour reading row.
 */
export function resolveReadingIntervalRange(
  entry: Pick<
    SyncableReadingEntry,
    | "initialReading"
    | "r1Reading"
    | "r2Reading"
    | "r3Reading"
    | "r4Reading"
    | "r5Reading"
    | "r6Reading"
    | "totalProduction"
  >
): { initialReading: number; finalReading: number; meter: number } {
  const initVal =
    typeof entry.initialReading === "number" && Number.isFinite(entry.initialReading)
      ? entry.initialReading
      : 0;

  const orderedReadings = [
    entry.r6Reading,
    entry.r5Reading,
    entry.r4Reading,
    entry.r3Reading,
    entry.r2Reading,
    entry.r1Reading,
  ];
  const lastRecorded = orderedReadings.find(
    (val): val is number => typeof val === "number" && Number.isFinite(val)
  );

  const meter =
    entry.totalProduction > 0
      ? Math.round(entry.totalProduction * 100) / 100
      : lastRecorded !== undefined
      ? computeRollMeters(initVal, lastRecorded)
      : 0;

  const finalReading =
    lastRecorded !== undefined ? lastRecorded : Math.round((initVal + meter) * 100) / 100;

  return {
    initialReading: Math.round(initVal * 100) / 100,
    finalReading: Math.round(finalReading * 100) / 100,
    meter,
  };
}

function getRollPrefixAndYearMonth(date: string): string {
  const match = (date || "").match(/^(\d{4})-(\d{2})/);
  const yearMonth = match
    ? `${match[1]}${match[2]}`
    : `${new Date().getFullYear()}${String(new Date().getMonth() + 1).padStart(2, "0")}`;
  return `ROL-${yearMonth}-`;
}

async function getNextRollNumberSequenceStart(prefix: string): Promise<number> {
  const [cuttingEntries, prodRolls] = await Promise.all([
    db.loomRollCuttingEntry.findMany({
      where: { rollNumber: { startsWith: prefix } },
      select: { rollNumber: true },
      orderBy: { rollNumber: "desc" },
      take: 50,
    }),
    db.productionRoll.findMany({
      where: { rollNumber: { startsWith: prefix } },
      select: { rollNumber: true },
      orderBy: { rollNumber: "desc" },
      take: 50,
    }),
  ]);

  let maxSeq = 0;
  const regex = /^ROL-\d{6}-(\d+)$/;
  const scan = (rn: string) => {
    const m = (rn || "").trim().match(regex);
    if (m) {
      const n = parseInt(m[1], 10);
      if (!isNaN(n) && n > maxSeq) maxSeq = n;
    }
  };
  cuttingEntries.forEach((e) => scan(e.rollNumber));
  prodRolls.forEach((r) => scan(r.rollNumber));
  return maxSeq + 1;
}

/**
 * Idempotently syncs completed production rows from 2 Hours Reading Sheet
 * (immediately on Change Over for the old row, or across all produced rows on Submit)
 * into LoomRollCuttingReport, LoomRollCuttingEntry, and central ProductionRoll,
 * making them immediately available in Roll Cutting Report & Roll Stock.
 */
export async function syncReadingEntriesToRollCutting(params: {
  date: string;
  shiftName: string;
  preparedBy?: string;
  entriesToSync: SyncableReadingEntry[];
  triggerSource: "CHANGEOVER" | "SUBMIT";
}): Promise<SyncReadingToRollCuttingResult> {
  const { date, shiftName, preparedBy, entriesToSync, triggerSource } = params;
  if (!entriesToSync || entriesToSync.length === 0) {
    return {
      reportId: null,
      shiftName,
      syncedCount: 0,
      createdCount: 0,
      updatedCount: 0,
    };
  }

  return withResourceLock(`loom_roll_cutting_sync:${date}:${shiftName}`, async () => {
    const candidateShifts = getNormalizedShiftCandidates(shiftName);
    const existingReport = await db.loomRollCuttingReport.findFirst({
      where: {
        date,
        shiftName: { in: candidateShifts, mode: "insensitive" },
      },
      include: {
        entries: {
          orderBy: { sequence: "asc" },
        },
      },
    });

    const targetShiftName = existingReport?.shiftName || shiftName;
    const existingEntries = existingReport?.entries || [];
    const linkedProdRollIds = existingEntries
      .map((e) => e.productionRollId)
      .filter((id): id is string => Boolean(id));

    const datePart = date.replace(/-/g, "");
    const shiftSlug = getShiftSlug(targetShiftName);
    const legacyRollNumbers = entriesToSync.flatMap((e) => [
      `PR-PP-${datePart}-L${e.loomNumber}-${shiftSlug}-CO${e.rowSequence}`,
      `PR-LPP-${datePart}-L${e.loomNumber}-${shiftSlug}-CO${e.rowSequence}`,
    ]);

    const existingProdRolls =
      linkedProdRollIds.length > 0 || legacyRollNumbers.length > 0
        ? await db.productionRoll.findMany({
            where: {
              OR: [
                ...(linkedProdRollIds.length > 0 ? [{ id: { in: linkedProdRollIds } }] : []),
                ...(legacyRollNumbers.length > 0 ? [{ rollNumber: { in: legacyRollNumbers } }] : []),
              ],
            },
          })
        : [];

    const prodRollById = new Map(existingProdRolls.map((pr) => [pr.id, pr]));
    const prodRollBySourceKey = new Map<string, (typeof existingProdRolls)[number]>();
    const prodRollByNumber = new Map(existingProdRolls.map((pr) => [pr.rollNumber, pr]));

    for (const pr of existingProdRolls) {
      const srcKey = (pr.characteristics as Record<string, any> | null)?.readingSourceKey;
      if (typeof srcKey === "string" && srcKey) {
        prodRollBySourceKey.set(srcKey, pr);
      }
    }

    const cuttingEntryByProdRollId = new Map<string, (typeof existingEntries)[number]>();
    for (const ce of existingEntries) {
      if (ce.productionRollId) {
        cuttingEntryByProdRollId.set(ce.productionRollId, ce);
      }
    }

    const rollPrefix = getRollPrefixAndYearMonth(date);
    let nextSeqCounter = await getNextRollNumberSequenceStart(rollPrefix);
    let maxReportSequence = existingEntries.reduce(
      (max, e) => (e.sequence > max ? e.sequence : max),
      0
    );

    const prodRollCreates: Array<{
      id: string;
      rollNumber: string;
      rollType: "PP" | "LPP";
      weight: number;
      length: number;
      qualityStatus: "PASSED";
      sourcePhase: "LOOM";
      characteristics: Record<string, any>;
      remarks: string;
    }> = [];
    const cuttingEntryCreates: Array<{
      id: string;
      reportId: string;
      sequence: number;
      rollNumber: string;
      loomNumber: number;
      size: string | null;
      qualityType: string;
      initialReading: number;
      finalReading: number;
      meter: number;
      grossWeightKg: number;
      tareWeightKg: number;
      nettWeightKg: number;
      avgWeightPerMeter: number;
      supervisorSign: string | null;
      remarks: string | null;
      photoUrl: string | null;
      productionRollId: string;
    }> = [];
    const prodRollUpdates: Array<() => Promise<any>> = [];
    const cuttingEntryUpdates: Array<() => Promise<any>> = [];

    const targetReportId = existingReport?.id || randomUUID();

    for (const item of entriesToSync) {
      const qualityType = (item.qualityType || "STANDARD").trim() || "STANDARD";
      const rollType: "PP" | "LPP" = qualityType.toUpperCase().includes("LPP") ? "LPP" : "PP";
      const sourceKey = buildReadingSourceKey(date, targetShiftName, item.loomNumber, item.rowSequence);
      const isChangeover = isOldChangeoverEntry(item);

      const { initialReading, finalReading, meter } = resolveReadingIntervalRange(item);
      if (meter <= 0) continue;

      const legacyRollNum = `PR-${rollType}-${datePart}-L${item.loomNumber}-${shiftSlug}-CO${item.rowSequence}`;
      const existingProdRoll =
        prodRollBySourceKey.get(sourceKey) || prodRollByNumber.get(legacyRollNum) || null;
      const existingCuttingEntry = existingProdRoll
        ? cuttingEntryByProdRollId.get(existingProdRoll.id) || null
        : null;

      const prodRollId = existingProdRoll?.id || randomUUID();
      const rollNumber =
        existingCuttingEntry?.rollNumber ||
        existingProdRoll?.rollNumber ||
        `${rollPrefix}${String(nextSeqCounter++).padStart(5, "0")}`;

      const preservedGross = existingCuttingEntry?.grossWeightKg ?? 0;
      const preservedTare = existingCuttingEntry?.tareWeightKg ?? 1.2;
      const computedWeights =
        preservedGross > 0
          ? computeRollWeightsAndAvg(meter, preservedGross, preservedTare)
          : { nettWeightKg: 0, avgWeightPerMeter: 0 };

      const autoRemark = isChangeover
        ? `Changeover completed: ${qualityType} -> ${item.changeoverTargetQuality} (${meter}m) [Awaiting scale weight]`
        : `Auto-synced from 2H Sheet Submit (${meter}m) [Awaiting scale weight]`;

      const charData = {
        ...((existingProdRoll?.characteristics as Record<string, any> | null) || {}),
        readingSourceKey: sourceKey,
        triggerSource,
        loomNumber: item.loomNumber,
        rowSequence: item.rowSequence,
        qualityType,
        size: item.size,
        denier: item.denier,
        initialReading,
        finalReading,
        grossWeightKg: preservedGross,
        tareWeightKg: preservedTare,
        nettWeightKg: computedWeights.nettWeightKg,
        avgWeightPerMeter: computedWeights.avgWeightPerMeter,
        date,
        shiftName: targetShiftName,
        operatorName: item.operatorName,
        downtimeMinutes: isChangeover ? item.breakdownMinutes : 0,
        newQuality: isChangeover ? item.changeoverTargetQuality : undefined,
        rollStockSource: isChangeover ? "LOOM_CHANGEOVER" : "LOOM_READING_SUBMIT",
      };

      const prodWeight = computedWeights.nettWeightKg;
      const prodRemarks = `Loom #${item.loomNumber} ${isChangeover ? "Changeover" : "Roll"}: ${qualityType} (${meter}m)`;

      if (!existingProdRoll) {
        prodRollCreates.push({
          id: prodRollId,
          rollNumber,
          rollType,
          weight: prodWeight,
          length: meter,
          qualityStatus: "PASSED",
          sourcePhase: "LOOM",
          characteristics: charData,
          remarks: prodRemarks,
        });
      } else {
        const needsProdUpdate =
          existingProdRoll.length !== meter ||
          existingProdRoll.weight !== prodWeight ||
          existingProdRoll.rollType !== rollType ||
          (existingProdRoll.characteristics as any)?.readingSourceKey !== sourceKey;
        if (needsProdUpdate) {
          prodRollUpdates.push(() =>
            db.productionRoll.update({
              where: { id: existingProdRoll.id },
              data: {
                rollType,
                weight: prodWeight,
                length: meter,
                characteristics: charData,
                remarks: prodRemarks,
              },
            })
          );
        }
      }

      if (!existingCuttingEntry) {
        maxReportSequence += 1;
        cuttingEntryCreates.push({
          id: randomUUID(),
          reportId: targetReportId,
          sequence: maxReportSequence,
          rollNumber,
          loomNumber: item.loomNumber,
          size: item.size || null,
          qualityType,
          initialReading,
          finalReading,
          meter,
          grossWeightKg: 0,
          tareWeightKg: 1.2,
          nettWeightKg: 0,
          avgWeightPerMeter: 0,
          supervisorSign: preparedBy || null,
          remarks: item.remarks || autoRemark,
          photoUrl: item.photoUrl || null,
          productionRollId: prodRollId,
        });
      } else {
        const hasEntryDiff =
          existingCuttingEntry.initialReading !== initialReading ||
          existingCuttingEntry.finalReading !== finalReading ||
          existingCuttingEntry.meter !== meter ||
          existingCuttingEntry.qualityType !== qualityType ||
          (existingCuttingEntry.size ?? null) !== (item.size ?? null);
        if (hasEntryDiff) {
          cuttingEntryUpdates.push(() =>
            db.loomRollCuttingEntry.update({
              where: { id: existingCuttingEntry.id },
              data: {
                size: item.size || null,
                qualityType,
                initialReading,
                finalReading,
                meter,
                nettWeightKg: computedWeights.nettWeightKg,
                avgWeightPerMeter: computedWeights.avgWeightPerMeter,
              },
            })
          );
        }
      }
    }

    const totalMutations =
      prodRollCreates.length +
      cuttingEntryCreates.length +
      prodRollUpdates.length +
      cuttingEntryUpdates.length;

    if (totalMutations === 0 && existingReport) {
      return {
        reportId: existingReport.id,
        shiftName: targetShiftName,
        syncedCount: entriesToSync.length,
        createdCount: 0,
        updatedCount: 0,
      };
    }

    await db.$transaction(async (tx) => {
      if (!existingReport) {
        await tx.loomRollCuttingReport.create({
          data: {
            id: targetReportId,
            date,
            shiftName: targetShiftName,
            preparedBy: preparedBy || null,
            status: "DRAFT",
          },
        });
      }

      if (prodRollCreates.length > 0) {
        await tx.productionRoll.createMany({
          data: prodRollCreates,
          skipDuplicates: true,
        });
      }

      if (cuttingEntryCreates.length > 0) {
        await tx.loomRollCuttingEntry.createMany({
          data: cuttingEntryCreates,
        });
      }
    });

    // Run targeted updates in bounded chunks outside single transaction timeout window if many rows changed
    const allUpdates = [...prodRollUpdates, ...cuttingEntryUpdates];
    const CHUNK = 20;
    for (let i = 0; i < allUpdates.length; i += CHUNK) {
      await Promise.all(allUpdates.slice(i, i + CHUNK).map((op) => op()));
    }

    // Recompute authoritative report header aggregates across all persisted entries
    const finalReportEntries = await db.loomRollCuttingEntry.findMany({
      where: { reportId: targetReportId },
    });

    let totalMeters = 0;
    let totalGrossWtKg = 0;
    let totalTareWtKg = 0;
    let totalNettWtKg = 0;

    for (const re of finalReportEntries) {
      totalMeters += Number(re.meter) || 0;
      totalGrossWtKg += Number(re.grossWeightKg) || 0;
      totalTareWtKg += Number(re.tareWeightKg) || 0;
      totalNettWtKg += Number(re.nettWeightKg) || 0;
    }

    totalMeters = Math.round(totalMeters * 100) / 100;
    totalGrossWtKg = Math.round(totalGrossWtKg * 100) / 100;
    totalTareWtKg = Math.round(totalTareWtKg * 100) / 100;
    totalNettWtKg = Math.round(totalNettWtKg * 100) / 100;
    const averageWeightPerMeter =
      totalMeters > 0 && totalNettWtKg > 0
        ? Math.round(((totalNettWtKg * 1000) / totalMeters) * 10) / 10
        : 0;

    await db.loomRollCuttingReport.update({
      where: { id: targetReportId },
      data: {
        totalRollsCount: finalReportEntries.length,
        totalMeters,
        totalGrossWtKg,
        totalTareWtKg,
        totalNettWtKg,
        averageWeightPerMeter,
      },
    });

    return {
      reportId: targetReportId,
      shiftName: targetShiftName,
      syncedCount: entriesToSync.length,
      createdCount: cuttingEntryCreates.length,
      updatedCount: cuttingEntryUpdates.length,
    };
  });
}
