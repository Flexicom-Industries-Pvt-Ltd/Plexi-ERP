import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { auth } from "@/auth";
import { fetchNeonStorageTelemetry } from "@/lib/telemetry/neon-storage";
import { triggerOpportunisticLogPrune } from "@/lib/retention/log-retention";

export const dynamic = "force-dynamic";

function checkTelemetryPermission(session: any) {
  const permissions = session?.user?.permissions || [];
  if (session?.user?.role === "SUPERADMIN") return true;
  return permissions.some((p: any) => p.module === "SETTINGS" && Boolean(p.canRead));
}

export async function GET(request: NextRequest) {
  triggerOpportunisticLogPrune();
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!checkTelemetryPermission(session)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const forceRefresh = new URL(request.url).searchParams.get("refresh") === "1";

  try {
    // Execute time-series, route metrics, module distribution, and Neon storage queries concurrently
    const [timelineRaw, slowestRoutesRaw, moduleActivityRaw, neonStorage] = await Promise.all([
      db.$queryRaw<
        { hour: Date; totalRequests: bigint; avgDuration: number | null; errorCount: bigint }[]
      >`
        SELECT 
          date_trunc('hour', timestamp) AS hour,
          COUNT(*) as "totalRequests",
          AVG("durationMs") as "avgDuration",
          SUM(CASE WHEN "statusCode" >= 400 THEN 1 ELSE 0 END) as "errorCount"
        FROM "LogEntry"
        WHERE timestamp >= NOW() - INTERVAL '24 hours'
        GROUP BY hour
        ORDER BY hour ASC;
      `,
      db.$queryRaw<
        { url: string; httpMethod: string; avgDuration: number; maxDuration: number; count: bigint }[]
      >`
        SELECT 
          REGEXP_REPLACE(
            REGEXP_REPLACE(
              REGEXP_REPLACE(url, 'GE-[0-9]{8}-[0-9]{3,}', '[id]', 'g'),
              '/c[a-z0-9]{20,}',
              '/[id]',
              'g'
            ),
            '/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}',
            '/[id]',
            'g'
          ) AS url, 
          "httpMethod", 
          AVG("durationMs") as "avgDuration",
          MAX("durationMs") as "maxDuration",
          COUNT(*) as count
        FROM "LogEntry"
        WHERE timestamp >= NOW() - INTERVAL '24 hours' AND url IS NOT NULL
        GROUP BY 1, "httpMethod"
        HAVING COUNT(*) > 5
        ORDER BY "avgDuration" DESC
        LIMIT 10;
      `,
      db.$queryRaw<{ module: string; count: bigint }[]>`
        SELECT module, COUNT(*) as count
        FROM "LogEntry"
        WHERE timestamp >= NOW() - INTERVAL '24 hours'
        GROUP BY module
        ORDER BY count DESC
        LIMIT 5;
      `,
      fetchNeonStorageTelemetry(),
    ]);

    const timeline = timelineRaw.map((row) => ({
      time: row.hour.toLocaleTimeString("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
      }),
      date: row.hour.toISOString(),
      requests: Number(row.totalRequests),
      avgLatency: row.avgDuration ? Math.round(row.avgDuration) : 0,
      errors: Number(row.errorCount),
    }));

    const slowestRoutes = slowestRoutesRaw.map((r) => ({
      url: r.url,
      method: r.httpMethod,
      avgLatency: Math.round(r.avgDuration),
      maxLatency: r.maxDuration,
      calls: Number(r.count),
    }));

    const moduleActivity = moduleActivityRaw.map((r) => ({
      name: r.module,
      value: Number(r.count),
    }));

    const mem = process.memoryUsage();
    const systemHealth = {
      uptimeSeconds: Math.floor(process.uptime()),
      memoryHeapUsedMB: Math.round(mem.heapUsed / 1024 / 1024),
      memoryHeapTotalMB: Math.round(mem.heapTotal / 1024 / 1024),
    };

    return NextResponse.json(
      {
        timeline,
        slowestRoutes,
        moduleActivity,
        systemHealth,
        neonStorage,
      },
      {
        headers: {
          "Cache-Control": forceRefresh ? "no-store" : "private, max-age=30",
        },
      }
    );
  } catch (error) {
    console.error("Telemetry fetch failed:", error);
    return NextResponse.json({ error: "Failed to fetch telemetry data" }, { status: 500 });
  }
}
