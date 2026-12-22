import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireLoomApiPermission } from "@/lib/loom/permissions";
import { getTotalFactoryLooms } from "@/lib/loom/loom-config";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export interface LoomChangeoverLogItem {
  id: string;
  eventType: "CHANGEOVER" | "BREAKDOWN";
  source: "READING_SHEET";
  date: string;
  shiftName: string;
  loomNumber: number;
  operatorName: string;
  fromQuality: string;
  toQuality: string;
  breakdownReason: string;
  downtimeMinutes: number;
  status: "COMPLETED" | "LOGGED" | string;
  remarks: string;
  loggedBy: string;
  createdAt: string;
}

export async function GET(request: NextRequest) {
  const authResult = await requireLoomApiPermission("canRead");
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  const { searchParams } = new URL(request.url);
  const search = (searchParams.get("search") || "").toLowerCase().trim();
  const filterDate = searchParams.get("date") || "";
  const filterShift = searchParams.get("shift") || "";
  const filterReason = searchParams.get("reason") || "ALL";

  try {
    const TOTAL_FACTORY_LOOMS = await getTotalFactoryLooms();
    // 1. Fetch completed changeovers & machine breakdown events from 2-Hour Reading Sheets ONLY
    const [sheetEvents, shifts] = await Promise.all([
      db.loomReadingEntry.findMany({
        where: {
          OR: [
            { breakdownReason: { not: null } },
            { breakdownMinutes: { gt: 0 } },
            { changeoverTargetQuality: { not: null } },
            { status: { equals: "CHANGEOVER", mode: "insensitive" } },
          ],
        },
        include: {
          sheet: {
            select: {
              id: true,
              date: true,
              shiftName: true,
              preparedBy: true,
            },
          },
        },
        orderBy: [{ sheet: { date: "desc" } }, { loomNumber: "asc" }],
      }),
      db.shift.findMany({
        where: { isActive: true },
        orderBy: { name: "asc" },
      }),
    ]);

    const changeoverLogsRaw: LoomChangeoverLogItem[] = [];
    const breakdownLogsRaw: LoomChangeoverLogItem[] = [];

    for (const e of sheetEvents) {
      const reason = (e.breakdownReason || "").trim();
      const targetQ = (e.changeoverTargetQuality || "").trim();
      const mins = Number(e.breakdownMinutes) || 0;
      const isChangeover =
        reason.toLowerCase() === "change over" ||
        e.status?.toUpperCase() === "CHANGEOVER" ||
        Boolean(targetQ);

      // Completed Changeover Log (only when Change Over target quality has actually been executed)
      if (isChangeover && Boolean(targetQ)) {
        changeoverLogsRaw.push({
          id: `co_${e.id}`,
          eventType: "CHANGEOVER",
          source: "READING_SHEET",
          date: e.sheet?.date || "—",
          shiftName: e.sheet?.shiftName || "—",
          loomNumber: e.loomNumber,
          operatorName: e.operatorName || "—",
          fromQuality: e.qualityType || "Unassigned",
          toQuality: targetQ,
          breakdownReason: reason || "Change Over",
          downtimeMinutes: mins,
          status: "COMPLETED",
          remarks: e.remarks || "",
          loggedBy: e.sheet?.preparedBy || "Loom Operator",
          createdAt: e.createdAt.toISOString(),
        });
      }

      // Breakdown Log (includes all recorded reasons or downtime > 0)
      if (Boolean(reason) || mins > 0) {
        breakdownLogsRaw.push({
          id: `bd_${e.id}`,
          eventType: isChangeover ? "CHANGEOVER" : "BREAKDOWN",
          source: "READING_SHEET",
          date: e.sheet?.date || "—",
          shiftName: e.sheet?.shiftName || "—",
          loomNumber: e.loomNumber,
          operatorName: e.operatorName || "—",
          fromQuality: e.qualityType || "Unassigned",
          toQuality: targetQ || "—",
          breakdownReason: reason || (mins > 0 ? "Downtime Recorded" : "Breakdown"),
          downtimeMinutes: mins,
          status: isChangeover && targetQ ? "COMPLETED" : "LOGGED",
          remarks: e.remarks || "",
          loggedBy: e.sheet?.preparedBy || "Loom Operator",
          createdAt: e.createdAt.toISOString(),
        });
      }
    }

    const applyCommonFilters = (items: LoomChangeoverLogItem[]) => {
      let out = items;
      if (filterDate) {
        out = out.filter((item) => item.date === filterDate);
      }
      if (filterShift) {
        out = out.filter((item) =>
          item.shiftName.toLowerCase().includes(filterShift.toLowerCase())
        );
      }
      if (filterReason && filterReason !== "ALL") {
        out = out.filter(
          (item) => item.breakdownReason.toLowerCase() === filterReason.toLowerCase()
        );
      }
      if (search) {
        out = out.filter((item) => {
          const str = `${item.loomNumber} loom #${item.loomNumber} ${item.operatorName} ${item.fromQuality} ${item.toQuality} ${item.breakdownReason} ${item.shiftName} ${item.date} ${item.remarks}`.toLowerCase();
          return str.includes(search);
        });
      }
      out.sort((a, b) => {
        if (a.date !== b.date) return b.date.localeCompare(a.date);
        if (a.shiftName !== b.shiftName) return a.shiftName.localeCompare(b.shiftName);
        return a.loomNumber - b.loomNumber;
      });
      return out;
    };

    const filteredChangeovers = applyCommonFilters(changeoverLogsRaw);
    const filteredBreakdowns = applyCommonFilters(breakdownLogsRaw);

    const totalChangeoverDowntime = filteredChangeovers.reduce(
      (acc, l) => acc + (l.downtimeMinutes || 0),
      0
    );
    const totalBreakdownDowntime = filteredBreakdowns.reduce(
      (acc, l) => acc + (l.downtimeMinutes || 0),
      0
    );
    const totalLogsCount = filteredChangeovers.length;
    const avgDowntimeMinutes =
      totalLogsCount > 0
        ? Math.round((totalChangeoverDowntime / totalLogsCount) * 10) / 10
        : 0;

    return NextResponse.json(
      {
        logs: filteredChangeovers,
        breakdownLogs: filteredBreakdowns,
        kpis: {
          totalLogs: filteredChangeovers.length,
          breakdownCount: filteredBreakdowns.length,
          totalDowntimeMinutes: totalChangeoverDowntime,
          totalBreakdownMinutes: totalBreakdownDowntime,
          totalDowntimeHours: Math.round((totalBreakdownDowntime / 60) * 10) / 10,
          avgDowntimeMinutes,
          uniqueLoomsCount: new Set(filteredChangeovers.map((l) => l.loomNumber)).size,
          uniqueBreakdownLoomsCount: new Set(filteredBreakdowns.map((l) => l.loomNumber)).size,
          factoryTotalLooms: TOTAL_FACTORY_LOOMS,
        },
        availableShifts: shifts.map((s) => ({
          id: s.id,
          name: s.name,
          startTime: s.startTime,
          endTime: s.endTime,
        })),
      },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
          Pragma: "no-cache",
          Expires: "0",
        },
      }
    );
  } catch (error) {
    console.error("Error fetching Loom Changeover logs:", error);
    return NextResponse.json({ error: "Failed to fetch Loom Changeover data" }, { status: 500 });
  }
}

export async function POST() {
  const authResult = await requireLoomApiPermission("canUpdate");
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  return NextResponse.json(
    {
      error:
        "Quality changeovers must be logged directly in the 2 Hours Reading Sheet via Breakdown Reason = 'Change Over'.",
    },
    { status: 400 }
  );
}
