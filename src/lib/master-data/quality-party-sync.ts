import { db } from "@/lib/db";
import {
  QUALITY_ALIAS_TO_CANONICAL,
  buildStructuredQualityCode,
  canonicalizeQualityCode,
  getKnownAliasesForCanonical,
  inferTapeTypeFromCode,
  parseReedSpaceFromCode,
  formatPartyDisplayName,
  normalizeDestination,
  formatSequentialCode,
  resolveQualityFromCatalog,
  type QualityLike,
} from "./quality-utils";

export {
  QUALITY_ALIAS_TO_CANONICAL,
  buildStructuredQualityCode,
  canonicalizeQualityCode,
  getKnownAliasesForCanonical,
  inferTapeTypeFromCode,
  parseReedSpaceFromCode,
  formatPartyDisplayName,
  normalizeDestination,
  formatSequentialCode,
  resolveQualityFromCatalog,
  type QualityLike,
};

/**
 * Generates the next guaranteed collision-free sequential Quality ID (`Q001`, `Q002`, ...)
 * mirroring server-side monotonic Roll Number allocation.
 */
export async function generateNextQualityId(tx: any = db): Promise<string> {
  const existing = await tx.qualityMaster.findMany({
    select: { qualityId: true },
  });
  let maxNum = 0;
  for (const row of existing) {
    const m = String(row.qualityId || "").match(/^Q(\d+)$/i);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  let seq = maxNum + 1;
  let candidate = formatSequentialCode("Q", seq, 3);
  while (true) {
    const conflict = await tx.qualityMaster.findUnique({
      where: { qualityId: candidate },
      select: { id: true },
    });
    if (!conflict) break;
    seq += 1;
    candidate = formatSequentialCode("Q", seq, 3);
  }
  return candidate;
}

export async function generateNextPartyCode(tx: any = db): Promise<string> {
  const existing = await tx.partyMaster.findMany({
    select: { partyCode: true },
  });
  let maxNum = 0;
  for (const row of existing) {
    const m = String(row.partyCode || "").match(/^PTY-(\d+)$/i);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return formatSequentialCode("PTY-", maxNum + 1, 3);
}

export interface UpsertQualityMasterInput {
  code: string;
  aliases?: string[];
  vendor?: string | null;
  tapeType?: string | null;
  denier?: number | null;
  tapeWidth?: number | null;
  strength?: number | null;
  eloPercent?: number | null;
  colour?: string | null;
  colorGroup?: string | null;
  bobbinMarking?: string | null;
  spacerSize?: number | null;
  reedSpaceCm?: number | null;
  mesh?: string | null;
  requiredAsh?: number | null;
  permissibleFabAsh?: number | null;
  permissibleTapeAsh?: number | null;
  remarks?: string | null;
  isActive?: boolean;
}

/**
 * Ensures a canonical QualityMaster row exists and merges properties cleanly without clobbering existing fields with nulls.
 */
export async function ensureQualityMasterForCode(
  input: UpsertQualityMasterInput,
  tx: any = db
) {
  const rawCode = (input.code || "").trim();
  if (!rawCode) return null;

  const canonicalCode = canonicalizeQualityCode(rawCode);
  const knownAliases = getKnownAliasesForCanonical(canonicalCode);

  const all = (await tx.qualityMaster.findMany({
    select: {
      id: true,
      qualityId: true,
      code: true,
      aliases: true,
      vendor: true,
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
      requiredAsh: true,
      permissibleFabAsh: true,
      permissibleTapeAsh: true,
      remarks: true,
      isActive: true,
    },
  })) as Array<{
    id: string;
    qualityId: string;
    code: string;
    aliases: string[];
    vendor: string | null;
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
    requiredAsh: number | null;
    permissibleFabAsh: number | null;
    permissibleTapeAsh: number | null;
    remarks: string | null;
    isActive: boolean;
  }>;

  const existing = resolveQualityFromCatalog(rawCode, all);
  const aliasSet = new Set<string>([
    ...(existing?.aliases || []),
    ...knownAliases,
    ...(input.aliases || []),
  ]);
  if (rawCode !== (existing?.code || canonicalCode)) {
    aliasSet.add(rawCode);
  }
  aliasSet.delete(existing?.code || canonicalCode);
  const mergedAliases = Array.from(aliasSet).filter(Boolean).sort();

  if (existing) {
    return tx.qualityMaster.update({
      where: { id: existing.id },
      data: {
        aliases: mergedAliases,
        vendor: input.vendor ?? existing.vendor,
        tapeType: input.tapeType || existing.tapeType,
        denier: input.denier ?? existing.denier,
        tapeWidth: input.tapeWidth ?? existing.tapeWidth,
        strength: input.strength ?? existing.strength,
        eloPercent: input.eloPercent ?? existing.eloPercent,
        colour: input.colour ?? existing.colour,
        colorGroup: input.colorGroup ?? existing.colorGroup,
        bobbinMarking: input.bobbinMarking ?? existing.bobbinMarking,
        spacerSize: input.spacerSize ?? existing.spacerSize,
        reedSpaceCm: input.reedSpaceCm ?? existing.reedSpaceCm ?? parseReedSpaceFromCode(existing.code),
        mesh: input.mesh ?? existing.mesh,
        requiredAsh: input.requiredAsh ?? existing.requiredAsh,
        permissibleFabAsh: input.permissibleFabAsh ?? existing.permissibleFabAsh,
        permissibleTapeAsh: input.permissibleTapeAsh ?? existing.permissibleTapeAsh,
        remarks: input.remarks ?? existing.remarks,
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });
  }

  const qualityId = await generateNextQualityId(tx);
  return tx.qualityMaster.create({
    data: {
      qualityId,
      code: canonicalCode,
      aliases: mergedAliases,
      vendor: input.vendor || null,
      tapeType: input.tapeType || inferTapeTypeFromCode(canonicalCode),
      denier: input.denier ?? null,
      tapeWidth: input.tapeWidth ?? null,
      strength: input.strength ?? null,
      eloPercent: input.eloPercent ?? null,
      colour: input.colour || null,
      colorGroup: input.colorGroup || null,
      bobbinMarking: input.bobbinMarking || null,
      spacerSize: input.spacerSize ?? null,
      reedSpaceCm: input.reedSpaceCm ?? parseReedSpaceFromCode(canonicalCode),
      mesh: input.mesh || null,
      requiredAsh: input.requiredAsh ?? null,
      permissibleFabAsh: input.permissibleFabAsh ?? null,
      permissibleTapeAsh: input.permissibleTapeAsh ?? null,
      remarks: input.remarks || null,
      isActive: input.isActive ?? true,
    },
  });
}

/**
 * Ensures a PartyMaster record (unique by Party Name + Destination) and optionally creates/updates a PartyQualityMapping.
 */
export async function ensurePartyAndQualityLink(
  params: {
    partyName: string;
    destination?: string | null;
    qualityCode?: string | null;
    grade?: string | null;
    drumSize?: string | null;
    targetProductionMtrs?: number | null;
    remarks?: string | null;
    isActive?: boolean;
  },
  tx: any = db
) {
  const cleanName = (params.partyName || "").trim();
  if (!cleanName) return null;

  const cleanDest = normalizeDestination(params.destination);
  const displayName = formatPartyDisplayName(cleanName, cleanDest);

  let party = await tx.partyMaster.findFirst({
    where: {
      partyName: { equals: cleanName, mode: "insensitive" },
      destination: { equals: cleanDest, mode: "insensitive" },
    },
  });

  if (!party) {
    const partyCode = await generateNextPartyCode(tx);
    party = await tx.partyMaster.create({
      data: {
        partyCode,
        partyName: cleanName,
        destination: cleanDest,
        displayName,
        remarks: params.remarks || null,
        isActive: params.isActive ?? true,
      },
    });
  } else {
    party = await tx.partyMaster.update({
      where: { id: party.id },
      data: {
        displayName,
        ...(params.remarks !== undefined ? { remarks: params.remarks } : {}),
        ...(params.isActive !== undefined ? { isActive: params.isActive } : {}),
      },
    });
  }

  let qualityMaster = null;
  let mapping = null;
  const cleanQuality = (params.qualityCode || "").trim();
  if (cleanQuality) {
    qualityMaster = await ensureQualityMasterForCode({ code: cleanQuality }, tx);
    if (qualityMaster) {
      mapping = await tx.partyQualityMapping.upsert({
        where: {
          partyId_qualityMasterId: {
            partyId: party.id,
            qualityMasterId: qualityMaster.id,
          },
        },
        create: {
          partyId: party.id,
          qualityMasterId: qualityMaster.id,
          grade: params.grade || null,
          drumSize: params.drumSize || null,
          targetProductionMtrs: params.targetProductionMtrs ?? null,
          remarks: params.remarks || null,
          isActive: params.isActive ?? true,
        },
        update: {
          ...(params.grade ? { grade: params.grade } : {}),
          ...(params.drumSize ? { drumSize: params.drumSize } : {}),
          ...(params.targetProductionMtrs !== undefined && params.targetProductionMtrs !== null
            ? { targetProductionMtrs: params.targetProductionMtrs }
            : {}),
          ...(params.remarks ? { remarks: params.remarks } : {}),
        },
      });
    }
  }

  return { party, qualityMaster, mapping };
}
