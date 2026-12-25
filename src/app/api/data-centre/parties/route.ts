import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireApiAuth } from "@/lib/api-auth";
import { Module } from "@/generated/prisma";
import { logEvent } from "@/lib/logging";
import {
  ensurePartyAndQualityLink,
  formatPartyDisplayName,
  generateNextPartyCode,
  normalizeDestination,
} from "@/lib/master-data/quality-party-sync";

export const dynamic = "force-dynamic";
export const revalidate = 0;

interface QualityLinkInput {
  qualityMasterId?: string;
  qualityCode?: string;
  grade?: string | null;
  drumSize?: string | null;
  targetProductionMtrs?: number | string | null;
  remarks?: string | null;
}

function toNullableNumber(val: unknown): number | null {
  if (val === "" || val === null || val === undefined) return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

async function syncPartyPrintingMirrors(tx: any, partyId: string) {
  const party = await tx.partyMaster.findUnique({
    where: { id: partyId },
    include: {
      qualityLinks: {
        where: { isActive: true },
        include: { qualityMaster: true },
      },
    },
  });
  if (!party) return;

  for (const link of party.qualityLinks) {
    const existingDetail = await tx.partyPrintingDetail.findFirst({
      where: {
        companyName: { equals: party.partyName, mode: "insensitive" },
        unitName: { equals: party.destination, mode: "insensitive" },
        quality: { equals: link.qualityMaster.code, mode: "insensitive" },
      },
    });

    if (existingDetail) {
      await tx.partyPrintingDetail.update({
        where: { id: existingDetail.id },
        data: {
          partyMasterId: party.id,
          qualityMasterId: link.qualityMasterId,
          grade: link.grade ?? existingDetail.grade,
          drumSize: link.drumSize ?? existingDetail.drumSize,
          targetProductionMtrs:
            link.targetProductionMtrs ?? existingDetail.targetProductionMtrs,
          remarks: link.remarks ?? existingDetail.remarks,
          isActive: party.isActive && link.isActive,
        },
      });
    } else {
      await tx.partyPrintingDetail.create({
        data: {
          partyMasterId: party.id,
          qualityMasterId: link.qualityMasterId,
          companyName: party.partyName,
          unitName: party.destination,
          grade: link.grade || null,
          drumSize: link.drumSize || null,
          targetProductionMtrs: link.targetProductionMtrs ?? null,
          quality: link.qualityMaster.code,
          remarks: link.remarks || null,
          isActive: party.isActive && link.isActive,
        },
      });
    }
  }
}

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth({
    module: [
      Module.DATA_CENTRE,
      Module.PRINTING,
      Module.PRODUCTION,
      Module.CONVERTEX,
      Module.VALVOMATIC,
      Module.SETTINGS,
    ],
    action: "canRead",
  });
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const search = searchParams.get("search")?.trim().toLowerCase();
  const activeOnly = searchParams.get("activeOnly") !== "false";
  const partyName = searchParams.get("partyName")?.trim();
  const qualityMasterId = searchParams.get("qualityMasterId")?.trim();

  try {
    const where: any = {};
    if (activeOnly) {
      where.isActive = true;
    }
    if (partyName) {
      where.partyName = { equals: partyName, mode: "insensitive" };
    }
    if (qualityMasterId) {
      where.qualityLinks = { some: { qualityMasterId, isActive: true } };
    }

    const parties = await db.partyMaster.findMany({
      where,
      include: {
        qualityLinks: {
          where: activeOnly ? { isActive: true } : undefined,
          include: {
            qualityMaster: {
              select: {
                id: true,
                qualityId: true,
                code: true,
                aliases: true,
                tapeType: true,
                colour: true,
                denier: true,
                reedSpaceCm: true,
              },
            },
          },
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: [{ partyName: "asc" }, { destination: "asc" }],
    });

    const filtered = search
      ? parties.filter((p) => {
          const haystack = [
            p.partyCode,
            p.partyName,
            p.destination,
            p.displayName,
            ...p.qualityLinks.map(
              (l) =>
                `${l.qualityMaster.qualityId} ${l.qualityMaster.code} ${l.grade || ""} ${l.drumSize || ""}`
            ),
          ]
            .join(" ")
            .toLowerCase();
          return haystack.includes(search);
        })
      : parties;

    const uniqueNames = new Set(
      filtered.map((p) => p.partyName.trim().toUpperCase())
    );
    const uniqueDestinations = new Set(
      filtered.map((p) => p.destination.trim().toUpperCase())
    );
    const totalMappings = filtered.reduce((sum, p) => sum + p.qualityLinks.length, 0);

    return NextResponse.json(
      {
        success: true,
        summary: {
          totalPartyDestinations: filtered.length,
          uniqueCompanies: uniqueNames.size,
          uniqueDestinations: uniqueDestinations.size,
          totalQualityMappings: totalMappings,
          multiQualityParties: filtered.filter((p) => p.qualityLinks.length > 1).length,
        },
        parties: filtered,
      },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
        },
      }
    );
  } catch (error: any) {
    console.error("GET /api/data-centre/parties error:", error);
    return NextResponse.json(
      { error: "Failed to load Party Master records" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth({
    module: [Module.DATA_CENTRE, Module.PRINTING, Module.PRODUCTION, Module.SETTINGS],
    action: "canCreate",
  });
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json();
    const partyName = String(body.partyName || "").trim();
    const destination = normalizeDestination(body.destination);
    if (!partyName) {
      return NextResponse.json({ error: "Party Name is required" }, { status: 400 });
    }

    const qualityLinks: QualityLinkInput[] = Array.isArray(body.qualityLinks)
      ? body.qualityLinks
      : body.qualityCode || body.qualityMasterId
        ? [
            {
              qualityMasterId: body.qualityMasterId,
              qualityCode: body.qualityCode,
              grade: body.grade,
              drumSize: body.drumSize,
              targetProductionMtrs: body.targetProductionMtrs,
              remarks: body.remarks,
            },
          ]
        : [];

    const result = await db.$transaction(async (tx) => {
      let party = await tx.partyMaster.findFirst({
        where: {
          partyName: { equals: partyName, mode: "insensitive" },
          destination: { equals: destination, mode: "insensitive" },
        },
      });

      const displayName = formatPartyDisplayName(partyName, destination);
      if (!party) {
        const partyCode = await generateNextPartyCode(tx);
        party = await tx.partyMaster.create({
          data: {
            partyCode,
            partyName,
            destination,
            displayName,
            remarks: body.remarks ? String(body.remarks).trim() : null,
            isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
          },
        });
      } else {
        party = await tx.partyMaster.update({
          where: { id: party.id },
          data: {
            displayName,
            ...(body.remarks !== undefined
              ? { remarks: body.remarks ? String(body.remarks).trim() : null }
              : {}),
            ...(body.isActive !== undefined ? { isActive: Boolean(body.isActive) } : {}),
          },
        });
      }

      for (const ql of qualityLinks) {
        let qmCode = ql.qualityCode?.trim() || "";
        if (!qmCode && ql.qualityMasterId) {
          const foundQm = await tx.qualityMaster.findUnique({
            where: { id: ql.qualityMasterId },
            select: { code: true },
          });
          qmCode = foundQm?.code || "";
        }
        if (qmCode) {
          await ensurePartyAndQualityLink(
            {
              partyName: party.partyName,
              destination: party.destination,
              qualityCode: qmCode,
              grade: ql.grade ? String(ql.grade).trim() : null,
              drumSize: ql.drumSize ? String(ql.drumSize).trim() : null,
              targetProductionMtrs: toNullableNumber(ql.targetProductionMtrs),
              remarks: ql.remarks ? String(ql.remarks).trim() : null,
            },
            tx
          );
        }
      }

      await syncPartyPrintingMirrors(tx, party.id);

      return tx.partyMaster.findUnique({
        where: { id: party.id },
        include: {
          qualityLinks: {
            include: { qualityMaster: true },
          },
        },
      });
    });

    await logEvent({
      action: "CREATE_PARTY_MASTER",
      module: "DATA_CENTRE",
      severity: "INFO",
      payload: {
        id: result?.id,
        partyCode: result?.partyCode,
        displayName: result?.displayName,
        qualityCount: result?.qualityLinks.length || 0,
      },
      meta: {
        description: `Saved Party Master ${result?.displayName} (${result?.partyCode}) with ${result?.qualityLinks.length || 0} quality links`,
      },
      userId: auth.user.id,
      httpMethod: "POST",
      url: "/api/data-centre/parties",
      statusCode: 201,
    });

    return NextResponse.json({ success: true, party: result }, { status: 201 });
  } catch (error: any) {
    console.error("POST /api/data-centre/parties error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to save Party Master" },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  const auth = await requireApiAuth({
    module: [Module.DATA_CENTRE, Module.PRINTING, Module.PRODUCTION, Module.SETTINGS],
    action: "canUpdate",
  });
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json();
    const { id } = body;
    if (!id) {
      return NextResponse.json({ error: "Party Master ID is required" }, { status: 400 });
    }

    const existing = await db.partyMaster.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "Party Master not found" }, { status: 404 });
    }

    const nextName = body.partyName ? String(body.partyName).trim() : existing.partyName;
    const nextDest =
      body.destination !== undefined
        ? normalizeDestination(body.destination)
        : existing.destination;
    const nextDisplay = formatPartyDisplayName(nextName, nextDest);

    const updated = await db.$transaction(async (tx) => {
      const party = await tx.partyMaster.update({
        where: { id },
        data: {
          partyName: nextName,
          destination: nextDest,
          displayName: nextDisplay,
          remarks:
            body.remarks !== undefined
              ? body.remarks
                ? String(body.remarks).trim()
                : null
              : existing.remarks,
          isActive: body.isActive !== undefined ? Boolean(body.isActive) : existing.isActive,
        },
      });

      if (Array.isArray(body.qualityLinks)) {
        // Replace active links set with submitted qualityLinks
        await tx.partyQualityMapping.deleteMany({
          where: { partyId: party.id },
        });

        for (const ql of body.qualityLinks as QualityLinkInput[]) {
          let qmCode = ql.qualityCode?.trim() || "";
          if (!qmCode && ql.qualityMasterId) {
            const qm = await tx.qualityMaster.findUnique({
              where: { id: ql.qualityMasterId },
              select: { code: true },
            });
            qmCode = qm?.code || "";
          }
          if (qmCode) {
            await ensurePartyAndQualityLink(
              {
                partyName: party.partyName,
                destination: party.destination,
                qualityCode: qmCode,
                grade: ql.grade ? String(ql.grade).trim() : null,
                drumSize: ql.drumSize ? String(ql.drumSize).trim() : null,
                targetProductionMtrs: toNullableNumber(ql.targetProductionMtrs),
                remarks: ql.remarks ? String(ql.remarks).trim() : null,
              },
              tx
            );
          }
        }
      }

      await syncPartyPrintingMirrors(tx, party.id);

      return tx.partyMaster.findUnique({
        where: { id: party.id },
        include: {
          qualityLinks: {
            include: { qualityMaster: true },
          },
        },
      });
    });

    await logEvent({
      action: "UPDATE_PARTY_MASTER",
      module: "DATA_CENTRE",
      severity: "INFO",
      payload: {
        id: updated?.id,
        partyCode: updated?.partyCode,
        displayName: updated?.displayName,
        qualityCount: updated?.qualityLinks.length || 0,
      },
      meta: {
        description: `Updated Party Master ${updated?.displayName} (${updated?.partyCode})`,
      },
      userId: auth.user.id,
      httpMethod: "PUT",
      url: "/api/data-centre/parties",
      statusCode: 200,
    });

    return NextResponse.json({ success: true, party: updated });
  } catch (error: any) {
    console.error("PUT /api/data-centre/parties error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to update Party Master" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireApiAuth({
    module: [Module.DATA_CENTRE, Module.PRINTING, Module.PRODUCTION, Module.SETTINGS],
    action: "canDelete",
  });
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  const mappingId = searchParams.get("mappingId");

  try {
    if (mappingId) {
      const mapping = await db.partyQualityMapping.delete({
        where: { id: mappingId },
        include: { party: true, qualityMaster: true },
      });
      await logEvent({
        action: "DELETE_PARTY_QUALITY_MAPPING",
        module: "DATA_CENTRE",
        severity: "WARN",
        payload: {
          mappingId,
          partyDisplayName: mapping.party.displayName,
          qualityId: mapping.qualityMaster.qualityId,
        },
        meta: {
          description: `Unlinked ${mapping.qualityMaster.code} from ${mapping.party.displayName}`,
        },
        userId: auth.user.id,
        httpMethod: "DELETE",
        url: "/api/data-centre/parties",
        statusCode: 200,
      });
      return NextResponse.json({ success: true });
    }

    if (!id) {
      return NextResponse.json({ error: "Party ID or mappingId is required" }, { status: 400 });
    }

    const party = await db.partyMaster.update({
      where: { id },
      data: { isActive: false },
    });

    await logEvent({
      action: "DEACTIVATE_PARTY_MASTER",
      module: "DATA_CENTRE",
      severity: "WARN",
      payload: { id: party.id, partyCode: party.partyCode, displayName: party.displayName },
      meta: { description: `Deactivated Party Master ${party.displayName}` },
      userId: auth.user.id,
      httpMethod: "DELETE",
      url: "/api/data-centre/parties",
      statusCode: 200,
    });

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("DELETE /api/data-centre/parties error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to delete Party Master" },
      { status: 500 }
    );
  }
}
