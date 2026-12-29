import { db } from "@/lib/db";
import { normalizeRollNumberKey } from "@/lib/lamination/roll-stock-sync";
import {
  loadQualityPartyCatalog,
  resolveRollQualityAndParties,
} from "@/lib/production/roll-quality-enrichment";
import type { AvailableConversionRoll } from "@/lib/production/conversion-roll-selection";

export type { AvailableConversionRoll, ConversionRowLike } from "@/lib/production/conversion-roll-selection";
export { resolveConversionRollSelection } from "@/lib/production/conversion-roll-selection";

export async function loadAvailableConversionRolls(options?: {
  search?: string;
  limit?: number;
}): Promise<AvailableConversionRoll[]> {
  const search = (options?.search || "").trim();
  const take = Math.min(Math.max(Number(options?.limit) || 2000, 1), 5000);

  const where: any = {
    rollNumber: { not: "" },
  };
  if (search) {
    where.OR = [
      { rollNumber: { contains: search, mode: "insensitive" } },
      { companyName: { contains: search, mode: "insensitive" } },
      { unitName: { contains: search, mode: "insensitive" } },
      { quality: { contains: search, mode: "insensitive" } },
    ];
  }

  const [printingEntries, lamEntries, catalog] = await Promise.all([
    db.printingDailyReportEntry.findMany({
      where,
      include: {
        report: {
          select: {
            date: true,
            shiftName: true,
            machineNo: true,
          },
        },
      },
      orderBy: [{ report: { date: "desc" } }, { createdAt: "desc" }],
      take,
    }),
    db.laminationProductionEntry.findMany({
      where: { rollNumber: { not: "" } },
      select: { rollNumber: true },
    }),
    loadQualityPartyCatalog(),
  ]);

  const lamRollKeys = new Set<string>();
  for (const le of lamEntries) {
    const key = normalizeRollNumberKey(le.rollNumber);
    if (key) lamRollKeys.add(key);
  }

  const seenRollKeys = new Set<string>();
  const rolls: AvailableConversionRoll[] = [];

  for (const p of printingEntries) {
    const rn = (p.rollNumber || "").trim();
    if (!rn) continue;
    const normKey = normalizeRollNumberKey(rn);
    if (seenRollKeys.has(normKey)) continue;
    seenRollKeys.add(normKey);

    const rollMtr = Number(p.printMeter) || Number(p.productionMeter) || 0;
    const netWeight = Number(p.netWeight) || 0;
    const avg =
      rollMtr > 0 && netWeight > 0
        ? (netWeight / rollMtr) * 1000
        : Number(p.avgWeight) || 0;
    const resolved = resolveRollQualityAndParties(p.quality, catalog);
    const singleLinked =
      resolved.linkedParties.length === 1 ? resolved.linkedParties[0] : undefined;

    const companyName = (p.companyName || singleLinked?.companyName || "").trim();
    const unitName = (p.unitName || singleLinked?.unitName || "").trim();
    const grade = (p.grade || singleLinked?.grade || "").trim();
    const targetMtrs =
      Number(p.targetProductionMtrs) ||
      Number(singleLinked?.targetProductionMtrs) ||
      0;

    rolls.push({
      id: p.id,
      rollNumber: rn,
      laminationState: lamRollKeys.has(normKey) ? "LAM" : "UNLAM",
      quality: resolved.canonicalQuality,
      qualityId: resolved.qualityId,
      denier: resolved.denier,
      colour: resolved.colour,
      size: resolved.resolvedSize,
      linkedParties: resolved.linkedParties,
      companyName,
      unitName,
      grade,
      targetProductionPcs: targetMtrs > 0 ? Math.round(targetMtrs / 0.6) : null,
      partyName: companyName || resolved.canonicalQuality,
      loomNumber: p.loomNumber || "",
      rollMtr: Math.round(rollMtr * 100) / 100,
      netWeight: Math.round(netWeight * 100) / 100,
      avgWeight: Math.round(avg * 100) / 100,
      source: "PRINTING",
      sourceDate: p.report?.date || "",
      sourceShift: p.report?.shiftName || "",
      sourceMachine: p.report?.machineNo || "Machine-1",
    });
  }

  return rolls;
}
