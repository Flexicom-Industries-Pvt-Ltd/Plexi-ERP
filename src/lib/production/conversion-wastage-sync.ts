/**
 * Shared client-safe helper for automatically synchronizing Daily Production rolls
 * into Convertex & Valvomatic Wastage sheets without losing logged wastage weights.
 */

export interface LinkedConversionProductionEntry {
  rollNumber: string;
  quality: string;
  companyName?: string;
  unitName?: string;
  productionKg: number;
}

export interface ConversionWastageSyncRowLike {
  id?: string;
  sequence: number;
  rollNumber: string;
  quality: string;
  companyName?: string;
  productionKg: number;
  loomWasteKg: number;
  lamWasteKg: number;
  printWasteKg: number;
  machineWasteKg: number;
  coverPatchWasteKg: number;
  remarks?: string;
}

export function normalizeConversionRollKey(rollNumber?: string | null): string {
  return String(rollNumber || "").trim().toUpperCase();
}

export function formatConversionCompanyDisplay(
  companyName?: string | null,
  unitName?: string | null
): string {
  const company = String(companyName || "").trim();
  const unit = String(unitName || "").trim();
  if (!company) return "";
  if (!unit) return company;
  if (company.toLowerCase().includes(unit.toLowerCase())) return company;
  return `${company} - ${unit}`;
}

export function hasConversionWastageRowContent(
  e: Partial<ConversionWastageSyncRowLike>
): boolean {
  return Boolean(
    (e.rollNumber && String(e.rollNumber).trim()) ||
      (e.quality && String(e.quality).trim()) ||
      (e.companyName && String(e.companyName).trim()) ||
      Number(e.productionKg) > 0 ||
      Number(e.loomWasteKg) > 0 ||
      Number(e.lamWasteKg) > 0 ||
      Number(e.printWasteKg) > 0 ||
      Number(e.machineWasteKg) > 0 ||
      Number(e.coverPatchWasteKg) > 0 ||
      (e.remarks && String(e.remarks).trim())
  );
}

export interface MergeLinkedProductionWastageParams<
  T extends ConversionWastageSyncRowLike,
> {
  existingEntries: T[];
  linkedProductionEntries: LinkedConversionProductionEntry[];
  calculateRow: (item: Partial<T>) => T;
  deletedEntryKeys?: Set<string>;
}

export interface MergeLinkedProductionWastageResult<
  T extends ConversionWastageSyncRowLike,
> {
  entries: T[];
  addedCount: number;
  updatedCount: number;
  changed: boolean;
}

/**
 * Merges rolls from the shift's Daily Production Report into the Wastage Report:
 * - Preserves all existing wastage rows and their already-entered scrap weights/remarks.
 * - Updates existing matching rolls' companyName (when missing), quality (when missing/generic),
 *   and productionKg (when Daily Production has > 0 kg and differs).
 * - Automatically appends any newly produced rolls from Daily Production that aren't in Wastage yet
 *   (unless explicitly deleted by the user in this unsaved session).
 */
export function mergeLinkedProductionWithWastageEntries<
  T extends ConversionWastageSyncRowLike,
>({
  existingEntries,
  linkedProductionEntries,
  calculateRow,
  deletedEntryKeys,
}: MergeLinkedProductionWastageParams<T>): MergeLinkedProductionWastageResult<T> {
  const filledExisting = existingEntries.filter(hasConversionWastageRowContent);
  const linkedByRoll = new Map<string, LinkedConversionProductionEntry>();

  for (const prod of linkedProductionEntries) {
    const rollKey = normalizeConversionRollKey(prod.rollNumber);
    if (!rollKey || linkedByRoll.has(rollKey)) continue;
    linkedByRoll.set(rollKey, prod);
  }

  let updatedCount = 0;
  let addedCount = 0;
  const seenRolls = new Set<string>();

  const merged: T[] = filledExisting.map((row, idx) => {
    const rollKey = normalizeConversionRollKey(row.rollNumber);
    if (rollKey) seenRolls.add(rollKey);

    const linked = rollKey ? linkedByRoll.get(rollKey) : undefined;
    if (!linked) {
      return calculateRow({
        ...row,
        sequence: idx + 1,
      });
    }

    const currentQuality = String(row.quality || "").trim();
    const isGenericQuality =
      !currentQuality ||
      currentQuality === "Standard" ||
      currentQuality === "Standard Quality";
    const linkedQuality = String(linked.quality || "").trim();
    const nextQuality =
      isGenericQuality && linkedQuality ? linkedQuality : currentQuality || linkedQuality;

    const currentCompany = String(row.companyName || "").trim();
    const linkedCompany = formatConversionCompanyDisplay(
      linked.companyName,
      linked.unitName
    );
    const nextCompany = currentCompany || linkedCompany;

    const linkedProdKg = Number(linked.productionKg) || 0;
    const currentProdKg = Number(row.productionKg) || 0;
    const nextProdKg =
      linkedProdKg > 0 && Math.abs(linkedProdKg - currentProdKg) > 0.005
        ? linkedProdKg
        : currentProdKg;

    if (
      nextQuality !== currentQuality ||
      nextCompany !== currentCompany ||
      Math.abs(nextProdKg - currentProdKg) > 0.005
    ) {
      updatedCount += 1;
    }

    return calculateRow({
      ...row,
      sequence: idx + 1,
      quality: nextQuality,
      companyName: nextCompany,
      productionKg: nextProdKg,
    });
  });

  for (const prod of linkedProductionEntries) {
    const rollKey = normalizeConversionRollKey(prod.rollNumber);
    if (!rollKey) continue;
    if (seenRolls.has(rollKey)) continue;
    if (deletedEntryKeys?.has(rollKey)) continue;

    seenRolls.add(rollKey);
    addedCount += 1;

    merged.push(
      calculateRow({
        sequence: merged.length + 1,
        rollNumber: String(prod.rollNumber || "").trim(),
        quality: String(prod.quality || "").trim(),
        companyName: formatConversionCompanyDisplay(
          prod.companyName,
          prod.unitName
        ),
        productionKg: Number(prod.productionKg) || 0,
        loomWasteKg: 0,
        lamWasteKg: 0,
        printWasteKg: 0,
        machineWasteKg: 0,
        coverPatchWasteKg: 0,
        remarks: "",
      } as Partial<T>)
    );
  }

  return {
    entries: merged,
    addedCount,
    updatedCount,
    changed: addedCount > 0 || updatedCount > 0,
  };
}
