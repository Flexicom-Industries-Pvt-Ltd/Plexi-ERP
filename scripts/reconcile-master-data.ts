import { createRequire } from "module";
const require = createRequire("c:/Users/User/Desktop/Flexicom ERP/Plexi-ERP/package.json");
const XLSX = require("xlsx");
import { db } from "c:/Users/User/Desktop/Flexicom ERP/Plexi-ERP/src/lib/db";
import {
  ensureQualityMasterForCode,
  ensurePartyAndQualityLink,
  canonicalizeQualityCode,
  resolveQualityFromCatalog,
} from "c:/Users/User/Desktop/Flexicom ERP/Plexi-ERP/src/lib/master-data/quality-party-sync";

async function main() {
  console.log("=== Reconciling Unified QualityMaster, PartyMaster & PartyQualityMapping ===");

  // 1. Seed QualityMaster from TapePlantRecipe first (authoritative canonical specs + Dual RP)
  const recipes = await db.tapePlantRecipe.findMany({ orderBy: { code: "asc" } });
  for (const r of recipes) {
    const qm = await ensureQualityMasterForCode({
      code: r.code,
      vendor: r.vendor,
      tapeType: r.tapeType,
      denier: r.denier,
      tapeWidth: r.tapeWidth,
      strength: r.strength,
      eloPercent: r.eloPercent,
      colour: r.colour,
      colorGroup: r.colorGroup,
      bobbinMarking: r.bobbinMarking,
      spacerSize: r.spacerSize,
      requiredAsh: r.requiredAsh,
      permissibleFabAsh: r.permissibleFabAsh,
      permissibleTapeAsh: r.permissibleTapeAsh,
      remarks: r.remarks,
      isActive: r.isActive,
    });
    if (qm && r.qualityMasterId !== qm.id) {
      await db.tapePlantRecipe.update({
        where: { id: r.id },
        data: { qualityMasterId: qm.id },
      });
    }
  }
  console.log(`Linked ${recipes.length} TapePlantRecipe rows -> QualityMaster.`);

  // 2. Link & merge LoomMachineMapping rows -> QualityMaster
  const mappings = await db.loomMachineMapping.findMany({ orderBy: { qualityCode: "asc" } });
  for (const m of mappings) {
    const qm = await ensureQualityMasterForCode({
      code: m.qualityCode,
      denier: m.denier,
      tapeWidth: m.tapeWidth,
      colour: m.colour,
      colorGroup: m.colorGroup,
      bobbinMarking: m.bobbinMarking === "NO" ? null : m.bobbinMarking,
      reedSpaceCm: m.reedSpaceCm,
      mesh: m.mesh,
      isActive: m.isActive,
    });
    if (qm && m.qualityMasterId !== qm.id) {
      await db.loomMachineMapping.update({
        where: { id: m.id },
        data: { qualityMasterId: qm.id },
      });
    }
  }
  console.log(`Linked ${mappings.length} LoomMachineMapping rows -> QualityMaster.`);

  // 3. Import any missing specs from Loom Allocations Excel & Planning Excel Sheet 1
  try {
    const wbLoom = XLSX.readFile("c:/Users/User/Downloads/Loom_Summary_Allocations_Continuous Lifetime.xlsx");
    const allocRows = XLSX.utils.sheet_to_json<any[]>(wbLoom.Sheets["Recipe Allocations"], { header: 1, defval: "" });
    for (const row of allocRows.slice(1)) {
      if (!row || !row[1] || String(row[0]).toUpperCase().startsWith("TOTAL")) continue;
      const code = String(row[1]).trim();
      if (!code) continue;
      await ensureQualityMasterForCode({ code });
    }
  } catch (err) {
    console.warn("Skipped Loom Allocations Excel enrichment:", err);
  }

  // 4. Reconcile PartyPrintingDetail -> PartyMaster + PartyQualityMapping
  const partyDetails = await db.partyPrintingDetail.findMany({
    where: { isActive: true },
    orderBy: [{ companyName: "asc" }, { unitName: "asc" }],
  });

  const allMasters = await db.qualityMaster.findMany({ select: { id: true, qualityId: true, code: true, aliases: true } });

  let linkedPartyCount = 0;
  for (const pd of partyDetails) {
    const rawComp = (pd.companyName || "").trim();
    // Skip obvious test/garbage 1-char placeholders created during early typing tests ("A", "acc", "ACC SU")
    if (rawComp.length <= 2 || rawComp === "ACC SU") continue;

    const matchedQ = resolveQualityFromCatalog(pd.quality, allMasters);
    const res = await ensurePartyAndQualityLink({
      partyName: rawComp,
      destination: pd.unitName || "Unit-1",
      qualityCode: matchedQ?.code || pd.quality,
      grade: pd.grade,
      drumSize: pd.drumSize,
      targetProductionMtrs: pd.targetProductionMtrs,
      remarks: pd.remarks,
      isActive: pd.isActive,
    });

    if (res?.party) {
      await db.partyPrintingDetail.update({
        where: { id: pd.id },
        data: {
          partyMasterId: res.party.id,
          qualityMasterId: res.qualityMaster?.id || matchedQ?.id || pd.qualityMasterId,
        },
      });
      linkedPartyCount++;
    }
  }
  console.log(`Reconciled ${linkedPartyCount} PartyPrintingDetail rows -> PartyMaster & PartyQualityMapping.`);

  // 5. Ensure core parties from Party Mapping sheet exist
  const baseParties: Array<{ name: string; dest: string; quality?: string; grade?: string }> = [
    { name: "Ambuja", dest: "Nalagarh", quality: "AMB/PP/WHT/500/76/S1", grade: "S1" },
    { name: "Ambuja", dest: "Unit-1", quality: "AMB-NVCO/LPP/WHT/500/64/S1", grade: "S1" },
    { name: "ACC Suraksha", dest: "Nalagarh", quality: "AMB/PP/WHT/500/76/S1", grade: "S1" },
    { name: "Ultratech", dest: "Roorkee", quality: "UTCL/PP/Y/490/76/S1", grade: "OPC / S1" },
    { name: "Ultratech", dest: "Roorkee", quality: "UTCL/LPP/Y/500/67/S1", grade: "PPC / LPP" },
    { name: "Ultratech", dest: "Jalandhar", quality: "UTCL/PP/Y/490/76/S1", grade: "OPC / S1" },
    { name: "Ultratech Patch", dest: "Unit-1", quality: "BVCL/LPP/Y/500/67/HC", grade: "HC" },
    { name: "Ultratech Patch", dest: "Unit-1", quality: "BVCL/PP/Y/490/76/HC", grade: "HC" },
    { name: "Star", dest: "Primary Unit", quality: "STAR/LPP/WH/500/64/S1", grade: "S1" },
    { name: "Satyam", dest: "Primary Unit", quality: "STYM/LPP/YL/500/64/HC", grade: "HC" },
    { name: "Saifco", dest: "Primary Unit", quality: "SAIFCO/PP/WHT/490/75/S1", grade: "S1" },
    { name: "Wonder", dest: "Primary Unit", quality: "WOND/LPP/WHT/500/67/S1", grade: "S1" },
  ];

  for (const bp of baseParties) {
    await ensurePartyAndQualityLink({
      partyName: bp.name,
      destination: bp.dest,
      qualityCode: bp.quality ? canonicalizeQualityCode(bp.quality) : undefined,
      grade: bp.grade,
    });
  }

  const [qmCount, pmCount, pqmCount] = await Promise.all([
    db.qualityMaster.count(),
    db.partyMaster.count(),
    db.partyQualityMapping.count(),
  ]);
  console.log(`Done -> QualityMaster: ${qmCount}, PartyMaster: ${pmCount}, PartyQualityMapping: ${pqmCount}`);

  await db.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
