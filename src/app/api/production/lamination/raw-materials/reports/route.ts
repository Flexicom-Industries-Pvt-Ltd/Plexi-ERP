import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireLaminationApiPermission } from "@/lib/lamination/permissions";
import {
  calculateRawMaterialRow,
  computeRawMaterialTotals,
  getLaminationRawMaterialLabel,
  normalizeLaminationRawMaterialType,
  RawMaterialEntryItem,
  validateRawMaterialPercentages,
} from "@/lib/lamination/lamination-raw-material-types";
import { logEvent } from "@/lib/logging";
import { emitProductionSync } from "@/lib/realtime/production-bus";
import { approvedSheetLockedResponse, isSheetApproved } from "@/lib/production/approval-lock";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: NextRequest) {
  const authResult = await requireLaminationApiPermission("canRead");
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  const date = searchParams.get("date");
  const shiftName = searchParams.get("shiftName");
  const materialTypeParam = searchParams.get("materialType");
  const dateFrom = searchParams.get("dateFrom");
  const dateTo = searchParams.get("dateTo");

  try {
    // Single report fetch by ID
    if (id) {
      const report = await db.laminationRawMaterialReport.findUnique({
        where: { id },
        include: {
          entries: {
            orderBy: { sequence: "asc" },
          },
        },
      });
      if (!report) {
        return NextResponse.json({ error: "Report not found" }, { status: 404 });
      }
      return NextResponse.json({ success: true, report });
    }

    // Single report fetch by Date & Shift & Material Type (BODY | PATCH)
    if (date && shiftName) {
      const materialType = normalizeLaminationRawMaterialType(materialTypeParam);
      const report = await db.laminationRawMaterialReport.findUnique({
        where: {
          date_shiftName_materialType: { date, shiftName, materialType },
        },
        include: {
          entries: {
            orderBy: { sequence: "asc" },
          },
        },
      });

      // Always fetch active master raw materials from Data Centre for quick sync
      const activeMasterMaterials = await db.laminationRawMaterial.findMany({
        where: { isActive: true },
        orderBy: [{ sequence: "asc" }, { createdAt: "asc" }],
      });

      if (!report) {
        // Prepare template entries initialized from Data Centre master
        const templateEntries = activeMasterMaterials.map((rm, idx) => ({
          rawMaterialId: rm.id,
          materialName: rm.name,
          percentage: rm.percentage,
          manualKg: 0,
          machineKg: 0,
          diffKg: 0,
          sequence: rm.sequence || idx + 1,
          remarks: "",
        }));

        return NextResponse.json({
          success: true,
          exists: false,
          report: null,
          templateEntries,
          masterMaterials: activeMasterMaterials,
        });
      }

      return NextResponse.json({
        success: true,
        exists: true,
        report,
        masterMaterials: activeMasterMaterials,
      });
    }

    // List of reports
    const where: any = {};
    if (materialTypeParam && materialTypeParam.toUpperCase() !== "ALL") {
      where.materialType = normalizeLaminationRawMaterialType(materialTypeParam);
    }
    if (dateFrom && dateTo) {
      where.date = { gte: dateFrom, lte: dateTo };
    } else if (dateFrom) {
      where.date = { gte: dateFrom };
    } else if (date) {
      where.date = date;
    }

    const reports = await db.laminationRawMaterialReport.findMany({
      where,
      orderBy: [{ date: "desc" }, { shiftName: "asc" }],
      include: {
        entries: {
          orderBy: { sequence: "asc" },
        },
      },
    });

    return NextResponse.json({ success: true, reports });
  } catch (error: any) {
    console.error("Error fetching lamination raw material reports:", error);
    return NextResponse.json({ error: "Failed to fetch raw material reports" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const authResult = await requireLaminationApiPermission("canWrite");
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  try {
    const body = await request.json();
    const {
      date,
      shiftName,
      materialType: rawMaterialType,
      operatorName,
      operatorId,
      supervisorName,
      manualTotalKg = 0,
      status = "DRAFT",
      remarks,
      entries = [],
      clientId,
    } = body;

    if (!date || !shiftName) {
      return NextResponse.json(
        { error: "Date and Shift are required" },
        { status: 400 }
      );
    }

    const materialType = normalizeLaminationRawMaterialType(rawMaterialType);
    const typeLabel = getLaminationRawMaterialLabel(materialType);

    const existingReport = await db.laminationRawMaterialReport.findUnique({
      where: { date_shiftName_materialType: { date, shiftName, materialType } },
      select: { status: true, approvedBy: true },
    });
    if (existingReport && isSheetApproved(existingReport.status)) {
      return approvedSheetLockedResponse(`Lamination ${typeLabel} Raw Material Report`, existingReport.approvedBy);
    }

    const numManualTotal = Number(manualTotalKg) || 0;

    // Process each entry using calculation logic
    const processedEntries: RawMaterialEntryItem[] = entries.map(
      (entry: any, index: number) => {
        const percentage = Number(entry.percentage) || 0;
        const machineKg = Number(entry.machineKg) || 0;
        const { manualKg, diffKg } = calculateRawMaterialRow(
          numManualTotal,
          machineKg,
          percentage
        );

        return {
          id: entry.id || undefined,
          rawMaterialId: entry.rawMaterialId || null,
          materialName: entry.materialName?.trim() || `Material ${index + 1}`,
          percentage,
          manualKg,
          machineKg,
          diffKg,
          sequence: entry.sequence || index + 1,
          remarks: entry.remarks?.trim() || null,
        };
      }
    );

    const totals = computeRawMaterialTotals(processedEntries, numManualTotal);
    const pctValidation = validateRawMaterialPercentages(processedEntries);

    if (!pctValidation.valid) {
      return NextResponse.json(
        {
          error: pctValidation.error || "Total raw material percentage must equal 100%",
          code: "INVALID_PERCENTAGE_SUM",
          totalPercentage: pctValidation.totalPercentage,
        },
        { status: 400 }
      );
    }

    // Upsert transaction with atomic non-destructive entries in Neon DB
    const report = await db.$transaction(async (tx) => {
      const header = await tx.laminationRawMaterialReport.upsert({
        where: {
          date_shiftName_materialType: { date, shiftName, materialType },
        },
        create: {
          date,
          shiftName,
          materialType,
          operatorName: operatorName?.trim() || null,
          operatorId: operatorId || null,
          supervisorName: supervisorName?.trim() || null,
          manualTotalKg: totals.manualTotalKg,
          machineTotalKg: totals.machineTotalKg,
          diffTotalKg: totals.diffTotalKg,
          status,
          remarks: remarks?.trim() || null,
        },
        update: {
          operatorName: operatorName?.trim() || null,
          operatorId: operatorId || null,
          supervisorName: supervisorName?.trim() || null,
          manualTotalKg: totals.manualTotalKg,
          machineTotalKg: totals.machineTotalKg,
          diffTotalKg: totals.diffTotalKg,
          status,
          remarks: remarks?.trim() || null,
        },
      });

      // Atomically upsert entries keyed by id or (reportId, materialName)
      for (const e of processedEntries) {
        if (e.id) {
          await tx.laminationRawMaterialReportEntry.upsert({
            where: { id: e.id },
            create: {
              id: e.id,
              reportId: header.id,
              rawMaterialId: e.rawMaterialId,
              materialName: e.materialName,
              percentage: e.percentage,
              manualKg: e.manualKg,
              machineKg: e.machineKg,
              diffKg: e.diffKg,
              sequence: e.sequence,
              remarks: e.remarks,
            },
            update: {
              rawMaterialId: e.rawMaterialId,
              materialName: e.materialName,
              percentage: e.percentage,
              manualKg: e.manualKg,
              machineKg: e.machineKg,
              diffKg: e.diffKg,
              sequence: e.sequence,
              remarks: e.remarks,
            },
          });
        } else {
          const existingEntry = await tx.laminationRawMaterialReportEntry.findFirst({
            where: {
              reportId: header.id,
              materialName: e.materialName,
            },
          });

          if (existingEntry) {
            await tx.laminationRawMaterialReportEntry.update({
              where: { id: existingEntry.id },
              data: {
                rawMaterialId: e.rawMaterialId,
                percentage: e.percentage,
                manualKg: e.manualKg,
                machineKg: e.machineKg,
                diffKg: e.diffKg,
                sequence: e.sequence,
                remarks: e.remarks,
              },
            });
          } else {
            await tx.laminationRawMaterialReportEntry.create({
              data: {
                reportId: header.id,
                rawMaterialId: e.rawMaterialId,
                materialName: e.materialName,
                percentage: e.percentage,
                manualKg: e.manualKg,
                machineKg: e.machineKg,
                diffKg: e.diffKg,
                sequence: e.sequence,
                remarks: e.remarks,
              },
            });
          }
        }
      }

      return tx.laminationRawMaterialReport.findUnique({
        where: { id: header.id },
        include: {
          entries: {
            orderBy: { sequence: "asc" },
          },
        },
      });
    });

    if (!report) {
      return NextResponse.json(
        { error: "Failed to save lamination raw material report" },
        { status: 500 }
      );
    }

    await logEvent({
      module: "LAMINATION",
      action: `Saved Lamination ${typeLabel} Raw Material Report for ${report.date} (${report.shiftName})`,
      severity: "INFO",
      payload: {
        reportId: report.id,
        date: report.date,
        shift: report.shiftName,
        materialType,
        manualTotalKg: report.manualTotalKg,
        machineTotalKg: report.machineTotalKg,
        diffTotalKg: report.diffTotalKg,
        entriesCount: report.entries.length,
      },
      httpMethod: "POST",
      url: "/api/production/lamination/raw-materials/reports",
      statusCode: 200,
    }).catch(console.error);

    emitProductionSync({
      module: "lamination",
      sheet: materialType === "PATCH" ? "patch-raw-materials" : "raw-materials",
      action: status === "SUBMITTED" ? "SUBMIT" : "SAVE",
      date: report.date,
      shift: report.shiftName,
      clientId: clientId || undefined,
      user: {
        name: authResult.session?.user?.name || "Lamination Operator",
        email: authResult.session?.user?.email || undefined,
        role: (authResult.session?.user as any)?.roleName || (authResult.session?.user as any)?.role || "Staff",
      },
    });

    return NextResponse.json({
      success: true,
      report,
      message: `Lamination ${typeLabel} Raw Material report saved successfully`,
    });
  } catch (error: any) {
    console.error("Error saving lamination raw material report:", error);
    return NextResponse.json(
      { error: "Failed to save lamination raw material report", details: error.message },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  const authResult = await requireLaminationApiPermission("canDelete");
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  const date = searchParams.get("date");
  const shiftName = searchParams.get("shiftName");
  const materialTypeParam = searchParams.get("materialType");

  try {
    if (id) {
      await db.laminationRawMaterialReport.delete({
        where: { id },
      });
      return NextResponse.json({ success: true, deletedId: id });
    }

    if (date && shiftName) {
      const materialType = normalizeLaminationRawMaterialType(materialTypeParam);
      await db.laminationRawMaterialReport.delete({
        where: { date_shiftName_materialType: { date, shiftName, materialType } },
      });
      return NextResponse.json({ success: true, date, shiftName, materialType });
    }

    return NextResponse.json({ error: "Missing id or date/shiftName parameter" }, { status: 400 });
  } catch (error: any) {
    console.error("Error deleting lamination raw material report:", error);
    return NextResponse.json({ error: "Failed to delete report" }, { status: 500 });
  }
}
