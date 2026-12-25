import {
  formatConversionCompanyDisplay,
  LinkedConversionProductionEntry,
  normalizeConversionRollKey,
} from "@/lib/production/conversion-wastage-sync";
import {
  loadQualityPartyCatalog,
  resolveRollQualityAndParties,
} from "@/lib/production/roll-quality-enrichment";

interface DailyProductionEntryLike {
  rollNumber: string;
  quality?: string | null;
  partyName?: string | null;
  companyName?: string | null;
  unitName?: string | null;
  productionKg?: number | null;
}

interface WastageEntryLike {
  rollNumber: string;
  quality?: string | null;
  companyName?: string | null;
  [key: string]: any;
}

/**
 * Enriches Daily Production entries for a shift/machine with canonical Quality
 * and Company Name (using Party/Quality catalog fallback when companyName is blank).
 */
export async function enrichLinkedConversionProductionEntries(
  entries: DailyProductionEntryLike[]
): Promise<LinkedConversionProductionEntry[]> {
  if (!entries || entries.length === 0) return [];
  const catalog = await loadQualityPartyCatalog();

  return entries.map((e) => {
    const rawQuality = e.quality || e.partyName || "";
    const resolved = resolveRollQualityAndParties(rawQuality, catalog);
    const singleLinked =
      resolved.linkedParties.length === 1 ? resolved.linkedParties[0] : undefined;

    const rawCompany = (e.companyName || singleLinked?.companyName || "").trim();
    const rawUnit = (e.unitName || singleLinked?.unitName || "").trim();
    const companyDisplay = formatConversionCompanyDisplay(rawCompany, rawUnit);

    return {
      rollNumber: String(e.rollNumber || "").trim(),
      quality: resolved.canonicalQuality || String(rawQuality).trim(),
      companyName: companyDisplay,
      unitName: rawUnit,
      productionKg: Number(e.productionKg) || 0,
    };
  });
}

/**
 * Backfills missing companyName on saved Wastage entries using the shift's
 * linked Daily Production entries (or single-party Quality catalog mapping).
 */
export async function enrichSavedConversionWastageEntries<T extends WastageEntryLike>(
  wastageEntries: T[],
  linkedEntries: LinkedConversionProductionEntry[]
): Promise<T[]> {
  if (!wastageEntries || wastageEntries.length === 0) return [];

  const linkedByRoll = new Map<string, LinkedConversionProductionEntry>();
  for (const item of linkedEntries) {
    const key = normalizeConversionRollKey(item.rollNumber);
    if (key && !linkedByRoll.has(key)) {
      linkedByRoll.set(key, item);
    }
  }

  const needsCatalog = wastageEntries.some((e) => !e.companyName || !String(e.companyName).trim());
  const catalog = needsCatalog ? await loadQualityPartyCatalog() : null;

  return wastageEntries.map((e) => {
    const existingCompany = String(e.companyName || "").trim();
    if (existingCompany) return e;

    const key = normalizeConversionRollKey(e.rollNumber);
    const linked = key ? linkedByRoll.get(key) : undefined;
    if (linked?.companyName) {
      return {
        ...e,
        companyName: formatConversionCompanyDisplay(linked.companyName, linked.unitName),
        quality:
          !e.quality || e.quality === "Standard" || e.quality === "Standard Quality"
            ? linked.quality || e.quality
            : e.quality,
      };
    }

    if (catalog && e.quality) {
      const resolved = resolveRollQualityAndParties(e.quality, catalog);
      if (resolved.linkedParties.length === 1) {
        const single = resolved.linkedParties[0];
        return {
          ...e,
          companyName: formatConversionCompanyDisplay(single.companyName, single.unitName),
        };
      }
    }

    return e;
  });
}
