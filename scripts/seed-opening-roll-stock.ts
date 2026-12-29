import { createRequire } from "module";
import path from "path";
import { db } from "../src/lib/db";
import {
  ensureQualityMasterForCode,
  ensurePartyAndQualityLink,
  canonicalizeQualityCode,
  inferTapeTypeFromCode,
  parseReedSpaceFromCode,
} from "../src/lib/master-data/quality-party-sync";

const require = createRequire(path.resolve(process.cwd(), "package.json"));
const XLSX = require("xlsx");

const DEFAULT_EXCEL_PATH = "c:/Users/User/Downloads/ALL ROLL DATA DEBOSMITH.xlsx";
const OPENING_SHIFT_NAME = "Opening Stock";

/**
 * Normalizes every legacy Excel (FINAL NAME, QUALITY NAME, TYPE) into an exact canonical QualityMaster.code.
 */
function resolveExcelQualityCode(
  finalNameRaw: string,
  qualityNameRaw: string,
  typeRaw: string
): string {
  const fn = (finalNameRaw || "").trim();
  const qn = (qualityNameRaw || "").trim();
  const tp = (typeRaw || "").trim().toUpperCase();

  // Catch the single Excel typo where an LPP roll (UTCL/YL/67/S1) was pasted with PP FINAL NAME
  if (
    fn.toUpperCase() === "ULTRA/PP/YL/490/76" &&
    (tp === "LPP" || qn.toUpperCase().includes("67"))
  ) {
    return "UTCL/LPP/Y/500/67/S1";
  }

  return canonicalizeQualityCode(fn);
}

interface NewQualitySpec {
  vendor: string;
  tapeType: string;
  colour: string;
  colorGroup: string;
  spacerSize: number | null;
  reedSpaceCm: number | null;
  partyName: string;
  destination: string;
  aliases?: string[];
}

function parseColorMeta(token: string): { colour: string; colorGroup: string } {
  const u = (token || "").toUpperCase();
  if (u === "ORNG" || u === "ORANGE" || u === "ORN") return { colour: "Orange", colorGroup: "Orange" };
  if (u === "YL" || u === "YLO" || u === "Y" || u === "YELLOW") return { colour: "Yellow", colorGroup: "Yellow" };
  if (u === "WHT" || u === "WH" || u === "WHITE" || u === "W") return { colour: "White", colorGroup: "White" };
  if (u === "W+B") return { colour: "WH+BLACK", colorGroup: "White" };
  if (u === "W+R") return { colour: "WH+RED", colorGroup: "White" };
  if (u === "W+O") return { colour: "WH+ORANGE", colorGroup: "White" };
  if (u === "W+Y") return { colour: "WH+YELLOW", colorGroup: "White" };
  if (u === "O+W") return { colour: "ORNG+WHT", colorGroup: "Orange" };
  return { colour: token || "White", colorGroup: "Standard" };
}

function inferPartyFromVendorCode(code: string): { vendor: string; partyName: string; destination: string } {
  const u = code.toUpperCase();
  if (u.startsWith("AADHARSHILA")) return { vendor: "AADHARSHILA", partyName: "Aadharshila", destination: "Primary Unit" };
  if (u.startsWith("AMB-NVCO") || u.startsWith("NUVOCO") || u.startsWith("NVCO")) {
    return { vendor: "ADANI", partyName: "Ambuja", destination: "Unit-1 (Default)" };
  }
  if (u.startsWith("AMB/") || u.startsWith("TOP/")) return { vendor: "ADANI", partyName: "Ambuja", destination: "Unit-1 (Default)" };
  if (u.startsWith("ADD/") || u.startsWith("LOCAL/")) return { vendor: "LOCAL", partyName: "Patch (General)", destination: "In-House / Patch" };
  if (u.startsWith("ANSLIP")) return { vendor: "ANSLIP", partyName: "Anslip", destination: "Primary Unit" };
  if (u.startsWith("BIS/")) return { vendor: "BIS SAMPLE", partyName: "BIS Sample", destination: "Primary Unit" };
  if (u.startsWith("BVCL/")) return { vendor: "UTCL", partyName: "Ultratech Patch", destination: "Unit-1 (Default)" };
  if (u.startsWith("UTCL/") || u.startsWith("ULTRA/")) return { vendor: "UTCL", partyName: "Ultratech", destination: "Unit-1 (Default)" };
  if (u.startsWith("CCI/")) return { vendor: "CCI", partyName: "CCI", destination: "Primary Unit" };
  if (u.startsWith("CMN/")) return { vendor: "CMN", partyName: "Common", destination: "Primary Unit" };
  if (u.startsWith("ELEP/")) return { vendor: "ELEP", partyName: "Elephant", destination: "Primary Unit" };
  if (u.startsWith("FEERUS/") || u.startsWith("FERRUS/")) return { vendor: "FERRUS", partyName: "Ferrus", destination: "Primary Unit" };
  if (u.startsWith("FENA/")) return { vendor: "FENA", partyName: "Fena", destination: "Primary Unit" };
  if (u.startsWith("GRNLND/")) return { vendor: "GRNLND", partyName: "Greenland", destination: "Primary Unit" };
  if (u.startsWith("GYP")) return { vendor: "GYPSUM", partyName: "Gypsum", destination: "Primary Unit" };
  if (u.startsWith("JK/")) return { vendor: "JK", partyName: "JK Super", destination: "Primary Unit" };
  if (u.startsWith("JSW/")) return { vendor: "JSW", partyName: "JSW", destination: "Primary Unit" };
  if (u.startsWith("KARNI/")) return { vendor: "KARNI", partyName: "Maa Karni", destination: "Primary Unit" };
  if (u.startsWith("MAHA")) return { vendor: "MAHARAJA", partyName: "Maharaja", destination: "Primary Unit" };
  if (u.startsWith("MARUTI/")) return { vendor: "MARUTI", partyName: "Maruti", destination: "Primary Unit" };
  if (u.startsWith("SAIFCO/")) return { vendor: "SAIFCO", partyName: "Saifco", destination: "Primary Unit" };
  if (u.startsWith("SHREE/")) return { vendor: "SHREE", partyName: "Shree", destination: "Primary Unit" };
  if (u.startsWith("STAR/")) return { vendor: "STAR", partyName: "Star", destination: "Primary Unit" };
  if (u.startsWith("STRL/")) return { vendor: "STERLING", partyName: "Sterling", destination: "Primary Unit" };
  if (u.startsWith("STYM/")) return { vendor: "SATYAM", partyName: "Satyam", destination: "Primary Unit" };
  if (u.startsWith("TATA/")) return { vendor: "TATA", partyName: "Tata", destination: "Primary Unit" };
  if (u.startsWith("TCI/")) return { vendor: "TCI", partyName: "TCI", destination: "Primary Unit" };
  if (u.startsWith("UMA")) return { vendor: "UMA BRIJ", partyName: "Uma Brij", destination: "Primary Unit" };
  if (u.startsWith("WOND/") || u.startsWith("WNDR/")) return { vendor: "WONDER", partyName: "Wonder", destination: "Primary Unit" };
  return { vendor: "OTHER", partyName: "Grade B / Scrap", destination: "Secondary Sales" };
}

function buildQualitySpecFromCode(code: string, sizeHint: number | null, typeHint: string): NewQualitySpec {
  const parts = code.split("/");
  const tapeType = typeHint || inferTapeTypeFromCode(code);
  const { vendor, partyName, destination } = inferPartyFromVendorCode(code);

  // Locate numeric spacerSize & reedSpaceCm
  let spacerSize = sizeHint;
  let reedSpaceCm = parseReedSpaceFromCode(code);
  let colorToken = "WHT";

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i].trim();
    if (/^(WHT|WH|WHITE|W|YL|YLO|Y|YELLOW|ORNG|ORN|ORANGE|RED|PINK|MIX|W\+B|W\+R|W\+O|W\+Y|O\+W)$/i.test(p)) {
      colorToken = p;
    }
    if (/^\d{3}$/.test(p) && Number(p) >= 400 && Number(p) <= 750 && spacerSize == null) {
      spacerSize = Number(p);
    }
  }
  if (reedSpaceCm == null) {
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i].trim();
      if (/^\d{2}(\.\d+)?$/.test(p)) {
        const val = Number(p);
        if (val >= 40 && val <= 150) {
          reedSpaceCm = val;
          break;
        }
      }
    }
  }

  const { colour, colorGroup } = parseColorMeta(colorToken);
  return {
    vendor,
    tapeType,
    colour,
    colorGroup,
    spacerSize,
    reedSpaceCm,
    partyName,
    destination,
  };
}

function excelSerialOrStringToIsoDate(val: unknown): string {
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, "0");
    const d = String(val.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  if (typeof val === "number" && Number.isFinite(val)) {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${parsed.y}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
    }
  }
  const s = String(val || "").trim();
  if (!s) return "2026-12-28";

  // Handle "16-08-26 / 17-08-26" -> take last date
  const parts = s.split("/").map((p) => p.trim()).filter(Boolean);
  const candidate = s.includes("-") && parts.length >= 2 && /^\d{2}-\d{2}-\d{2,4}$/.test(parts[parts.length - 1])
    ? parts[parts.length - 1]
    : s;

  // dd-mm-yy or dd-mm-yyyy
  const dmY = candidate.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (dmY) {
    const a = Number(dmY[1]);
    const b = Number(dmY[2]);
    let y = Number(dmY[3]);
    if (y < 100) y += 2000;
    // Detect m/d/yyyy vs dd-mm-yy
    const [day, month] = s.includes("-") && !s.includes("/") ? [a, b] : a > 12 ? [a, b] : [b, a];
    return `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  return "2026-12-28";
}

function toNum(v: unknown, fallback = 0): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const s = String(v ?? "").replace(/,/g, "").trim();
  if (!s) return fallback;
  const n = Number(s);
  return Number.isFinite(n) ? n : fallback;
}

interface LoomSeedRow {
  sheet: "PP ROLLS" | "LPP ROLLS";
  srNo: number;
  date: string;
  size: string;
  type: string;
  legacyQualityName: string;
  rawFinalName: string;
  canonicalQuality: string;
  loomNumber: number;
  rollNumber: string;
  meter: number;
  grossWeightKg: number;
  nettWeightKg: number;
  tareWeightKg: number;
  avgWeightPerMeter: number;
  remarks: string;
}

interface LamSeedRow {
  srNo: number;
  loomDate: string;
  lamDate: string;
  size: string;
  type: string;
  legacyQualityName: string;
  rawFinalName: string;
  canonicalQuality: string;
  loomNumber: number;
  rollNumber: string;
  rollMeter: number;
  netWeightBefore: number;
  avgWeightBefore: number;
  productionMeter: number;
  netWeightAfter: number;
  weightDiffKg: number;
  avgWeightAfter: number;
  coating: number;
  remarks: string;
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const filePath = args.find((a) => !a.startsWith("--")) || DEFAULT_EXCEL_PATH;

  console.log(`=== Opening Roll Stock Seeder (${dryRun ? "DRY RUN" : "LIVE DB WRITE"}) ===`);
  console.log(`Reading: ${filePath}`);

  const wb = XLSX.readFile(filePath, { cellDates: false });

  const loomRows: LoomSeedRow[] = [];
  const seenLoomRolls = new Set<string>();
  let skippedLoomDupes = 0;

  for (const sheetName of ["PP ROLLS", "LPP ROLLS"] as const) {
    const ws = wb.Sheets[sheetName];
    if (!ws) throw new Error(`Missing sheet: ${sheetName}`);
    const matrix = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: null });

    for (const row of matrix) {
      if (!row || row[0] === null || row[0] === undefined) continue;
      const firstStr = String(row[0]).trim();
      if (!firstStr || firstStr.toUpperCase() === "SR NO") continue;
      const srNo = parseInt(firstStr, 10);
      if (!Number.isFinite(srNo)) continue;

      const date = excelSerialOrStringToIsoDate(row[1]);
      const sizeVal = toNum(row[2], 0);
      const size = sizeVal > 0 ? String(Math.round(sizeVal)) : "";
      const type = String(row[3] || (sheetName === "PP ROLLS" ? "PP" : "LPP")).trim().toUpperCase();
      const legacyQualityName = String(row[4] || "").trim();
      const rawFinalName = String(row[5] || legacyQualityName).trim();
      const canonicalQuality = resolveExcelQualityCode(rawFinalName, legacyQualityName, type);

      const rawLoom = String(row[6] ?? "").trim();
      const isNilLoom = !rawLoom || rawLoom.toUpperCase() === "NIL";
      const loomNumber = isNilLoom ? 0 : Math.max(0, Math.round(toNum(rawLoom, 0)));

      const rawRoll = String(row[7] ?? "").trim();
      const isNilRoll = !rawRoll || rawRoll.toUpperCase() === "NIL";
      const rollNumber = isNilRoll ? `DE/LEGACY-${srNo}` : rawRoll;

      const normRollKey = rollNumber.toUpperCase();
      if (seenLoomRolls.has(normRollKey)) {
        skippedLoomDupes++;
        continue;
      }
      seenLoomRolls.add(normRollKey);

      const meter = Math.round(toNum(row[8], 0) * 100) / 100;
      const grossWeightKg = Math.round(toNum(row[9], 0) * 100) / 100;
      const nettWeightKg = Math.round(toNum(row[10], 0) * 100) / 100;
      const tareWeightKg = Math.max(0, Math.round((grossWeightKg - nettWeightKg) * 100) / 100);
      const avgWeightPerMeter =
        meter > 0 && nettWeightKg > 0
          ? Math.round(((nettWeightKg * 1000) / meter) * 100) / 100
          : Math.round(toNum(row[11], 0) * 100) / 100;

      const noteParts = [`Opening Stock (${sheetName})`, `SR#${srNo}`];
      if (legacyQualityName) noteParts.push(`Legacy: ${legacyQualityName}`);
      if (rawFinalName && rawFinalName !== canonicalQuality) noteParts.push(`SheetFN: ${rawFinalName}`);
      if (isNilLoom || isNilRoll) noteParts.push("NIL loom/roll in source sheet");
      if (meter > 500 && avgWeightPerMeter > 0 && avgWeightPerMeter < 25) {
        noteParts.push("Verify physical scale wt (low avg g/m in sheet)");
      }

      loomRows.push({
        sheet: sheetName,
        srNo,
        date,
        size,
        type,
        legacyQualityName,
        rawFinalName,
        canonicalQuality,
        loomNumber,
        rollNumber,
        meter,
        grossWeightKg,
        nettWeightKg,
        tareWeightKg,
        avgWeightPerMeter,
        remarks: noteParts.join(" | "),
      });
    }
  }

  const lamRows: LamSeedRow[] = [];
  const seenLamRolls = new Set<string>();
  let skippedLamDupes = 0;

  const lamWs = wb.Sheets["LAMINATED ROLLS"];
  if (!lamWs) throw new Error("Missing sheet: LAMINATED ROLLS");
  const lamMatrix = XLSX.utils.sheet_to_json<any[]>(lamWs, { header: 1, defval: null });

  for (const row of lamMatrix) {
    if (!row || row[0] === null || row[0] === undefined) continue;
    const firstStr = String(row[0]).trim();
    if (!firstStr || firstStr.toUpperCase() === "SR NO") continue;
    const srNo = parseInt(firstStr, 10);
    if (!Number.isFinite(srNo)) continue;

    const rawRoll = String(row[7] ?? "").trim();
    const rollNumber = rawRoll && rawRoll.toUpperCase() !== "NIL" ? rawRoll : `DE/LEGACY-LAM-${srNo}`;
    const normRollKey = rollNumber.toUpperCase();
    if (seenLamRolls.has(normRollKey)) {
      skippedLamDupes++;
      continue;
    }
    seenLamRolls.add(normRollKey);

    const loomDate = excelSerialOrStringToIsoDate(row[1]);
    const lamDate = excelSerialOrStringToIsoDate(row[14] ?? row[1]);
    const sizeVal = toNum(row[2], 0);
    const size = sizeVal > 0 ? String(Math.round(sizeVal)) : "";
    const type = String(row[3] || "LPP").trim().toUpperCase();
    const legacyQualityName = String(row[4] || "").trim();
    const rawFinalName = String(row[5] || legacyQualityName).trim();
    const canonicalQuality = resolveExcelQualityCode(rawFinalName, legacyQualityName, type);
    const loomNumber = Math.max(0, Math.round(toNum(row[6], 0)));

    const rollMeter = Math.round(toNum(row[8], 0) * 100) / 100;
    const netWeightBefore = Math.round(toNum(row[10], 0) * 100) / 100;
    const avgWeightBefore =
      rollMeter > 0 && netWeightBefore > 0
        ? Math.round(((netWeightBefore * 1000) / rollMeter) * 100) / 100
        : Math.round(toNum(row[11], 0) * 100) / 100;

    const productionMeter = Math.round(toNum(row[12], 0) * 100) / 100;
    const netWeightAfter = Math.round(toNum(row[15], 0) * 100) / 100;
    const weightDiffKg = Math.round((netWeightAfter - netWeightBefore) * 100) / 100;
    const avgWeightAfter =
      productionMeter > 0 && netWeightAfter > 0
        ? Math.round(((netWeightAfter * 1000) / productionMeter) * 100) / 100
        : Math.round(toNum(row[16], 0) * 100) / 100;
    const coating =
      productionMeter > 0
        ? Math.round(((weightDiffKg * 1000) / productionMeter) * 100) / 100
        : 0;

    const noteParts = [`Opening Lam Stock`, `SR#${srNo}`, `LoomDate:${loomDate}`];
    if (legacyQualityName) noteParts.push(`Legacy: ${legacyQualityName}`);
    if (rawFinalName && rawFinalName !== canonicalQuality) noteParts.push(`SheetFN: ${rawFinalName}`);
    if (rollMeter > 0 && productionMeter > rollMeter * 1.5) {
      noteParts.push("Slit / 2-web laminated output");
    } else if (netWeightAfter > 0 && netWeightBefore > 0 && netWeightAfter < netWeightBefore) {
      noteParts.push("Partial / split-roll weight output");
    }

    lamRows.push({
      srNo,
      loomDate,
      lamDate,
      size,
      type,
      legacyQualityName,
      rawFinalName,
      canonicalQuality,
      loomNumber,
      rollNumber,
      rollMeter,
      netWeightBefore,
      avgWeightBefore,
      productionMeter,
      netWeightAfter,
      weightDiffKg,
      avgWeightAfter,
      coating,
      remarks: noteParts.join(" | "),
    });
  }

  // Collect all unique (canonicalQuality -> set of rawFinalName + metadata)
  const qualityCollector = new Map<
    string,
    { rawVariants: Set<string>; sizeHint: number | null; typeHint: string }
  >();
  for (const r of loomRows) {
    const entry = qualityCollector.get(r.canonicalQuality) || {
      rawVariants: new Set<string>(),
      sizeHint: r.size ? Number(r.size) : null,
      typeHint: r.type,
    };
    if (r.rawFinalName && r.rawFinalName !== r.canonicalQuality) entry.rawVariants.add(r.rawFinalName);
    qualityCollector.set(r.canonicalQuality, entry);
  }
  for (const r of lamRows) {
    const entry = qualityCollector.get(r.canonicalQuality) || {
      rawVariants: new Set<string>(),
      sizeHint: r.size ? Number(r.size) : null,
      typeHint: r.type,
    };
    if (r.rawFinalName && r.rawFinalName !== r.canonicalQuality) entry.rawVariants.add(r.rawFinalName);
    qualityCollector.set(r.canonicalQuality, entry);
  }

  // Cross-check zero overlap
  let overlapCount = 0;
  for (const r of lamRows) {
    if (seenLoomRolls.has(r.rollNumber.toUpperCase())) overlapCount++;
  }

  console.log(`Parsed PP + LPP Loom rolls: ${loomRows.length} (deduped ${skippedLoomDupes})`);
  console.log(`Parsed Laminated rolls: ${lamRows.length} (deduped ${skippedLamDupes})`);
  console.log(`Cross-sheet roll overlap: ${overlapCount}`);
  console.log(`Distinct canonical qualities across Excel: ${qualityCollector.size}`);

  if (dryRun) {
    const existingQuals = await db.qualityMaster.findMany({ select: { qualityId: true, code: true } });
    const existingSet = new Set(existingQuals.map((q) => q.code.trim().toUpperCase()));
    const toCreate = Array.from(qualityCollector.keys()).filter((c) => !existingSet.has(c.toUpperCase()));
    console.log("Sample parsed dates:", {
      ppFirst: loomRows[0] ? { roll: loomRows[0].rollNumber, date: loomRows[0].date } : null,
      lppFirst: loomRows.find((r) => r.sheet === "LPP ROLLS") ? { roll: loomRows.find((r) => r.sheet === "LPP ROLLS")!.rollNumber, date: loomRows.find((r) => r.sheet === "LPP ROLLS")!.date } : null,
      lamFirst: lamRows[0] ? { roll: lamRows[0].rollNumber, loomDate: lamRows[0].loomDate, lamDate: lamRows[0].lamDate } : null,
      lamStrDate: lamRows.find((r) => r.rollNumber === "DE/12609") ? { roll: "DE/12609", lamDate: lamRows.find((r) => r.rollNumber === "DE/12609")!.lamDate } : null,
    });
    console.log(`Dry Run: ${existingQuals.length} QualityMaster exist; ${toCreate.length} new canonical qualities would be added:`);
    for (const c of toCreate.sort()) console.log(`  + ${c}`);
    process.exit(0);
  }

  // 1. Reconcile QualityMaster, PartyMaster & PartyQualityMapping
  let qCreated = 0;
  let qUpdated = 0;
  for (const [canonicalCode, meta] of Array.from(qualityCollector.entries()).sort((a, b) =>
    a[0].localeCompare(b[0])
  )) {
    const spec = buildQualitySpecFromCode(canonicalCode, meta.sizeHint, meta.typeHint);
    const before = await db.qualityMaster.findFirst({
      where: { code: { equals: canonicalCode, mode: "insensitive" } },
      select: { id: true },
    });

    const qm = await ensureQualityMasterForCode({
      code: canonicalCode,
      aliases: Array.from(meta.rawVariants),
      vendor: spec.vendor,
      tapeType: spec.tapeType,
      colour: spec.colour,
      colorGroup: spec.colorGroup,
      spacerSize: spec.spacerSize,
      reedSpaceCm: spec.reedSpaceCm,
      isActive: true,
    });
    if (qm) {
      if (!before) qCreated++;
      else qUpdated++;

      const linkCount = await db.partyQualityMapping.count({
        where: { qualityMasterId: qm.id, isActive: true },
      });
      if (linkCount === 0) {
        const lastTok = canonicalCode.split("/").pop()?.trim().toUpperCase() || "";
        const grade = /^(S1|S2|HC|CP|SC)$/.test(lastTok) ? lastTok : null;
        await ensurePartyAndQualityLink({
          partyName: spec.partyName,
          destination: spec.destination,
          qualityCode: qm.code,
          grade,
        });
      }
    }
  }
  console.log(`QualityMaster synced: ${qCreated} created, ${qUpdated} updated with Excel aliases.`);

  // 2. Fetch already existing roll numbers so re-runs are 100% idempotent
  const existingLoom = await db.loomRollCuttingEntry.findMany({ select: { rollNumber: true } });
  const existingLoomSet = new Set(existingLoom.map((e) => e.rollNumber.trim().toUpperCase()));

  const existingLam = await db.laminationProductionEntry.findMany({ select: { rollNumber: true } });
  const existingLamSet = new Set(existingLam.map((e) => e.rollNumber.trim().toUpperCase()));

  // 3. Upsert Loom Opening Stock grouped by date
  const loomByDate = new Map<string, LoomSeedRow[]>();
  for (const r of loomRows) {
    if (existingLoomSet.has(r.rollNumber.toUpperCase())) continue;
    const bucket = loomByDate.get(r.date) || [];
    bucket.push(r);
    loomByDate.set(r.date, bucket);
  }

  let loomInserted = 0;
  let loomReportsTouched = 0;
  for (const [date, items] of Array.from(loomByDate.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
    let report = await db.loomRollCuttingReport.findUnique({
      where: { date_shiftName: { date, shiftName: OPENING_SHIFT_NAME } },
      include: { entries: { select: { sequence: true } } },
    });

    if (!report) {
      report = await db.loomRollCuttingReport.create({
        data: {
          date,
          shiftName: OPENING_SHIFT_NAME,
          supervisorName: "Opening Stock Import",
          preparedBy: "System Seeder",
          status: "APPROVED",
          remarks: "Imported from ALL ROLL DATA DEBOSMITH.xlsx (PP + LPP Unlaminated Loom Stock)",
        },
        include: { entries: { select: { sequence: true } } },
      });
    }

    let nextSeq = report.entries.reduce((m, e) => Math.max(m, e.sequence), 0) + 1;
    await db.loomRollCuttingEntry.createMany({
      data: items.map((r) => ({
        reportId: report!.id,
        sequence: nextSeq++,
        rollNumber: r.rollNumber,
        loomNumber: r.loomNumber,
        size: r.size || null,
        qualityType: r.canonicalQuality,
        initialReading: 0,
        finalReading: r.meter,
        meter: r.meter,
        grossWeightKg: r.grossWeightKg,
        tareWeightKg: r.tareWeightKg,
        nettWeightKg: r.nettWeightKg,
        avgWeightPerMeter: r.avgWeightPerMeter,
        supervisorSign: "Opening Stock",
        remarks: r.remarks,
      })),
    });

    // Recompute authoritative report header totals
    const allReportEntries = await db.loomRollCuttingEntry.findMany({
      where: { reportId: report.id },
      select: { meter: true, grossWeightKg: true, tareWeightKg: true, nettWeightKg: true },
    });
    const totalRollsCount = allReportEntries.length;
    const totalMeters = Math.round(allReportEntries.reduce((s, x) => s + x.meter, 0) * 100) / 100;
    const totalGrossWtKg = Math.round(allReportEntries.reduce((s, x) => s + x.grossWeightKg, 0) * 100) / 100;
    const totalTareWtKg = Math.round(allReportEntries.reduce((s, x) => s + x.tareWeightKg, 0) * 100) / 100;
    const totalNettWtKg = Math.round(allReportEntries.reduce((s, x) => s + x.nettWeightKg, 0) * 100) / 100;
    const averageWeightPerMeter =
      totalMeters > 0 ? Math.round(((totalNettWtKg * 1000) / totalMeters) * 100) / 100 : 0;

    await db.loomRollCuttingReport.update({
      where: { id: report.id },
      data: {
        totalRollsCount,
        totalMeters,
        totalGrossWtKg,
        totalTareWtKg,
        totalNettWtKg,
        averageWeightPerMeter,
        status: "APPROVED",
      },
    });

    loomInserted += items.length;
    loomReportsTouched++;
  }
  console.log(`Loom Roll Stock seeded: ${loomInserted} rolls across ${loomReportsTouched} date buckets.`);

  // 4. Upsert Lamination Opening Stock grouped by lamination date
  const lamByDate = new Map<string, LamSeedRow[]>();
  for (const r of lamRows) {
    if (existingLamSet.has(r.rollNumber.toUpperCase())) continue;
    const bucket = lamByDate.get(r.lamDate) || [];
    bucket.push(r);
    lamByDate.set(r.lamDate, bucket);
  }

  let lamInserted = 0;
  let lamReportsTouched = 0;
  for (const [date, items] of Array.from(lamByDate.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
    let report = await db.laminationProductionReport.findUnique({
      where: { date_shiftName: { date, shiftName: OPENING_SHIFT_NAME } },
      include: { entries: { select: { sequence: true } } },
    });

    if (!report) {
      report = await db.laminationProductionReport.create({
        data: {
          date,
          shiftName: OPENING_SHIFT_NAME,
          operatorName: "Opening Stock Import",
          supervisorName: "Opening Stock Import",
          status: "APPROVED",
          remarks: "Imported from ALL ROLL DATA DEBOSMITH.xlsx (LAMINATED ROLLS)",
        },
        include: { entries: { select: { sequence: true } } },
      });
    }

    let nextSeq = report.entries.reduce((m, e) => Math.max(m, e.sequence), 0) + 1;
    await db.laminationProductionEntry.createMany({
      data: items.map((r) => ({
        reportId: report!.id,
        sequence: nextSeq++,
        quality: r.canonicalQuality,
        size: r.size || null,
        loomNumber: r.loomNumber,
        rollNumber: r.rollNumber,
        rollMeter: r.rollMeter,
        netWeightBefore: r.netWeightBefore,
        avgWeightBefore: r.avgWeightBefore,
        productionMeter: r.productionMeter,
        netWeightAfter: r.netWeightAfter,
        weightDiffKg: r.weightDiffKg,
        avgWeightAfter: r.avgWeightAfter,
        coating: r.coating,
        remarks: r.remarks,
        loomRollCuttingEntryId: null,
      })),
    });

    // Recompute authoritative lamination header totals
    const allLamEntries = await db.laminationProductionEntry.findMany({
      where: { reportId: report.id },
      select: {
        rollMeter: true,
        netWeightBefore: true,
        productionMeter: true,
        netWeightAfter: true,
        weightDiffKg: true,
      },
    });
    const totalRollMtrs = Math.round(allLamEntries.reduce((s, x) => s + x.rollMeter, 0) * 100) / 100;
    const totalNetWtBefore = Math.round(allLamEntries.reduce((s, x) => s + x.netWeightBefore, 0) * 100) / 100;
    const avgWtBefore = totalRollMtrs > 0 ? Math.round(((totalNetWtBefore * 1000) / totalRollMtrs) * 100) / 100 : 0;
    const totalProductionMtrs = Math.round(allLamEntries.reduce((s, x) => s + x.productionMeter, 0) * 100) / 100;
    const totalNetWtAfter = Math.round(allLamEntries.reduce((s, x) => s + x.netWeightAfter, 0) * 100) / 100;
    const totalWeightDiffKg = Math.round(allLamEntries.reduce((s, x) => s + x.weightDiffKg, 0) * 100) / 100;
    const avgWtAfter =
      totalProductionMtrs > 0 ? Math.round(((totalNetWtAfter * 1000) / totalProductionMtrs) * 100) / 100 : 0;
    const avgCoating =
      totalProductionMtrs > 0 ? Math.round(((totalWeightDiffKg * 1000) / totalProductionMtrs) * 100) / 100 : 0;

    await db.laminationProductionReport.update({
      where: { id: report.id },
      data: {
        totalRollMtrs,
        totalNetWtBefore,
        avgWtBefore,
        totalProductionMtrs,
        totalNetWtAfter,
        totalWeightDiffKg,
        avgWtAfter,
        avgCoating,
        status: "APPROVED",
      },
    });

    lamInserted += items.length;
    lamReportsTouched++;
  }
  console.log(`Lam Roll Stock seeded: ${lamInserted} rolls across ${lamReportsTouched} date buckets.`);
  console.log("=== Opening Roll Stock Seeder Finished Successfully ===");
}

main()
  .catch((err) => {
    console.error("Seeder error:", err);
    process.exit(1);
  })
  .finally(async () => {
    await db.$disconnect();
  });
