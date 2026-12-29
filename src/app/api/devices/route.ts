import { NextRequest } from "next/server";
import { z } from "zod";
import { Module } from "@/generated/prisma";
import { db } from "@/lib/db";
import { apiError, apiSuccess } from "@/lib/api-response";
import { isSuperAdminRole, requireApiAuth } from "@/lib/api-auth";
import { logDiff, logEvent } from "@/lib/logging";

const PatchDeviceSchema = z.object({
  type: z.literal("device").optional(),
  id: z.string().min(1),
  name: z.string().min(1).max(120).optional(),
  accessStatus: z.enum(["APPROVED", "PENDING", "BLOCKED"]).optional(),
  kioskLocked: z.boolean().optional(),
  notes: z.string().max(300).nullable().optional(),
});

const PatchConfigSchema = z.object({
  type: z.literal("config"),
  requireApprovalForPhones: z.boolean().optional(),
  requireApprovalForTablets: z.boolean().optional(),
  requireApprovalForPcs: z.boolean().optional(),
  requireAndroidApk: z.boolean().optional(),
  emergencyUnlockPin: z.string().regex(/^\d{4,8}$/, "PIN must be 4–8 digits").optional(),
});

async function requireSuperAdminOrSettings(action: "canRead" | "canUpdate" | "canDelete") {
  const auth = await requireApiAuth({ module: Module.SETTINGS, action });
  if (!auth.ok) return auth;
  return auth;
}

export async function GET(req: NextRequest) {
  const auth = await requireSuperAdminOrSettings("canRead");
  if (!auth.ok) return auth.response;

  try {
    const deviceClass = req.nextUrl.searchParams.get("deviceClass") || "ALL";
    const accessStatus = req.nextUrl.searchParams.get("accessStatus") || "ALL";
    const search = (req.nextUrl.searchParams.get("search") || "").trim();

    const where: any = {};
    if (deviceClass !== "ALL") where.deviceClass = deviceClass;
    if (accessStatus !== "ALL") where.accessStatus = accessStatus;
    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { lastUserName: { contains: search, mode: "insensitive" } },
        { lastUserEmail: { contains: search, mode: "insensitive" } },
        { lastIp: { contains: search, mode: "insensitive" } },
        { platform: { contains: search, mode: "insensitive" } },
      ];
    }

    const [devices, allDevices, config] = await Promise.all([
      db.registeredDevice.findMany({
        where,
        orderBy: [{ lastSeenAt: "desc" }],
        take: 300,
      }),
      db.registeredDevice.findMany({
        select: { deviceClass: true, accessStatus: true, kioskLocked: true, lastSeenAt: true },
      }),
      db.deviceGovernanceConfig.upsert({
        where: { id: "singleton" },
        create: { id: "singleton" },
        update: {},
      }),
    ]);

    const twoMinsAgo = Date.now() - 2 * 60 * 1000;
    const stats = {
      total: allDevices.length,
      online: allDevices.filter((d) => new Date(d.lastSeenAt).getTime() >= twoMinsAgo).length,
      pending: allDevices.filter((d) => d.accessStatus === "PENDING").length,
      blocked: allDevices.filter((d) => d.accessStatus === "BLOCKED").length,
      locked: allDevices.filter((d) => d.kioskLocked).length,
      pcCount: allDevices.filter((d) => d.deviceClass === "PC").length,
      tabletCount: allDevices.filter((d) => d.deviceClass === "TABLET").length,
      phoneCount: allDevices.filter((d) => d.deviceClass === "PHONE").length,
    };

    return apiSuccess({
      devices,
      config,
      stats,
      isSuperAdmin: isSuperAdminRole(auth.user.role),
    });
  } catch (err: any) {
    return apiError(err?.message || "Failed to load devices", 500);
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireSuperAdminOrSettings("canUpdate");
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => null);
    if (!body) return apiError("Invalid JSON body", 400);

    const ip = req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || null;
    const userAgent = req.headers.get("user-agent") || null;

    if (body.type === "config") {
      const parsed = PatchConfigSchema.safeParse(body);
      if (!parsed.success) {
        return apiError(parsed.error.issues[0]?.message || "Invalid policy configuration", 400);
      }

      const before = await db.deviceGovernanceConfig.upsert({
        where: { id: "singleton" },
        create: { id: "singleton" },
        update: {},
      });

      const updated = await db.deviceGovernanceConfig.update({
        where: { id: "singleton" },
        data: {
          ...(parsed.data.requireApprovalForPhones !== undefined
            ? { requireApprovalForPhones: parsed.data.requireApprovalForPhones }
            : {}),
          ...(parsed.data.requireApprovalForTablets !== undefined
            ? { requireApprovalForTablets: parsed.data.requireApprovalForTablets }
            : {}),
          ...(parsed.data.requireApprovalForPcs !== undefined
            ? { requireApprovalForPcs: parsed.data.requireApprovalForPcs }
            : {}),
          ...(parsed.data.requireAndroidApk !== undefined
            ? { requireAndroidApk: parsed.data.requireAndroidApk }
            : {}),
          ...(parsed.data.emergencyUnlockPin !== undefined
            ? { emergencyUnlockPin: parsed.data.emergencyUnlockPin }
            : {}),
          updatedBy: auth.user.email || auth.user.name || auth.user.id,
        },
      });

      await logDiff({
        userId: auth.user.id,
        module: "SETTINGS",
        entity: "DeviceGovernanceConfig",
        entityId: "singleton",
        before: { ...before, emergencyUnlockPin: "[REDACTED]" },
        after: { ...updated, emergencyUnlockPin: "[REDACTED]" },
        ip,
        userAgent,
      }).catch(() => {});

      return apiSuccess({ config: updated, message: "Device governance policy updated" });
    }

    const parsed = PatchDeviceSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(parsed.error.issues[0]?.message || "Invalid device payload", 400);
    }

    const existing = await db.registeredDevice.findUnique({ where: { id: parsed.data.id } });
    if (!existing) {
      return apiError("Device not found", 404);
    }

    const updated = await db.registeredDevice.update({
      where: { id: existing.id },
      data: {
        ...(parsed.data.name !== undefined ? { name: parsed.data.name.trim() } : {}),
        ...(parsed.data.notes !== undefined ? { notes: parsed.data.notes } : {}),
        ...(parsed.data.kioskLocked !== undefined ? { kioskLocked: parsed.data.kioskLocked } : {}),
        ...(parsed.data.accessStatus !== undefined
          ? {
              accessStatus: parsed.data.accessStatus,
              ...(parsed.data.accessStatus === "APPROVED"
                ? {
                    approvedBy: auth.user.email || auth.user.name || auth.user.id,
                    approvedAt: new Date(),
                  }
                : {}),
            }
          : {}),
      },
    });

    await logDiff({
      userId: auth.user.id,
      module: "SETTINGS",
      entity: "RegisteredDevice",
      entityId: existing.id,
      before: {
        name: existing.name,
        accessStatus: existing.accessStatus,
        kioskLocked: existing.kioskLocked,
      },
      after: {
        name: updated.name,
        accessStatus: updated.accessStatus,
        kioskLocked: updated.kioskLocked,
      },
      ip,
      userAgent,
    }).catch(() => {});

    return apiSuccess({ device: updated, message: `Updated ${updated.name}` });
  } catch (err: any) {
    return apiError(err?.message || "Failed to update device", 500);
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireSuperAdminOrSettings("canDelete");
  if (!auth.ok) return auth.response;

  try {
    const id = req.nextUrl.searchParams.get("id");
    if (!id) return apiError("Device ID is required", 400);

    const existing = await db.registeredDevice.findUnique({ where: { id } });
    if (!existing) return apiError("Device not found", 404);

    await db.registeredDevice.delete({ where: { id } });

    await logEvent({
      userId: auth.user.id,
      module: "SETTINGS",
      severity: "NOTICE",
      action: `Removed Device (${existing.name})`,
      payload: {
        deviceId: id,
        deviceClass: existing.deviceClass,
        runtime: existing.runtime,
        lastUserEmail: existing.lastUserEmail,
      },
      ip: req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || null,
      userAgent: req.headers.get("user-agent") || null,
      httpMethod: "DELETE",
      url: "/api/devices",
    }).catch(() => {});

    return apiSuccess({ deletedId: id, message: `Removed ${existing.name}` });
  } catch (err: any) {
    return apiError(err?.message || "Failed to delete device", 500);
  }
}
