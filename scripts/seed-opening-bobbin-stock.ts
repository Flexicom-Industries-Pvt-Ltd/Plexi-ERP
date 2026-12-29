import { createRequire } from "module";
import path from "path";
import { db } from "../src/lib/db";
import {
  ensureQualityMasterForCode,
  canonicalizeQualityCode,
} from "../src/lib/master-data/quality-party-sync";
import { CRATE_WEIGHT_KG, BOBBINS_PER_CRATE } from "../src/lib/tape-plant/bobbin-stock";

const require = createRequire(path.resolve(process.cwd(), "package.json"));
const XLSX = require("xlsx");

const DEFAULT_EXCEL_PATH = "c:/Users/User/Downloads/Bobbin_Stock_29-12-2026-2.xlsx";
const OPENING_DATE = "2026-12-28";
const OPENING_SHIFT_ID = "shift_opening";
const OPENING_SHIFT_NAME = "Opening Stock";

interface BobbinOpeningRow {
  rowNum: number;
  rawParty: string;
  canonicalQuality: string;
  crateCount: number;
  bobbinCount: number;
  netKg: number;
  marking: string;
  notes: string;
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const filePath = args.find((a) => !a.startsWith("--")) || DEFAULT_EXCEL_PATH;

  console.log(`=== Opening Bobbin Stock Seeder (${dryRun ? "DRY RUN" : "LIVE DB WRITE"}) ===`);
  console.log(`Reading: ${filePath}`);

  const wb = XLSX.readFile(filePath, { cellDates: false });
  const ws = wb.Sheets["Bobbin Stock"];
  if (!ws) throw new Error('Missing sheet "Bobbin Stock"');

  const matrix = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: null });
  const parsedRows: BobbinOpeningRow[] = [];

  for (let i = 0; i < matrix.length; i++) {
    const row = matrix[i];
    if (!row) continue;
    const rawParty = String(row[0] ?? "").trim();
    if (!rawParty) continue; // Ignore blank rows (7, 9, 12, 17, 21)
    if (rawParty.toUpperCase().startsWith("BOBBIN STOCK") || rawParty === "Date" || rawParty === "Party Name" || rawParty.toUpperCase().startsWith("TOTAL")) {
      continue;
    }

    const crateCount = Number(row[1]) || 0;
    if (crateCount <= 0) continue;

    const canonicalQuality = canonicalizeQualityCode(rawParty);
    const bobbinCount = Math.round(crateCount * BOBBINS_PER_CRATE);
    const netKg = Number((crateCount * CRATE_WEIGHT_KG).toFixed(2));
    const marking = String(row[3] ?? "").trim();
    const notes = String(row[4] ?? "").trim();

    parsedRows.push({
      rowNum: i + 1,
      rawParty,
      canonicalQuality,
      crateCount,
      bobbinCount,
      netKg,
      marking,
      notes,
    });
  }

  // Merge any duplicates cleanly if the register lists two aliases for the same canonical spec
  const mergedMap = new Map<
    string,
    {
      canonicalQuality: string;
      rawVariants: Set<string>;
      crateCount: number;
      bobbinCount: number;
      netKg: number;
      markings: Set<string>;
      notes: string[];
    }
  >();

  for (const r of parsedRows) {
    const k = r.canonicalQuality.toUpperCase();
    const cur = mergedMap.get(k) || {
      canonicalQuality: r.canonicalQuality,
      rawVariants: new Set<string>(),
      crateCount: 0,
      bobbinCount: 0,
      netKg: 0,
      markings: new Set<string>(),
      notes: [],
    };
    if (r.rawParty !== r.canonicalQuality) cur.rawVariants.add(r.rawParty);
    cur.crateCount += r.crateCount;
    cur.bobbinCount += r.bobbinCount;
    cur.netKg = Number((cur.netKg + r.netKg).toFixed(2));
    if (r.marking && r.marking.toUpperCase() !== "NO") cur.markings.add(r.marking);
    if (r.notes) cur.notes.push(r.notes);
    mergedMap.set(k, cur);
  }

  const aggregated = Array.from(mergedMap.values());
  const totalCrates = aggregated.reduce((s, x) => s + x.crateCount, 0);
  const totalBobbins = aggregated.reduce((s, x) => s + x.bobbinCount, 0);
  const totalKg = Number(aggregated.reduce((s, x) => s + x.netKg, 0).toFixed(2));

  console.log(`Parsed ${parsedRows.length} named rows -> ${aggregated.length} canonical qualities:`);
  console.log(`Totals: ${totalCrates.toLocaleString()} crates | ${totalBobbins.toLocaleString()} bobbins | ${totalKg.toLocaleString()} kg`);
  for (const item of aggregated) {
    console.log(
      `  - ${item.canonicalQuality.padEnd(30)} | ${String(item.crateCount).padStart(5)} cr | ${String(item.netKg).padStart(8)} kg | marking=${Array.from(item.markings).join(",") || "None"}`
    );
  }

  if (dryRun) {
    const existingQuals = await db.qualityMaster.findMany({ select: { qualityId: true, code: true } });
    const existingSet = new Set(existingQuals.map((q) => q.code.trim().toUpperCase()));
    const missing = aggregated.filter((x) => !existingSet.has(x.canonicalQuality.toUpperCase()));
    console.log(`Dry Run: missing canonical qualities in QualityMaster = ${missing.length}`);
    for (const m of missing) console.log(`  + ${m.canonicalQuality}`);
    process.exit(0);
  }

  // 1. Merge aliases + markings into QualityMaster
  for (const item of aggregated) {
    const marking = Array.from(item.markings).join(", ") || null;
    await ensureQualityMasterForCode({
      code: item.canonicalQuality,
      aliases: Array.from(item.rawVariants),
      bobbinMarking: marking,
      isActive: true,
    });
  }
  console.log(`QualityMaster aliases & markings synced for ${aggregated.length} qualities.`);

  // 2. Ensure dedicated inactive Opening Stock shift exists (hidden from operator shift pickers)
  await db.shift.upsert({
    where: { id: OPENING_SHIFT_ID },
    create: {
      id: OPENING_SHIFT_ID,
      name: OPENING_SHIFT_NAME,
      startTime: "00:00",
      endTime: "00:00",
      isActive: false,
    },
    update: {
      name: OPENING_SHIFT_NAME,
      isActive: false,
    },
  });

  // 3. Upsert idempotent TapePlantPostProduction opening stock record
  const entryPayloads = aggregated.map((item, idx) => ({
    id: `opening-bobbin-${idx + 1}`,
    planId: "opening-stock",
    recipeQuality: item.canonicalQuality,
    plannedProductionKg: item.netKg,
    productionDoneKg: item.netKg,
    gapKg: 0,
    wasteKg: 0,
    wastePercent: 0,
    netProductionKg: item.netKg,
    remarks: `Opening Bobbin Stock (29/12/2026 Register): ${item.crateCount} crates (${item.bobbinCount} bobbins)${item.markings.size ? ` | Marking: ${Array.from(item.markings).join(", ")}` : ""}${item.notes.length ? ` | ${item.notes.join("; ")}` : ""}`,
  }));

  await db.tapePlantPostProduction.upsert({
    where: {
      date_shiftId: {
        date: OPENING_DATE,
        shiftId: OPENING_SHIFT_ID,
      },
    },
    create: {
      date: OPENING_DATE,
      shiftId: OPENING_SHIFT_ID,
      operatorName: "Opening Stock Import",
      recipeQuality: aggregated.map((x) => x.canonicalQuality).join(", "),
      plannedProductionKg: totalKg,
      productionDoneKg: totalKg,
      gapKg: 0,
      wasteKg: 0,
      wastePercent: 0,
      netProductionKg: totalKg,
      entries: entryPayloads,
      status: "APPROVED",
      approvedBy: "System Seeder",
      approvedAt: new Date(),
      remarks: "Opening physical bobbin crate balance imported from Bobbin_Stock_29-12-2026-2.xlsx (16 named qualities, 3,121 crates, 39,948.8 kg)",
    },
    update: {
      operatorName: "Opening Stock Import",
      recipeQuality: aggregated.map((x) => x.canonicalQuality).join(", "),
      plannedProductionKg: totalKg,
      productionDoneKg: totalKg,
      gapKg: 0,
      wasteKg: 0,
      wastePercent: 0,
      netProductionKg: totalKg,
      entries: entryPayloads,
      status: "APPROVED",
      remarks: "Opening physical bobbin crate balance imported from Bobbin_Stock_29-12-2026-2.xlsx (16 named qualities, 3,121 crates, 39,948.8 kg)",
    },
  });

  console.log(`Seeded TapePlantPostProduction opening balance: ${aggregated.length} qualities, ${totalCrates} crates, ${totalKg} kg.`);
  console.log("=== Opening Bobbin Stock Seeder Finished Successfully ===");
}

main()
  .catch((err) => {
    console.error("Seeder error:", err);
    process.exit(1);
  })
  .finally(async () => {
    await db.$disconnect();
  });
