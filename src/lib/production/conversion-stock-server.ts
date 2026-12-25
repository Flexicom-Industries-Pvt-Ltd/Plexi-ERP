import { db } from "@/lib/db";
import {
  loadQualityPartyCatalog,
  resolveRollQualityAndParties,
} from "@/lib/production/roll-quality-enrichment";
import {
  computeConversionProductionStockSummary,
  CONVERTEX_MACHINES,
  ConversionDivision,
  ConversionProductionStockApiResponse,
  ConversionStockRawEntry,
  VALVOMATIC_MACHINES,
} from "@/lib/production/conversion-stock-types";

export async function loadConversionProductionStock(
  division: ConversionDivision,
  searchParams: URLSearchParams
): Promise<ConversionProductionStockApiResponse> {
  const search = (searchParams.get("search") || "").trim().toLowerCase();
  const quality = (searchParams.get("quality") || "ALL").trim();
  const companyName = (searchParams.get("companyName") || "ALL").trim();
  const shiftName = (searchParams.get("shiftName") || "ALL").trim();
  const machineNo = (searchParams.get("machineNo") || "ALL").trim();
  const dateFrom = searchParams.get("dateFrom") || "";
  const dateTo = searchParams.get("dateTo") || "";
  const singleDate = searchParams.get("date") || "";

  const defaultMachine = division === "VALVOMATIC" ? "Valvomatic-1" : "Convertex-1";
  const availableMachines =
    division === "VALVOMATIC" ? [...VALVOMATIC_MACHINES] : [...CONVERTEX_MACHINES];

  const whereCondition: any = {
    OR: [{ productionPcs: { gt: 0 } }, { productionKg: { gt: 0 } }],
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

  const entrySelect = {
    id: true,
    rollNumber: true,
    quality: true,
    partyName: true,
    companyName: true,
    unitName: true,
    productionPcs: true,
    productionKg: true,
    report: {
      select: {
        date: true,
        shiftName: true,
        machineNo: true,
      },
    },
  } as const;

  const [entries, shifts, catalog] = await Promise.all([
    division === "CONVERTEX"
      ? db.convertexDailyReportEntry.findMany({
          where: whereCondition,
          select: entrySelect,
          orderBy: [{ report: { date: "desc" } }, { createdAt: "desc" }],
          take: 2500,
        })
      : db.valvomaticDailyReportEntry.findMany({
          where: whereCondition,
          select: entrySelect,
          orderBy: [{ report: { date: "desc" } }, { createdAt: "desc" }],
          take: 2500,
        }),
    db.shift.findMany({
      where: { isActive: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    loadQualityPartyCatalog(),
  ]);

  const mapped: ConversionStockRawEntry[] = entries.map((e) => {
    const rawQual = (e.quality || e.partyName || "").trim();
    const resolved = resolveRollQualityAndParties(rawQual, catalog);
    const singleLinked =
      resolved.linkedParties.length === 1 ? resolved.linkedParties[0] : undefined;

    const comp = (e.companyName || singleLinked?.companyName || "").trim() || "Unassigned";
    const unit = (e.unitName || singleLinked?.unitName || "").trim();
    const partyDisplayName =
      comp === "Unassigned" ? "Unassigned" : unit ? `${comp} - ${unit}` : comp;

    return {
      id: e.id,
      rollNumber: (e.rollNumber || "").trim(),
      quality: resolved.canonicalQuality,
      qualityId: resolved.qualityId,
      companyName: comp,
      unitName: unit,
      partyDisplayName,
      productionPcs: Number(e.productionPcs) || 0,
      productionKg: Number(e.productionKg) || 0,
      date: e.report?.date || "",
      shiftName: e.report?.shiftName || "Day Shift",
      machineNo: e.report?.machineNo || defaultMachine,
    };
  });

  const filtered = mapped.filter((r) => {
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
        r.quality,
        r.qualityId || "",
        r.companyName,
        r.unitName,
        r.partyDisplayName,
        r.rollNumber,
        r.machineNo,
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const summary = computeConversionProductionStockSummary(filtered);

  const availableQualities = Array.from(
    new Set(mapped.map((r) => r.quality).filter(Boolean))
  )
    .sort((a, b) => a.localeCompare(b))
    .map((code) => ({ code }));

  const availableParties = Array.from(
    new Set(
      mapped
        .map((r) => r.companyName)
        .filter((c) => c && c !== "Unassigned")
    )
  ).sort((a, b) => a.localeCompare(b));

  return {
    success: true,
    division,
    summary,
    availableQualities,
    availableParties,
    availableShifts: shifts,
    availableMachines,
  };
}
