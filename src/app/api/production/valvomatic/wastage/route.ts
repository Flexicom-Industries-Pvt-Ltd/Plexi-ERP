import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireValvomaticApiPermission } from "@/lib/valvomatic/permissions";
import {
  calculateValvomaticWastageRow,
  computeValvomaticWastageTotals,
  ValvomaticWastageEntryItem,
} from "@/lib/valvomatic/valvomatic-types";
import { logEvent } from "@/lib/logging";
import { withResourceLock } from "@/lib/concurrency-lock";
import { emitProductionSync } from "@/lib/realtime/production-bus";
import { approvedSheetLockedResponse, isSheetApproved } from "@/lib/production/approval-lock";
import {
  enrichLinkedConversionProductionEntries,
  enrichSavedConversionWastageEntries,
} from "@/lib/production/conversion-wastage-server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: NextRequest) {
  const authResult = await requireValvomaticApiPermission("canRead");
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  const date = searchParams.get("date");
  const shiftName = searchParams.get("shiftName");
  const machineNo = searchParams.get("machineNo") || "Valvomatic-1";
  const dateFrom = searchParams.get("dateFrom");
  const dateTo = searchParams.get("dateTo");

  try {
    // 1. Single fetch by ID
    if (id) {
      const report = await db.valvomaticWastageReport.findUnique({
        where: { id },
        include: {
          entries: { orderBy: { sequence: "asc" } },
        },
      });
      if (!report) {
        return NextResponse.json({ error: "Wastage report not found" }, { status: 404 });
      }
      return NextResponse.json({ success: true, report });
    }

    // 2. Fetch by Date, Shift, and Machine (also brings linked Daily Production data)
    if (date && shiftName) {
      const [existingWastageReport, dailyProductionReport] = await Promise.all([
        db.valvomaticWastageReport.findUnique({
          where: {
            date_shiftName_machineNo: {
              date,
              shiftName,
              machineNo,
            },
          },
          include: {
            entries: { orderBy: { sequence: "asc" } },
          },
        }),
        db.valvomaticDailyReport.findUnique({
          where: {
            date_shiftName_machineNo: {
              date,
              shiftName,
              machineNo,
            },
          },
          include: {
            entries: { orderBy: { sequence: "asc" } },
          },
        }),
      ]);

      const linkedProductionRows = await enrichLinkedConversionProductionEntries(
        dailyProductionReport?.entries || []
      );
      const enrichedReport = existingWastageReport
        ? {
            ...existingWastageReport,
            entries: await enrichSavedConversionWastageEntries(
              existingWastageReport.entries,
              linkedProductionRows
            ),
          }
        : null;

      return NextResponse.json({
        success: true,
        report: enrichedReport,
        linkedProduction: {
          reportId: dailyProductionReport?.id || null,
          operatorName: dailyProductionReport?.operatorName || "",
          supervisorName: dailyProductionReport?.supervisorName || "",
          totalProductionKg: dailyProductionReport?.totalProductionKg || 0,
          entries: linkedProductionRows,
        },
      });
    }

    // 3. List reports with filters
    const where: any = {};
    if (date) {
      where.date = date;
    } else if (dateFrom || dateTo) {
      where.date = {
        ...(dateFrom ? { gte: dateFrom } : {}),
        ...(dateTo ? { lte: dateTo } : {}),
      };
    }
    if (shiftName && shiftName !== "ALL") {
      where.shiftName = shiftName;
    }
    if (machineNo && machineNo !== "ALL") {
      where.machineNo = machineNo;
    }

    const reports = await db.valvomaticWastageReport.findMany({
      where,
      include: {
        _count: {
          select: { entries: true },
        },
      },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take: 200,
    });

    return NextResponse.json({ success: true, reports });
  } catch (error: any) {
    console.error("GET /api/production/valvomatic/wastage error:", error);
    return NextResponse.json(
      { error: "Failed to fetch Valvomatic wastage report" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const authResult = await requireValvomaticApiPermission("canWrite");
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  try {
    const body = await request.json();
    const {
      date,
      shiftName,
      machineNo = "Valvomatic-1",
      operatorName,
      operatorId,
      supervisorName,
      status = "DRAFT",
      remarks,
      entries = [],
      deletedEntryIds = [],
      clientId,
    } = body;

    if (!date || !shiftName) {
      return NextResponse.json({ error: "Date and Shift are required" }, { status: 400 });
    }

    const existingReport = await db.valvomaticWastageReport.findUnique({
      where: { date_shiftName_machineNo: { date, shiftName, machineNo } },
      select: { status: true, approvedBy: true },
    });
    if (existingReport && isSheetApproved(existingReport.status)) {
      return approvedSheetLockedResponse("Valvomatic Wastage Report", existingReport.approvedBy);
    }

    // Filter valid rows
    const hasRowContent = (e: any) =>
      Boolean(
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

    const validEntries = Array.isArray(entries) ? entries.filter(hasRowContent) : [];

    // Recalculate metrics per row
    const calculatedEntries: ValvomaticWastageEntryItem[] = validEntries.map(
      (entry: any, index: number) => {
        return calculateValvomaticWastageRow({
          ...entry,
          sequence: index + 1,
        });
      }
    );

    const totals = computeValvomaticWastageTotals(calculatedEntries);

    const lockKey = `valvomatic_wastage:${date}:${shiftName}:${machineNo}`;
    const savedReport = await withResourceLock(lockKey, async () => {
      return await db.$transaction(async (tx) => {
      const report = await tx.valvomaticWastageReport.upsert({
        where: {
          date_shiftName_machineNo: {
            date,
            shiftName,
            machineNo,
          },
        },
        create: {
          date,
          shiftName,
          machineNo,
          operatorName: operatorName?.trim() || null,
          operatorId: operatorId || null,
          supervisorName: supervisorName?.trim() || null,
          status,
          remarks: remarks?.trim() || null,
          totalProductionKg: totals.totalProductionKg,
          totalLoomWasteKg: totals.totalLoomWasteKg,
          totalLoomWastePct: totals.totalLoomWastePct,
          totalLamWasteKg: totals.totalLamWasteKg,
          totalLamWastePct: totals.totalLamWastePct,
          totalPrintWasteKg: totals.totalPrintWasteKg,
          totalPrintWastePct: totals.totalPrintWastePct,
          totalMachineWasteKg: totals.totalMachineWasteKg,
          totalMachineWastePct: totals.totalMachineWastePct,
          totalCoverPatchWasteKg: totals.totalCoverPatchWasteKg,
          totalCoverPatchWastePct: totals.totalCoverPatchWastePct,
          totalWastageKg: totals.totalWastageKg,
          totalWastagePct: totals.totalWastagePct,
          totalNetProductionKg: totals.totalNetProductionKg,
        },
        update: {
          operatorName: operatorName?.trim() || null,
          operatorId: operatorId || null,
          supervisorName: supervisorName?.trim() || null,
          status,
          remarks: remarks?.trim() || null,
          totalProductionKg: totals.totalProductionKg,
          totalLoomWasteKg: totals.totalLoomWasteKg,
          totalLoomWastePct: totals.totalLoomWastePct,
          totalLamWasteKg: totals.totalLamWasteKg,
          totalLamWastePct: totals.totalLamWastePct,
          totalPrintWasteKg: totals.totalPrintWasteKg,
          totalPrintWastePct: totals.totalPrintWastePct,
          totalMachineWasteKg: totals.totalMachineWasteKg,
          totalMachineWastePct: totals.totalMachineWastePct,
          totalCoverPatchWasteKg: totals.totalCoverPatchWasteKg,
          totalCoverPatchWastePct: totals.totalCoverPatchWastePct,
          totalWastageKg: totals.totalWastageKg,
          totalWastagePct: totals.totalWastagePct,
          totalNetProductionKg: totals.totalNetProductionKg,
        },
      });

      // Handle explicit deletions if provided
      if (Array.isArray(deletedEntryIds) && deletedEntryIds.length > 0) {
        await tx.valvomaticWastageReportEntry.deleteMany({
          where: {
            reportId: report.id,
            id: { in: deletedEntryIds },
          },
        });
      }

      // Fetch existing entries to perform non-destructive upserts
      const existingEntries = await tx.valvomaticWastageReportEntry.findMany({
        where: { reportId: report.id },
      });
      const existingById = new Map(existingEntries.map((e) => [e.id, e]));
      const existingByRoll = new Map(
        existingEntries
          .filter((e) => e.rollNumber && e.rollNumber.trim())
          .map((e) => [e.rollNumber.trim().toUpperCase(), e])
      );

      for (const e of calculatedEntries) {
        const rollKey = String(e.rollNumber || "").trim().toUpperCase();
        const matched = (e.id && existingById.get(e.id)) || (rollKey && existingByRoll.get(rollKey));

        const entryData = {
          sequence: e.sequence,
          rollNumber: e.rollNumber || "",
          quality: e.quality || "Standard",
          companyName: e.companyName?.trim() || null,
          productionKg: Number(e.productionKg) || 0,
          loomWasteKg: Number(e.loomWasteKg) || 0,
          loomWastePct: Number(e.loomWastePct) || 0,
          lamWasteKg: Number(e.lamWasteKg) || 0,
          lamWastePct: Number(e.lamWastePct) || 0,
          printWasteKg: Number(e.printWasteKg) || 0,
          printWastePct: Number(e.printWastePct) || 0,
          machineWasteKg: Number(e.machineWasteKg) || 0,
          machineWastePct: Number(e.machineWastePct) || 0,
          coverPatchWasteKg: Number(e.coverPatchWasteKg) || 0,
          coverPatchWastePct: Number(e.coverPatchWastePct) || 0,
          totalWasteKg: Number(e.totalWasteKg) || 0,
          totalWastePct: Number(e.totalWastePct) || 0,
          netProductionKg: Number(e.netProductionKg) || 0,
          remarks: e.remarks?.trim() || null,
        };

        if (matched) {
          await tx.valvomaticWastageReportEntry.update({
            where: { id: matched.id },
            data: entryData,
          });
        } else {
          await tx.valvomaticWastageReportEntry.create({
            data: {
              reportId: report.id,
              ...entryData,
            },
          });
        }
      }

      return tx.valvomaticWastageReport.findUnique({
        where: { id: report.id },
        include: {
          entries: { orderBy: { sequence: "asc" } },
        },
      });
    });
  });

    logEvent({
      userId: authResult.session.user.id,
      module: "PRODUCTION",
      severity: "INFO",
      action: `${status === "SUBMITTED" ? "Submitted" : "Saved"} Valvomatic wastage report for ${date} (${shiftName}, ${machineNo}) with ${calculatedEntries.length} rolls`,
      payload: {
        reportId: savedReport?.id,
        date,
        shiftName,
        machineNo,
        status,
        totalProductionKg: totals.totalProductionKg,
        totalWastageKg: totals.totalWastageKg,
        totalWastagePct: totals.totalWastagePct,
      },
      httpMethod: "POST",
      url: "/api/production/valvomatic/wastage",
      statusCode: 200,
    }).catch(() => {});

    emitProductionSync({
      module: "valvomatic",
      sheet: "wastage",
      action: status === "SUBMITTED" ? "SUBMIT" : "SAVE",
      date,
      shift: shiftName,
      clientId: clientId || null,
      user: {
        id: authResult.session.user.id,
        name: authResult.session.user.name || "Operator",
        email: authResult.session.user.email,
        role: authResult.session.user.role,
      },
    });

    return NextResponse.json({
      success: true,
      report: savedReport,
    });
  } catch (error: any) {
    console.error("POST /api/production/valvomatic/wastage error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to save Valvomatic wastage report" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  const authResult = await requireValvomaticApiPermission("canDelete");
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");

  if (!id) {
    return NextResponse.json({ error: "Report ID is required" }, { status: 400 });
  }

  try {
    const deleted = await db.valvomaticWastageReport.delete({
      where: { id },
    });

    logEvent({
      userId: authResult.session.user.id,
      module: "PRODUCTION",
      severity: "WARN",
      action: `Deleted Valvomatic wastage report for ${deleted.date} (${deleted.shiftName}, ${deleted.machineNo})`,
      payload: { reportId: id, date: deleted.date, shiftName: deleted.shiftName },
      httpMethod: "DELETE",
      url: `/api/production/valvomatic/wastage?id=${id}`,
      statusCode: 200,
    }).catch(() => {});

    emitProductionSync({
      module: "valvomatic",
      sheet: "wastage",
      action: "DELETE",
      date: deleted.date,
      shift: deleted.shiftName,
      user: {
        id: authResult.session.user.id,
        name: authResult.session.user.name || "Operator",
        email: authResult.session.user.email,
        role: authResult.session.user.role,
      },
    });

    return NextResponse.json({ success: true, message: "Wastage report deleted successfully" });
  } catch (error: any) {
    console.error("DELETE /api/production/valvomatic/wastage error:", error);
    return NextResponse.json(
      { error: "Failed to delete Valvomatic wastage report" },
      { status: 500 }
    );
  }
}
