import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Module } from "@/generated/prisma";
import { requireApiAuth } from "@/lib/api-auth";
import { logEvent } from "@/lib/logging";
import { emitProductionSync } from "@/lib/realtime/production-bus";
import {
  DEFAULT_TOTAL_FACTORY_LOOMS,
  MAX_FACTORY_LOOMS,
  MIN_FACTORY_LOOMS,
  TOTAL_FACTORY_LOOMS_CONFIG_KEY,
} from "@/lib/loom/loom-constants";
import {
  LoomDeductionConflictError,
  getLoomFleetStatus,
  getTotalFactoryLooms,
  setTotalFactoryLooms,
} from "@/lib/loom/loom-config";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const UpdateLoomCountSchema = z.object({
  action: z.enum(["SET", "ADD", "DEDUCT"]).default("SET"),
  totalLooms: z.number().int().min(MIN_FACTORY_LOOMS).max(MAX_FACTORY_LOOMS).optional(),
  delta: z.number().int().min(1).max(MAX_FACTORY_LOOMS).optional(),
});

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth({
    module: [Module.DATA_CENTRE, Module.LOOM, Module.PRODUCTION, Module.TAPE_PLANT],
    action: "canRead",
  });
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const summaryOnly = searchParams.get("summaryOnly") === "true";

    if (summaryOnly) {
      const totalLooms = await getTotalFactoryLooms();
      return NextResponse.json(
        { totalLooms },
        { headers: { "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0" } }
      );
    }

    const fleet = await getLoomFleetStatus();
    return NextResponse.json(fleet, {
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0" },
    });
  } catch (error) {
    console.error("GET /api/data-centre/looms error:", error);
    return NextResponse.json(
      { error: "Failed to load Circular Looms configuration", totalLooms: DEFAULT_TOTAL_FACTORY_LOOMS },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  const auth = await requireApiAuth({
    module: [Module.DATA_CENTRE, Module.PRODUCTION],
    action: "canUpdate",
  });
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json();
    const parsed = UpdateLoomCountSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed", details: parsed.error.format() },
        { status: 400 }
      );
    }

    const { action, totalLooms: explicitTotal, delta } = parsed.data;
    const currentTotal = await getTotalFactoryLooms();

    let nextTotal: number;
    if (action === "ADD") {
      nextTotal = currentTotal + (delta ?? 1);
    } else if (action === "DEDUCT") {
      nextTotal = currentTotal - (delta ?? 1);
    } else {
      if (explicitTotal === undefined) {
        return NextResponse.json(
          { error: "totalLooms is required when action is SET" },
          { status: 400 }
        );
      }
      nextTotal = explicitTotal;
    }

    if (nextTotal < MIN_FACTORY_LOOMS || nextTotal > MAX_FACTORY_LOOMS) {
      return NextResponse.json(
        {
          error: `Total factory looms must be between ${MIN_FACTORY_LOOMS} and ${MAX_FACTORY_LOOMS}.`,
        },
        { status: 400 }
      );
    }

    const result = await setTotalFactoryLooms(nextTotal, auth.user.id);
    const fleet = await getLoomFleetStatus();

    const auditAction =
      result.delta > 0
        ? "ADD_FACTORY_LOOMS"
        : result.delta < 0
        ? "DEDUCT_FACTORY_LOOMS"
        : "UPDATE_FACTORY_LOOMS";

    await logEvent({
      userId: auth.user.id,
      module: "DATA_CENTRE",
      severity: "INFO",
      action: auditAction,
      payload: {
        action,
        previousTotal: result.previousTotal,
        totalLooms: result.totalLooms,
        delta: result.delta,
      },
      diffs: [
        {
          entity: "ConfigParameter",
          entityId: TOTAL_FACTORY_LOOMS_CONFIG_KEY,
          before: { totalLooms: result.previousTotal },
          after: { totalLooms: result.totalLooms },
        },
      ],
      meta: {
        description: `Updated circular loom fleet capacity from ${result.previousTotal} to ${result.totalLooms}`,
      },
    });

    emitProductionSync({
      module: "loom",
      sheet: "summary",
      action: "LOOM_COUNT_UPDATED",
      user: {
        name: auth.user.name || "Data Centre Admin",
        email: auth.user.email || undefined,
        role: auth.user.role || "Staff",
      },
    });

    return NextResponse.json({
      success: true,
      ...result,
      ...fleet,
    });
  } catch (error) {
    if (error instanceof LoomDeductionConflictError) {
      return NextResponse.json(
        { error: error.message, conflicts: error.conflicts },
        { status: 409 }
      );
    }
    console.error("PUT /api/data-centre/looms error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to update Circular Looms count" },
      { status: 500 }
    );
  }
}
