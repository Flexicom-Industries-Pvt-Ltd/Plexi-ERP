import { NextResponse } from "next/server";
import { Module } from "@/generated/prisma";
import { isSuperAdminRole, requireApiAuth } from "@/lib/api-auth";
import { hasModulePermission } from "@/lib/rbac-modules";
import {
  emitProductionSync,
  getLatestSheetState,
  ProductionSyncEvent,
} from "@/lib/realtime/production-bus";
import {
  getLatestDatabaseSheetUpdate,
  invalidateSyncCache,
} from "@/lib/realtime/db-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const REALTIME_READ_MODULES: Module[] = [
  Module.PRODUCTION,
  Module.TAPE_PLANT,
  Module.LOOM,
  Module.LAMINATION,
  Module.PRINTING,
  Module.CONVERTEX,
  Module.VALVOMATIC,
  Module.RECYCLING_PLANT,
];

function resolveRealtimeModules(rawMod: string): Module[] {
  const upper = rawMod.trim().toUpperCase();
  const matched = REALTIME_READ_MODULES.find((m) => m === upper);
  return matched ? [matched, Module.PRODUCTION] : REALTIME_READ_MODULES;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const moduleParam = searchParams.get("module");
  const sheetParam = searchParams.get("sheet") || undefined;
  const dateParam = searchParams.get("date") || undefined;
  const shiftParam = searchParams.get("shift") || undefined;
  const sinceParam = searchParams.get("since");
  const callerClientId = searchParams.get("clientId") || undefined;

  if (!moduleParam) {
    return NextResponse.json({ error: "module parameter is required" }, { status: 400 });
  }

  const authResult = await requireApiAuth({
    module: resolveRealtimeModules(moduleParam),
    action: "canRead",
  });
  if (!authResult.ok) return authResult.response;

  // 1. Authoritative Neon PostgreSQL Database check (cross-serverless shared truth)
  const dbUpdate = await getLatestDatabaseSheetUpdate(
    moduleParam,
    sheetParam,
    dateParam,
    shiftParam
  );

  // 2. In-memory state check (immediate fallback if DB row not created yet)
  const memoryUpdate = getLatestSheetState(moduleParam, sheetParam);

  // Resolve whichever has the newest timestamp
  let latestEvent: ProductionSyncEvent | null = null;
  let latestTimestamp = 0;

  if (dbUpdate && dbUpdate.timestamp > latestTimestamp) {
    latestTimestamp = dbUpdate.timestamp;
    latestEvent = {
      module: moduleParam,
      sheet: sheetParam || "default",
      action: dbUpdate.action,
      date: dateParam,
      shift: shiftParam,
      user: dbUpdate.user,
      timestamp: dbUpdate.timestamp,
      clientId: memoryUpdate && Math.abs(memoryUpdate.timestamp - dbUpdate.timestamp) < 5000 ? memoryUpdate.clientId : null,
    };
  }

  if (memoryUpdate && memoryUpdate.timestamp > latestTimestamp) {
    latestTimestamp = memoryUpdate.timestamp;
    latestEvent = memoryUpdate;
  }

  const noCacheHeaders = {
    "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
    Pragma: "no-cache",
    Expires: "0",
  };

  if (!latestEvent) {
    return NextResponse.json({ hasUpdate: false, latest: null }, { headers: noCacheHeaders });
  }

  const isOriginatingClient = Boolean(callerClientId && latestEvent.clientId === callerClientId);

  if (sinceParam) {
    const sinceTime = parseInt(sinceParam, 10);
    const hasUpdate = !isNaN(sinceTime) && latestTimestamp > sinceTime;
    return NextResponse.json(
      {
        hasUpdate,
        isSelfUpdate: isOriginatingClient,
        latest: hasUpdate ? latestEvent : null,
        timestamp: latestTimestamp,
      },
      { headers: noCacheHeaders }
    );
  }

  return NextResponse.json(
    {
      hasUpdate: true,
      isSelfUpdate: isOriginatingClient,
      latest: latestEvent,
      timestamp: latestTimestamp,
    },
    { headers: noCacheHeaders }
  );
}

export async function POST(request: Request) {
  const authResult = await requireApiAuth();
  if (!authResult.ok) return authResult.response;

  try {
    const body = await request.json();

    const { module: mod, sheet, action, date, shift, metadata, clientId } = body;
    if (!mod || !sheet) {
      return NextResponse.json({ error: "module and sheet are required" }, { status: 400 });
    }

    const { user } = authResult;
    const roleName = user.role || (user as { roleName?: string }).roleName;
    if (!isSuperAdminRole(roleName)) {
      const permissions = (user.permissions as Array<{ module: string }>) || [];
      if (!hasModulePermission(permissions, resolveRealtimeModules(String(mod)), "canWrite")) {
        return NextResponse.json(
          { error: "Forbidden: Insufficient production write permissions" },
          { status: 403 }
        );
      }
    }

    const event: ProductionSyncEvent = {
      module: mod,
      sheet,
      action: action || "UPDATE",
      date,
      shift,
      clientId: clientId || null,
      metadata,
      user: {
        name: user.name || "Production Operator",
        email: user.email || undefined,
        role: roleName || "Staff",
      },
      timestamp: Date.now(),
    };

    invalidateSyncCache(mod, sheet);
    emitProductionSync(event);

    return NextResponse.json({ success: true, event });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Failed to broadcast sync event" }, { status: 500 });
  }
}
