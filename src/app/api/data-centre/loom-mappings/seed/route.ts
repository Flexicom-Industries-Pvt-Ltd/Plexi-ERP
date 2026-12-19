import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireApiAuth } from "@/lib/api-auth";
import { Module } from "@/generated/prisma";
import { logEvent } from "@/lib/logging";

export const dynamic = "force-dynamic";

const MASTER_LOOM_MAPPINGS = [
  {
    "qualityCode": "FERRUS/LPP/WH/450/57/S1",
    "colorGroup": "White",
    "colour": "WHITE",
    "denier": 850,
    "tapeWidth": 2.98,
    "bobbinMarking": "YELLOW",
    "loomNumbers": [],
    "totalLooms": 0,
    "allocationDate": null,
    "activeShifts": [],
    "reedSpaceCm": 57,
    "remarks": "Loom Status 19/12/26"
  },
  {
    "qualityCode": "NOVOCO/LPP/WH/500/64/S1",
    "colorGroup": "White",
    "colour": "WHITE",
    "denier": 850,
    "tapeWidth": 2.98,
    "bobbinMarking": "YELLOW",
    "loomNumbers": [
      33,
      34,
      35,
      40,
      43,
      45,
      49,
      50,
      52,
      88
    ],
    "totalLooms": 10,
    "allocationDate": "2026-12-19",
    "activeShifts": [
      "Day"
    ],
    "reedSpaceCm": 64,
    "remarks": "Loom Status 19/12/26 (Recipe: AMB-NVCO/LPP/WHT/500/64/S1)"
  },
  {
    "qualityCode": "WOND/LPP/WH/500/67/S1",
    "colorGroup": "Yellow",
    "colour": "WHITE",
    "denier": 880,
    "tapeWidth": 2.98,
    "bobbinMarking": "RED",
    "loomNumbers": [],
    "totalLooms": 0,
    "allocationDate": null,
    "activeShifts": [],
    "reedSpaceCm": 67,
    "remarks": "Loom Status 19/12/26 (Recipe: WOND/LPP/WHT/500/67/S1)"
  },
  {
    "qualityCode": "TOP/LPP/WH/500/64/HC",
    "colorGroup": "White",
    "colour": "WHITE",
    "denier": 850,
    "tapeWidth": 2.98,
    "bobbinMarking": "BLACK",
    "loomNumbers": [],
    "totalLooms": 0,
    "allocationDate": null,
    "activeShifts": [],
    "reedSpaceCm": 64,
    "remarks": "Loom Status 19/12/26 (Recipe: TOP/LPP/WHT/500/64/HC)"
  },
  {
    "qualityCode": "CMN/LPP/WH/660/83/CP",
    "colorGroup": "White",
    "colour": "WHITE",
    "denier": 850,
    "tapeWidth": 2.98,
    "bobbinMarking": "BLACK",
    "loomNumbers": [
      17,
      18,
      21
    ],
    "totalLooms": 3,
    "allocationDate": "2026-12-19",
    "activeShifts": [
      "Day"
    ],
    "reedSpaceCm": 83,
    "remarks": "Loom Status 19/12/26"
  },
  {
    "qualityCode": "AD/LPP/WH/500/64/HC",
    "colorGroup": "White",
    "colour": "WHITE",
    "denier": 845,
    "tapeWidth": 2.98,
    "bobbinMarking": "GREEN",
    "loomNumbers": [
      8,
      12,
      31,
      63,
      82,
      84,
      86
    ],
    "totalLooms": 7,
    "allocationDate": "2026-12-19",
    "activeShifts": [
      "Day"
    ],
    "reedSpaceCm": 64,
    "remarks": "Loom Status 19/12/26"
  },
  {
    "qualityCode": "BVCL/LPP/YLO/500/67/HC",
    "colorGroup": "Yellow",
    "colour": "YELLOW",
    "denier": 880,
    "tapeWidth": 2.98,
    "bobbinMarking": "GREEN",
    "loomNumbers": [
      36,
      39,
      51,
      58,
      76,
      77,
      78,
      83,
      85,
      87
    ],
    "totalLooms": 10,
    "allocationDate": "2026-12-19",
    "activeShifts": [
      "Day"
    ],
    "reedSpaceCm": 67,
    "remarks": "Loom Status 19/12/26 (Recipe: BVCL/LPP/Y/500/67/HC)"
  },
  {
    "qualityCode": "STYM/LPP/YLO/500/64/HC",
    "colorGroup": "Yellow",
    "colour": "YELLOW",
    "denier": 855,
    "tapeWidth": 2.98,
    "bobbinMarking": "BLACK",
    "loomNumbers": [
      10,
      14,
      30,
      89
    ],
    "totalLooms": 4,
    "allocationDate": "2026-12-19",
    "activeShifts": [
      "Day"
    ],
    "reedSpaceCm": 64,
    "remarks": "Loom Status 19/12/26"
  },
  {
    "qualityCode": "MAHA/LPP/W+R/500/56",
    "colorGroup": "Light Green",
    "colour": "WH+RED",
    "denier": 700,
    "tapeWidth": 2.98,
    "bobbinMarking": "RE+GR+YL",
    "loomNumbers": [],
    "totalLooms": 0,
    "allocationDate": null,
    "activeShifts": [],
    "reedSpaceCm": 56,
    "remarks": "Loom Status 19/12/26"
  },
  {
    "qualityCode": "MAHA/LPP/WH/450/49",
    "colorGroup": "White",
    "colour": "WHITE",
    "denier": 700,
    "tapeWidth": 2.98,
    "bobbinMarking": "RE+GR+YL",
    "loomNumbers": [],
    "totalLooms": 0,
    "allocationDate": null,
    "activeShifts": [],
    "reedSpaceCm": 49,
    "remarks": "Loom Status 19/12/26"
  },
  {
    "qualityCode": "MAHA/LPP/WH/480/52",
    "colorGroup": "White",
    "colour": "WHITE",
    "denier": 700,
    "tapeWidth": 2.98,
    "bobbinMarking": "RE+GR+YL",
    "loomNumbers": [],
    "totalLooms": 0,
    "allocationDate": null,
    "activeShifts": [],
    "reedSpaceCm": 52,
    "remarks": "Loom Status 19/12/26"
  },
  {
    "qualityCode": "MAHA/LPP/W+R/480/52",
    "colorGroup": "Light Green",
    "colour": "WH+RED",
    "denier": 700,
    "tapeWidth": 2.98,
    "bobbinMarking": "RE+GR+YL",
    "loomNumbers": [],
    "totalLooms": 0,
    "allocationDate": null,
    "activeShifts": [],
    "reedSpaceCm": 52,
    "remarks": "Loom Status 19/12/26"
  },
  {
    "qualityCode": "UTCL/LPP/YLO/500/67/S1",
    "colorGroup": "White",
    "colour": "YELLOW",
    "denier": 880,
    "tapeWidth": 2.98,
    "bobbinMarking": "BLA+GRN",
    "loomNumbers": [
      81
    ],
    "totalLooms": 1,
    "allocationDate": "2026-12-19",
    "activeShifts": [
      "Day"
    ],
    "reedSpaceCm": 67,
    "remarks": "Loom Status 19/12/26 (Recipe: UTCL/LPP/Y/500/67/S1)"
  },
  {
    "qualityCode": "UTCL/LPP/YLO/660/89/CP",
    "colorGroup": "Yellow",
    "colour": "YELLOW",
    "denier": 880,
    "tapeWidth": 2.98,
    "bobbinMarking": "BLA+GRN",
    "loomNumbers": [
      15
    ],
    "totalLooms": 1,
    "allocationDate": "2026-12-19",
    "activeShifts": [
      "Day"
    ],
    "reedSpaceCm": 89,
    "remarks": "Loom Status 19/12/26"
  },
  {
    "qualityCode": "GYPM/LPP/YLO/500/56/HC",
    "colorGroup": "Yellow",
    "colour": "YELLOW",
    "denier": 700,
    "tapeWidth": 2.98,
    "bobbinMarking": "RED+BLACK",
    "loomNumbers": [],
    "totalLooms": 0,
    "allocationDate": null,
    "activeShifts": [],
    "reedSpaceCm": 56,
    "remarks": "Loom Status 19/12/26"
  },
  {
    "qualityCode": "STAR/LPP/WH/500/64/S1",
    "colorGroup": "White",
    "colour": "WHITE",
    "denier": 850,
    "tapeWidth": 2.98,
    "bobbinMarking": "RED+BLACK",
    "loomNumbers": [
      16,
      22,
      23,
      26,
      27,
      28,
      46,
      47,
      48,
      90
    ],
    "totalLooms": 10,
    "allocationDate": "2026-12-19",
    "activeShifts": [
      "Day"
    ],
    "reedSpaceCm": 64,
    "remarks": "Loom Status 19/12/26"
  },
  {
    "qualityCode": "ULTR/PP/YLO/490/76/S1",
    "colorGroup": "Dark Green",
    "colour": "YELLOW",
    "denier": 850,
    "tapeWidth": 2.45,
    "bobbinMarking": "RED",
    "loomNumbers": [
      32,
      37,
      38,
      42,
      56,
      60,
      61,
      62
    ],
    "totalLooms": 8,
    "allocationDate": "2026-12-19",
    "activeShifts": [
      "Day"
    ],
    "reedSpaceCm": 76,
    "remarks": "Loom Status 19/12/26 (Recipe: UTCL/PP/Y/490/76/S1)"
  },
  {
    "qualityCode": "BVCL/PP/YLO/490/75.5/HC",
    "colorGroup": "Yellow",
    "colour": "YELLOW",
    "denier": 840,
    "tapeWidth": 2.45,
    "bobbinMarking": "NO",
    "loomNumbers": [
      44,
      53,
      54,
      57,
      59,
      73,
      74,
      91
    ],
    "totalLooms": 8,
    "allocationDate": "2026-12-19",
    "activeShifts": [
      "Day"
    ],
    "reedSpaceCm": 75.5,
    "remarks": "Loom Status 19/12/26"
  },
  {
    "qualityCode": "AMB/PP/YLO/500/76/S1(NEW)",
    "colorGroup": "White",
    "colour": "YELLOW",
    "denier": 850,
    "tapeWidth": 2.45,
    "bobbinMarking": "NO",
    "loomNumbers": [
      1,
      2,
      6,
      7,
      20,
      29,
      41,
      64,
      65,
      66,
      68,
      69,
      70,
      72,
      75
    ],
    "totalLooms": 15,
    "allocationDate": "2026-12-19",
    "activeShifts": [
      "Day"
    ],
    "reedSpaceCm": 76,
    "remarks": "Loom Status 19/12/26 (Recipe: AMB/PP/Y/500/76/S1)"
  },
  {
    "qualityCode": "STRL/PP/WH/660/72/HC",
    "colorGroup": "White",
    "colour": "WHITE",
    "denier": 600,
    "tapeWidth": 2.45,
    "bobbinMarking": "RED",
    "loomNumbers": [],
    "totalLooms": 0,
    "allocationDate": null,
    "activeShifts": [],
    "reedSpaceCm": 72,
    "remarks": "Loom Status 19/12/26"
  },
  {
    "qualityCode": "AMB/PP/WH/500/76/S1",
    "colorGroup": "Light Green",
    "colour": "WHITE",
    "denier": 860,
    "tapeWidth": 2.45,
    "bobbinMarking": "RED",
    "loomNumbers": [
      3,
      4,
      5,
      9,
      11,
      13,
      19,
      79,
      80
    ],
    "totalLooms": 9,
    "allocationDate": "2026-12-19",
    "activeShifts": [
      "Day"
    ],
    "reedSpaceCm": 76,
    "remarks": "Loom Status 19/12/26 (Recipe: AMB/PP/WHT/500/76/S1)"
  },
  {
    "qualityCode": "JSW/PP/ORENGE/500/76/S1",
    "colorGroup": "Yellow",
    "colour": "ORANGE",
    "denier": 860,
    "tapeWidth": 2.45,
    "bobbinMarking": "NO",
    "loomNumbers": [],
    "totalLooms": 0,
    "allocationDate": null,
    "activeShifts": [],
    "reedSpaceCm": 76,
    "remarks": "Loom Status 19/12/26"
  },
  {
    "qualityCode": "CCI/PP/W+R/480/77/S1",
    "colorGroup": "Light Green",
    "colour": "WH+RED",
    "denier": 860,
    "tapeWidth": 2.45,
    "bobbinMarking": "BLUE",
    "loomNumbers": [],
    "totalLooms": 0,
    "allocationDate": null,
    "activeShifts": [],
    "reedSpaceCm": 77,
    "remarks": "Loom Status 19/12/26"
  },
  {
    "qualityCode": "CCI/PP/YLO/480/77/S1",
    "colorGroup": "Yellow",
    "colour": "YELLOW",
    "denier": 860,
    "tapeWidth": 2.45,
    "bobbinMarking": "RED+BLACK",
    "loomNumbers": [],
    "totalLooms": 0,
    "allocationDate": null,
    "activeShifts": [],
    "reedSpaceCm": 77,
    "remarks": "Loom Status 19/12/26"
  },
  {
    "qualityCode": "CCI/PP/YLO/480/77/HC",
    "colorGroup": "Yellow",
    "colour": "YELLOW",
    "denier": 860,
    "tapeWidth": 2.45,
    "bobbinMarking": "BLACK",
    "loomNumbers": [],
    "totalLooms": 0,
    "allocationDate": null,
    "activeShifts": [],
    "reedSpaceCm": 77,
    "remarks": "Loom Status 19/12/26"
  },
  {
    "qualityCode": "TOP/PP/WH/500/76/HC",
    "colorGroup": "Light Blue",
    "colour": "WHITE",
    "denier": 830,
    "tapeWidth": 2.45,
    "bobbinMarking": "RED+BLUE",
    "loomNumbers": [
      24,
      25
    ],
    "totalLooms": 2,
    "allocationDate": "2026-12-19",
    "activeShifts": [
      "Day"
    ],
    "reedSpaceCm": 76,
    "remarks": "Loom Status 19/12/26 (Recipe: TOP/PP/WHT/500/76/HC)"
  },
  {
    "qualityCode": "UMABRIJ/PP/ORENGE/490/72/HC",
    "colorGroup": "Yellow",
    "colour": "ORANGE",
    "denier": 800,
    "tapeWidth": 2.45,
    "bobbinMarking": "NO",
    "loomNumbers": [],
    "totalLooms": 0,
    "allocationDate": null,
    "activeShifts": [],
    "reedSpaceCm": 72,
    "remarks": "Loom Status 19/12/26"
  },
  {
    "qualityCode": "JSW/PP/PINK/500/76/S1",
    "colorGroup": "Grey",
    "colour": "PINK",
    "denier": 860,
    "tapeWidth": 2.45,
    "bobbinMarking": "NO",
    "loomNumbers": [],
    "totalLooms": 0,
    "allocationDate": null,
    "activeShifts": [],
    "reedSpaceCm": 76,
    "remarks": "Loom Status 19/12/26"
  },
  {
    "qualityCode": "FENA/PP/WH/620/76/S1",
    "colorGroup": "White",
    "colour": "WHITE",
    "denier": 730,
    "tapeWidth": 2.45,
    "bobbinMarking": "NO",
    "loomNumbers": [],
    "totalLooms": 0,
    "allocationDate": null,
    "activeShifts": [],
    "reedSpaceCm": 76,
    "remarks": "Loom Status 19/12/26 (Recipe: FENA/PP/WHT/620/76/S1)"
  },
  {
    "qualityCode": "SHREE/PP/W+ORN/490/75/S1",
    "colorGroup": "Yellow",
    "colour": "WH+ORANGE",
    "denier": 850,
    "tapeWidth": 2.45,
    "bobbinMarking": "NO",
    "loomNumbers": [],
    "totalLooms": 0,
    "allocationDate": null,
    "activeShifts": [],
    "reedSpaceCm": 75,
    "remarks": "Loom Status 19/12/26"
  },
  {
    "qualityCode": "SHREE/PP/WH/490/75/S1",
    "colorGroup": "White",
    "colour": "WHITE",
    "denier": 850,
    "tapeWidth": 2.45,
    "bobbinMarking": "NO",
    "loomNumbers": [],
    "totalLooms": 0,
    "allocationDate": null,
    "activeShifts": [],
    "reedSpaceCm": 75,
    "remarks": "Loom Status 19/12/26"
  },
  {
    "qualityCode": "SAIFCO/PP/WH/490/75/S1",
    "colorGroup": "White",
    "colour": "WHITE",
    "denier": 850,
    "tapeWidth": 2.45,
    "bobbinMarking": "NO",
    "loomNumbers": [
      55,
      67,
      71
    ],
    "totalLooms": 3,
    "allocationDate": "2026-12-19",
    "activeShifts": [
      "Day"
    ],
    "reedSpaceCm": 75,
    "remarks": "Loom Status 19/12/26"
  }
];

export async function POST(_request: NextRequest) {
  const auth = await requireApiAuth({
    module: [Module.DATA_CENTRE, Module.PRODUCTION],
    action: "canCreate",
  });
  if (!auth.ok) return auth.response;

  try {
    let createdCount = 0;
    let updatedCount = 0;

    const recipes = await db.tapePlantRecipe.findMany({
      where: { isActive: true },
      select: { id: true, code: true },
    });
    const recipeByCode = new Map(recipes.map((r) => [r.code.toUpperCase(), r.id]));

    const canonicalCodes = MASTER_LOOM_MAPPINGS.map((m) => m.qualityCode);

    // Clear loom allocations on any stale/legacy mappings not in the canonical master
    await db.loomMachineMapping.updateMany({
      where: { qualityCode: { notIn: canonicalCodes } },
      data: { loomNumbers: [], totalLooms: 0, allocationDate: null, activeShifts: [] },
    });

    for (const item of MASTER_LOOM_MAPPINGS) {
      const existing = await db.loomMachineMapping.findUnique({
        where: { qualityCode: item.qualityCode },
      });
      const matchedRecipeId = recipeByCode.get(item.qualityCode.toUpperCase()) ?? existing?.tapePlantRecipeId ?? null;

      if (existing) {
        await db.loomMachineMapping.update({
          where: { qualityCode: item.qualityCode },
          data: {
            tapePlantRecipeId: matchedRecipeId,
            colorGroup: item.colorGroup,
            colour: item.colour,
            denier: item.denier,
            tapeWidth: item.tapeWidth,
            bobbinMarking: item.bobbinMarking,
            loomNumbers: item.loomNumbers,
            totalLooms: item.totalLooms,
            allocationDate: item.allocationDate,
            activeShifts: item.activeShifts,
            reedSpaceCm: item.reedSpaceCm,
            remarks: item.remarks,
            isActive: true,
          },
        });
        updatedCount++;
      } else {
        await db.loomMachineMapping.create({
          data: {
            qualityCode: item.qualityCode,
            tapePlantRecipeId: matchedRecipeId,
            colorGroup: item.colorGroup,
            colour: item.colour,
            denier: item.denier,
            tapeWidth: item.tapeWidth,
            bobbinMarking: item.bobbinMarking,
            loomNumbers: item.loomNumbers,
            totalLooms: item.totalLooms,
            allocationDate: item.allocationDate,
            activeShifts: item.activeShifts,
            reedSpaceCm: item.reedSpaceCm,
            remarks: item.remarks,
            isActive: true,
          },
        });
        createdCount++;
      }
    }

    await logEvent({
      action: "SEED_LOOM_MAPPINGS",
      module: "DATA_CENTRE",
      severity: "INFO",
      payload: { createdCount, updatedCount, totalProcessed: MASTER_LOOM_MAPPINGS.length },
      meta: { description: `Synced ${MASTER_LOOM_MAPPINGS.length} Loom Machine Mappings from Loom Status Master` },
      userId: auth.user.id,
    });

    return NextResponse.json({
      success: true,
      message: `Master Loom Mappings synced successfully: ${createdCount} created, ${updatedCount} updated.`,
      count: MASTER_LOOM_MAPPINGS.length,
    });
  } catch (error: any) {
    console.error("Error syncing Loom Machine Mappings:", error);
    return NextResponse.json(
      { error: "Failed to sync Loom Machine Mappings" },
      { status: 500 }
    );
  }
}
