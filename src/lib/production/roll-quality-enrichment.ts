import { db } from "@/lib/db";
import { resolveQualityFromCatalog } from "@/lib/master-data/quality-utils";

export interface RollLinkedPartyInfo {
  partyId: string;
  partyCode: string;
  companyName: string;
  unitName: string;
  displayName: string;
  grade: string | null;
  drumSize: string | null;
  targetProductionMtrs: number | null;
}

export interface QualityMasterCatalogEntry {
  id: string;
  qualityId: string;
  code: string;
  aliases: string[];
  tapeType: string;
  denier: number | null;
  tapeWidth: number | null;
  strength: number | null;
  eloPercent: number | null;
  colour: string | null;
  colorGroup: string | null;
  bobbinMarking: string | null;
  spacerSize: number | null;
  reedSpaceCm: number | null;
  mesh: string | null;
  permissibleFabAsh: number | null;
  permissibleTapeAsh: number | null;
  partyLinks: Array<{
    grade: string | null;
    drumSize: string | null;
    targetProductionMtrs: number | null;
    party: {
      id: string;
      partyCode: string;
      partyName: string;
      destination: string;
      displayName: string;
    };
  }>;
}

export interface EnrichedRollQualitySpec {
  qualityMasterId: string | null;
  qualityId: string | null;
  canonicalQuality: string;
  tapeType: string | null;
  denier: number | null;
  tapeWidth: number | null;
  reedSpaceCm: number | null;
  mesh: string | null;
  strength: number | null;
  eloPercent: number | null;
  colour: string | null;
  bobbinMarking: string | null;
  permissibleFabAsh: number | null;
  permissibleTapeAsh: number | null;
  resolvedSize: string | null;
  linkedParties: RollLinkedPartyInfo[];
}

/**
 * Loads active QualityMaster records along with linked active PartyMaster destinations once per request.
 */
export async function loadQualityPartyCatalog(): Promise<QualityMasterCatalogEntry[]> {
  if (!db?.qualityMaster?.findMany) {
    return [];
  }
  const rows = await db.qualityMaster.findMany({
    where: { isActive: true },
    select: {
      id: true,
      qualityId: true,
      code: true,
      aliases: true,
      tapeType: true,
      denier: true,
      tapeWidth: true,
      strength: true,
      eloPercent: true,
      colour: true,
      colorGroup: true,
      bobbinMarking: true,
      spacerSize: true,
      reedSpaceCm: true,
      mesh: true,
      permissibleFabAsh: true,
      permissibleTapeAsh: true,
      partyLinks: {
        where: { isActive: true, party: { isActive: true } },
        select: {
          grade: true,
          drumSize: true,
          targetProductionMtrs: true,
          party: {
            select: {
              id: true,
              partyCode: true,
              partyName: true,
              destination: true,
              displayName: true,
            },
          },
        },
        orderBy: { createdAt: "asc" },
      },
    },
    orderBy: { qualityId: "asc" },
  });
  return Array.isArray(rows) ? rows : [];
}

/**
 * Resolves a raw quality string from any roll entry through canonical QualityMaster & aliases,
 * returning full technical properties and linked Party-Destinations.
 */
export function resolveRollQualityAndParties(
  rawQuality: string | null | undefined,
  catalog: ReadonlyArray<QualityMasterCatalogEntry>
): EnrichedRollQualitySpec {
  const trimmed = (rawQuality || "").trim();
  const matched = resolveQualityFromCatalog(trimmed, catalog);

  if (!matched) {
    return {
      qualityMasterId: null,
      qualityId: null,
      canonicalQuality: trimmed || "STANDARD",
      tapeType: null,
      denier: null,
      tapeWidth: null,
      reedSpaceCm: null,
      mesh: null,
      strength: null,
      eloPercent: null,
      colour: null,
      bobbinMarking: null,
      permissibleFabAsh: null,
      permissibleTapeAsh: null,
      resolvedSize: null,
      linkedParties: [],
    };
  }

  const resolvedSize = matched.reedSpaceCm
    ? String(matched.reedSpaceCm * 10)
    : matched.spacerSize
      ? String(matched.spacerSize * 10)
      : matched.tapeWidth
        ? String(matched.tapeWidth)
        : null;

  return {
    qualityMasterId: matched.id,
    qualityId: matched.qualityId,
    canonicalQuality: matched.code,
    tapeType: matched.tapeType,
    denier: matched.denier,
    tapeWidth: matched.tapeWidth,
    reedSpaceCm: matched.reedSpaceCm,
    mesh: matched.mesh,
    strength: matched.strength,
    eloPercent: matched.eloPercent,
    colour: matched.colour,
    bobbinMarking: matched.bobbinMarking,
    permissibleFabAsh: matched.permissibleFabAsh,
    permissibleTapeAsh: matched.permissibleTapeAsh,
    resolvedSize,
    linkedParties: matched.partyLinks.map((pl) => ({
      partyId: pl.party.id,
      partyCode: pl.party.partyCode,
      companyName: pl.party.partyName,
      unitName: pl.party.destination,
      displayName: pl.party.displayName,
      grade: pl.grade,
      drumSize: pl.drumSize,
      targetProductionMtrs: pl.targetProductionMtrs,
    })),
  };
}
