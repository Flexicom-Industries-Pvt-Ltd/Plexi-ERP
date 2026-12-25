import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireApiAuth } from "@/lib/api-auth";
import { Module } from "@/generated/prisma";
import { logEvent } from "@/lib/logging";
import {
  buildStructuredQualityCode,
  canonicalizeQualityCode,
  ensureQualityMasterForCode,
  generateNextQualityId,
  inferTapeTypeFromCode,
} from "@/lib/master-data/quality-party-sync";
import { emitProductionSync } from "@/lib/realtime/production-bus";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function toNullableNumber(val: unknown): number | null {
  if (val === "" || val === null || val === undefined) return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function sanitizeLoomNumbers(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(raw.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0))
  ).sort((a, b) => a - b);
}

function parseAliases(raw: unknown, canonicalCode: string): string[] {
  const arr = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(",")
      : [];
  const clean = new Set<string>();
  for (const item of arr) {
    const t = String(item || "").trim();
    if (t && t.toUpperCase() !== canonicalCode.toUpperCase()) {
      clean.add(t);
    }
  }
  return Array.from(clean).sort();
}

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth({
    module: [
      Module.DATA_CENTRE,
      Module.PRODUCTION,
      Module.TAPE_PLANT,
      Module.LOOM,
      Module.LAMINATION,
      Module.PRINTING,
      Module.SETTINGS,
    ],
    action: "canRead",
  });
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const action = searchParams.get("action")?.trim();
  const search = searchParams.get("search")?.trim().toLowerCase();
  const tapeType = searchParams.get("tapeType")?.trim().toUpperCase();
  const activeOnly = searchParams.get("activeOnly") !== "false";

  if (action === "next-code") {
    try {
      const nextQualityId = await generateNextQualityId();
      return NextResponse.json(
        { success: true, nextQualityId },
        { headers: { "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0" } }
      );
    } catch (error) {
      console.error("Failed to generate next quality code:", error);
      return NextResponse.json(
        { error: "Failed to generate next quality code" },
        { status: 500 }
      );
    }
  }

  try {
    const where: any = {};
    if (activeOnly) {
      where.isActive = true;
    }
    if (tapeType && tapeType !== "ALL") {
      where.tapeType = tapeType;
    }

    const records = await db.qualityMaster.findMany({
      where,
      include: {
        recipes: {
          orderBy: { code: "asc" },
          select: {
            id: true,
            code: true,
            rpMode: true,
            tapeType: true,
            ppPercent: true,
            ccPercent: true,
            ldpePercent: true,
            mbPercent: true,
            rp1Percent: true,
            rp2Percent: true,
            hdrpPercent: true,
            tptPercent: true,
            tptFillerPercent: true,
            withRpComposition: true,
            withoutRpComposition: true,
            defaultQtyKg: true,
            recipeGroup: true,
            isActive: true,
          },
        },
        loomMappings: {
          where: { isActive: true },
          orderBy: { totalLooms: "desc" },
          select: {
            id: true,
            qualityCode: true,
            loomNumbers: true,
            totalLooms: true,
            activeShifts: true,
            allocationDate: true,
            reedSpaceCm: true,
            mesh: true,
            targetPpm: true,
          },
        },
        partyLinks: {
          where: { isActive: true },
          include: {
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
        },
      },
      orderBy: [{ qualityId: "asc" }],
    });

    const filtered = search
      ? records.filter((q) => {
          const haystack = [
            q.qualityId,
            q.code,
            ...(q.aliases || []),
            q.vendor || "",
            q.colour || "",
            q.colorGroup || "",
            q.tapeType,
            ...q.partyLinks.map((p) => `${p.party.displayName} ${p.grade || ""}`),
          ]
            .join(" ")
            .toLowerCase();
          return haystack.includes(search);
        })
      : records;

    const totalAssignedLooms = filtered.reduce((sum, q) => {
      const loomSet = new Set<number>();
      q.loomMappings.forEach((m) => m.loomNumbers.forEach((n) => loomSet.add(n)));
      return sum + loomSet.size;
    }, 0);

    return NextResponse.json(
      {
        success: true,
        count: filtered.length,
        summary: {
          totalQualities: filtered.length,
          withDualRecipes: filtered.filter((q) => q.recipes.length > 0).length,
          withAssignedLooms: filtered.filter((q) =>
            q.loomMappings.some((m) => m.loomNumbers.length > 0)
          ).length,
          totalAssignedLooms,
          withPartyLinks: filtered.filter((q) => q.partyLinks.length > 0).length,
        },
        qualities: filtered,
      },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
        },
      }
    );
  } catch (error: any) {
    console.error("GET /api/data-centre/quality-master error:", error);
    return NextResponse.json(
      { error: "Failed to load Quality Master catalog" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth({
    module: [Module.DATA_CENTRE, Module.PRODUCTION, Module.SETTINGS],
    action: "canCreate",
  });
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json();
    let rawCode = String(body.code || "").trim();
    if (!rawCode) {
      const composed = buildStructuredQualityCode({
        vendor: body.vendor,
        tapeType: body.tapeType,
        colour: body.colour,
        denier: body.denier,
        reedSpaceCm: body.reedSpaceCm,
        grade: body.grade,
      });
      rawCode = composed || (await generateNextQualityId());
    }

    const canonicalCode = canonicalizeQualityCode(rawCode);
    const aliases = parseAliases(body.aliases, canonicalCode);
    const sanitizedLooms = sanitizeLoomNumbers(body.loomNumbers);

    const created = await db.$transaction(async (tx) => {
      const qm = await ensureQualityMasterForCode(
        {
          code: canonicalCode,
          aliases,
          vendor: body.vendor ? String(body.vendor).trim().toUpperCase() : null,
          tapeType: body.tapeType
            ? String(body.tapeType).trim().toUpperCase()
            : inferTapeTypeFromCode(canonicalCode),
          denier: toNullableNumber(body.denier),
          tapeWidth: toNullableNumber(body.tapeWidth),
          strength: toNullableNumber(body.strength),
          eloPercent: toNullableNumber(body.eloPercent),
          colour: body.colour ? String(body.colour).trim() : null,
          colorGroup: body.colorGroup ? String(body.colorGroup).trim() : null,
          bobbinMarking: body.bobbinMarking ? String(body.bobbinMarking).trim() : null,
          spacerSize: toNullableNumber(body.spacerSize),
          reedSpaceCm: toNullableNumber(body.reedSpaceCm),
          mesh: body.mesh ? String(body.mesh).trim() : null,
          requiredAsh: toNullableNumber(body.requiredAsh),
          permissibleFabAsh: toNullableNumber(body.permissibleFabAsh),
          permissibleTapeAsh: toNullableNumber(body.permissibleTapeAsh),
          remarks: body.remarks ? String(body.remarks).trim() : null,
          isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
        },
        tx
      );

      if (!qm) {
        throw new Error("Could not create Quality Master entry");
      }

      // Sync LoomMachineMapping if loom numbers or reedSpace were provided
      if (sanitizedLooms.length > 0 || body.syncLoomMapping) {
        await tx.loomMachineMapping.upsert({
          where: { qualityCode: qm.code },
          create: {
            qualityCode: qm.code,
            qualityMasterId: qm.id,
            colorGroup: qm.colorGroup,
            colour: qm.colour,
            denier: qm.denier,
            tapeWidth: qm.tapeWidth,
            bobbinMarking: qm.bobbinMarking,
            loomNumbers: sanitizedLooms,
            totalLooms: sanitizedLooms.length,
            reedSpaceCm: qm.reedSpaceCm,
            mesh: qm.mesh,
            remarks: qm.remarks,
            isActive: qm.isActive,
          },
          update: {
            qualityMasterId: qm.id,
            colorGroup: qm.colorGroup,
            colour: qm.colour,
            denier: qm.denier,
            tapeWidth: qm.tapeWidth,
            bobbinMarking: qm.bobbinMarking,
            ...(body.loomNumbers !== undefined
              ? { loomNumbers: sanitizedLooms, totalLooms: sanitizedLooms.length }
              : {}),
            reedSpaceCm: qm.reedSpaceCm,
            mesh: qm.mesh,
          },
        });
      }

      return qm;
    });

    await logEvent({
      action: "CREATE_QUALITY_MASTER",
      module: "DATA_CENTRE",
      severity: "INFO",
      payload: {
        id: created.id,
        qualityId: created.qualityId,
        code: created.code,
        loomCount: sanitizedLooms.length,
      },
      meta: {
        description: `Created/updated Quality Master ${created.qualityId} (${created.code})`,
      },
      userId: auth.user.id,
      httpMethod: "POST",
      url: "/api/data-centre/quality-master",
      statusCode: 201,
    });

    emitProductionSync({
      module: "tape-plant",
      sheet: "quality-master",
      action: "SAVE",
      user: { id: auth.user.id, name: auth.user.name || "System" },
      metadata: { qualityId: created.qualityId },
    });
    emitProductionSync({
      module: "loom",
      sheet: "quality-master",
      action: "SAVE",
      user: { id: auth.user.id, name: auth.user.name || "System" },
      metadata: { qualityId: created.qualityId },
    });

    return NextResponse.json({ success: true, quality: created }, { status: 201 });
  } catch (error: any) {
    console.error("POST /api/data-centre/quality-master error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to save Quality Master" },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  const auth = await requireApiAuth({
    module: [Module.DATA_CENTRE, Module.PRODUCTION, Module.SETTINGS],
    action: "canUpdate",
  });
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json();
    const { id } = body;
    if (!id) {
      return NextResponse.json({ error: "Quality Master ID is required" }, { status: 400 });
    }

    const existing = await db.qualityMaster.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "Quality Master record not found" }, { status: 404 });
    }

    const nextCode = body.code ? canonicalizeQualityCode(String(body.code)) : existing.code;
    if (nextCode !== existing.code) {
      const collision = await db.qualityMaster.findUnique({ where: { code: nextCode } });
      if (collision && collision.id !== id) {
        return NextResponse.json(
          { error: `Another quality already uses code '${nextCode}'` },
          { status: 409 }
        );
      }
    }

    const aliases =
      body.aliases !== undefined
        ? parseAliases(body.aliases, nextCode)
        : existing.aliases;
    const hasLoomNumbers = body.loomNumbers !== undefined;
    const sanitizedLooms = hasLoomNumbers ? sanitizeLoomNumbers(body.loomNumbers) : undefined;

    const updated = await db.$transaction(async (tx) => {
      const qm = await tx.qualityMaster.update({
        where: { id },
        data: {
          code: nextCode,
          aliases,
          vendor:
            body.vendor !== undefined
              ? body.vendor
                ? String(body.vendor).trim().toUpperCase()
                : null
              : existing.vendor,
          tapeType:
            body.tapeType !== undefined
              ? String(body.tapeType).trim().toUpperCase()
              : existing.tapeType,
          denier: body.denier !== undefined ? toNullableNumber(body.denier) : existing.denier,
          tapeWidth:
            body.tapeWidth !== undefined ? toNullableNumber(body.tapeWidth) : existing.tapeWidth,
          strength:
            body.strength !== undefined ? toNullableNumber(body.strength) : existing.strength,
          eloPercent:
            body.eloPercent !== undefined ? toNullableNumber(body.eloPercent) : existing.eloPercent,
          colour:
            body.colour !== undefined
              ? body.colour
                ? String(body.colour).trim()
                : null
              : existing.colour,
          colorGroup:
            body.colorGroup !== undefined
              ? body.colorGroup
                ? String(body.colorGroup).trim()
                : null
              : existing.colorGroup,
          bobbinMarking:
            body.bobbinMarking !== undefined
              ? body.bobbinMarking
                ? String(body.bobbinMarking).trim()
                : null
              : existing.bobbinMarking,
          spacerSize:
            body.spacerSize !== undefined ? toNullableNumber(body.spacerSize) : existing.spacerSize,
          reedSpaceCm:
            body.reedSpaceCm !== undefined
              ? toNullableNumber(body.reedSpaceCm)
              : existing.reedSpaceCm,
          mesh:
            body.mesh !== undefined ? (body.mesh ? String(body.mesh).trim() : null) : existing.mesh,
          requiredAsh:
            body.requiredAsh !== undefined
              ? toNullableNumber(body.requiredAsh)
              : existing.requiredAsh,
          permissibleFabAsh:
            body.permissibleFabAsh !== undefined
              ? toNullableNumber(body.permissibleFabAsh)
              : existing.permissibleFabAsh,
          permissibleTapeAsh:
            body.permissibleTapeAsh !== undefined
              ? toNullableNumber(body.permissibleTapeAsh)
              : existing.permissibleTapeAsh,
          remarks:
            body.remarks !== undefined
              ? body.remarks
                ? String(body.remarks).trim()
                : null
              : existing.remarks,
          isActive: body.isActive !== undefined ? Boolean(body.isActive) : existing.isActive,
        },
      });

      // Keep linked TapePlantRecipe properties aligned
      await tx.tapePlantRecipe.updateMany({
        where: { qualityMasterId: qm.id },
        data: {
          vendor: qm.vendor,
          tapeType: qm.tapeType,
          denier: qm.denier,
          tapeWidth: qm.tapeWidth,
          strength: qm.strength,
          eloPercent: qm.eloPercent,
          colour: qm.colour,
          colorGroup: qm.colorGroup,
          bobbinMarking: qm.bobbinMarking,
          spacerSize: qm.spacerSize,
          requiredAsh: qm.requiredAsh,
          permissibleFabAsh: qm.permissibleFabAsh,
          permissibleTapeAsh: qm.permissibleTapeAsh,
        },
      });

      // Keep linked LoomMachineMapping specs & optionally loom numbers in sync
      const existingMapping = await tx.loomMachineMapping.findFirst({
        where: {
          OR: [{ qualityMasterId: qm.id }, { qualityCode: existing.code }],
        },
      });

      if (existingMapping) {
        await tx.loomMachineMapping.update({
          where: { id: existingMapping.id },
          data: {
            qualityMasterId: qm.id,
            colorGroup: qm.colorGroup,
            colour: qm.colour,
            denier: qm.denier,
            tapeWidth: qm.tapeWidth,
            bobbinMarking: qm.bobbinMarking,
            reedSpaceCm: qm.reedSpaceCm,
            mesh: qm.mesh,
            ...(hasLoomNumbers
              ? { loomNumbers: sanitizedLooms!, totalLooms: sanitizedLooms!.length }
              : {}),
          },
        });
      } else if (hasLoomNumbers && sanitizedLooms && sanitizedLooms.length > 0) {
        await tx.loomMachineMapping.create({
          data: {
            qualityMasterId: qm.id,
            qualityCode: qm.code,
            colorGroup: qm.colorGroup,
            colour: qm.colour,
            denier: qm.denier,
            tapeWidth: qm.tapeWidth,
            bobbinMarking: qm.bobbinMarking,
            reedSpaceCm: qm.reedSpaceCm,
            mesh: qm.mesh,
            loomNumbers: sanitizedLooms,
            totalLooms: sanitizedLooms.length,
            isActive: qm.isActive,
          },
        });
      }

      return qm;
    });

    await logEvent({
      action: "UPDATE_QUALITY_MASTER",
      module: "DATA_CENTRE",
      severity: "INFO",
      payload: {
        id: updated.id,
        qualityId: updated.qualityId,
        code: updated.code,
        loomCount: sanitizedLooms?.length,
      },
      meta: {
        description: `Updated Quality Master ${updated.qualityId} (${updated.code})`,
      },
      userId: auth.user.id,
      httpMethod: "PUT",
      url: "/api/data-centre/quality-master",
      statusCode: 200,
    });

    emitProductionSync({
      module: "tape-plant",
      sheet: "quality-master",
      action: "UPDATE",
      user: { id: auth.user.id, name: auth.user.name || "System" },
      metadata: { qualityId: updated.qualityId },
    });
    emitProductionSync({
      module: "loom",
      sheet: "quality-master",
      action: "UPDATE",
      user: { id: auth.user.id, name: auth.user.name || "System" },
      metadata: { qualityId: updated.qualityId },
    });

    return NextResponse.json({ success: true, quality: updated });
  } catch (error: any) {
    console.error("PUT /api/data-centre/quality-master error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to update Quality Master" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireApiAuth({
    module: [Module.DATA_CENTRE, Module.PRODUCTION, Module.SETTINGS],
    action: "canDelete",
  });
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Quality Master ID is required" }, { status: 400 });
  }

  try {
    const existing = await db.qualityMaster.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "Quality Master record not found" }, { status: 404 });
    }

    await db.qualityMaster.update({
      where: { id },
      data: { isActive: false },
    });

    await logEvent({
      action: "DEACTIVATE_QUALITY_MASTER",
      module: "DATA_CENTRE",
      severity: "WARN",
      payload: { id: existing.id, qualityId: existing.qualityId, code: existing.code },
      meta: {
        description: `Deactivated Quality Master ${existing.qualityId} (${existing.code})`,
      },
      userId: auth.user.id,
      httpMethod: "DELETE",
      url: "/api/data-centre/quality-master",
      statusCode: 200,
    });

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("DELETE /api/data-centre/quality-master error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to delete Quality Master" },
      { status: 500 }
    );
  }
}
