import { describe, it, expect, vi, beforeEach } from "vitest";
import { Module } from "@/generated/prisma";
import { isSuperAdminRole } from "../rbac";
import { requireApiAuth } from "../api-auth";
import {
  ACTIVE_MODULE_VALUES,
  REMOVED_LEGACY_MODULES,
  hasModulePermission,
  isActiveRbacModule,
} from "../rbac-modules";
import { requireConvertexApiPermission } from "../convertex/permissions";
import { requireValvomaticApiPermission } from "../valvomatic/permissions";
import { requireLaminationApiPermission } from "../lamination/permissions";
import { requirePrintingApiPermission } from "../printing/permissions";
import { requireRecyclingApiPermission } from "../recycling/permissions";
import { UserService } from "@/services/user.service";
import { db } from "../../../test/prisma-mock";
import * as authModule from "@/auth";

describe("RBAC Privilege Escalation & Module Isolation (End-to-End)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("never treats generic 'ADMIN' as SuperAdmin", () => {
    expect(isSuperAdminRole("ADMIN")).toBe(false);
    expect(isSuperAdminRole("Admin")).toBe(false);
    expect(isSuperAdminRole("admin")).toBe(false);
    expect(isSuperAdminRole("FACTORY_ADMIN")).toBe(false);
  });

  it("only recognizes legitimate SuperAdmin and SystemAdmin variants", () => {
    expect(isSuperAdminRole("SUPERADMIN")).toBe(true);
    expect(isSuperAdminRole("SUPER_ADMIN")).toBe(true);
    expect(isSuperAdminRole("Super Admin")).toBe(true);
    expect(isSuperAdminRole("SYSTEMADMIN")).toBe(true);
    expect(isSuperAdminRole("SYSTEM_ADMIN")).toBe(true);
  });

  it("rejects standard non-administrative roles", () => {
    expect(isSuperAdminRole("OPERATOR")).toBe(false);
    expect(isSuperAdminRole("SUPERVISOR")).toBe(false);
    expect(isSuperAdminRole("MANAGER")).toBe(false);
    expect(isSuperAdminRole(undefined)).toBe(false);
    expect(isSuperAdminRole(null as any)).toBe(false);
  });

  it("excludes unbuilt legacy modules and includes VALVOMATIC and ROLL_TRACE in ACTIVE_RBAC_MODULES", () => {
    expect(ACTIVE_MODULE_VALUES).toContain(Module.VALVOMATIC);
    expect(ACTIVE_MODULE_VALUES).toContain(Module.ROLL_TRACE);
    for (const removed of REMOVED_LEGACY_MODULES) {
      expect(ACTIVE_MODULE_VALUES).not.toContain(removed);
      expect(isActiveRbacModule(removed)).toBe(false);
      expect(
        hasModulePermission([{ module: removed, canRead: true }], removed, "canRead")
      ).toBe(false);
    }
  });

  it("rejects users with NO_ROLE, DEACTIVATED, or isActive=false status", async () => {
    vi.spyOn(authModule, "auth").mockResolvedValueOnce({
      user: { id: "user-no-role", role: "NO_ROLE", permissions: [] },
    } as any);

    const resultNoRole = await requireApiAuth();
    expect(resultNoRole.ok).toBe(false);
    if (!resultNoRole.ok) expect(resultNoRole.response.status).toBe(403);

    vi.spyOn(authModule, "auth").mockResolvedValueOnce({
      user: { id: "user-deactivated", role: "DEACTIVATED", permissions: [] },
    } as any);

    const resultDeactivated = await requireApiAuth();
    expect(resultDeactivated.ok).toBe(false);
    if (!resultDeactivated.ok) expect(resultDeactivated.response.status).toBe(403);

    vi.spyOn(authModule, "auth").mockResolvedValueOnce({
      user: { id: "user-inactive", role: "Super Admin", isActive: false, permissions: [] },
    } as any);

    const resultInactive = await requireApiAuth();
    expect(resultInactive.ok).toBe(false);
    if (!resultInactive.ok) expect(resultInactive.response.status).toBe(403);
  });

  it("blocks generic 'ADMIN' without explicit permissions on Convertex & Valvomatic", async () => {
    const adminSession = {
      user: { id: "u-admin", role: "Admin", isActive: true, permissions: [] },
    } as any;

    vi.spyOn(authModule, "auth").mockResolvedValueOnce(adminSession);
    const convRes = await requireConvertexApiPermission("canRead");
    expect(convRes.ok).toBe(false);
    if (!convRes.ok) expect(convRes.status).toBe(403);

    vi.spyOn(authModule, "auth").mockResolvedValueOnce(adminSession);
    const valRes = await requireValvomaticApiPermission("canRead");
    expect(valRes.ok).toBe(false);
    if (!valRes.ok) expect(valRes.status).toBe(403);
  });

  it("enforces strict isolation between CONVERTEX and VALVOMATIC modules", async () => {
    const convertexOnly = {
      user: {
        id: "u-conv",
        role: "Operator",
        isActive: true,
        permissions: [
          { module: Module.CONVERTEX, canRead: true, canCreate: true, canUpdate: true, canDelete: true },
        ],
      },
    } as any;

    vi.spyOn(authModule, "auth").mockResolvedValueOnce(convertexOnly);
    expect((await requireConvertexApiPermission("canWrite")).ok).toBe(true);

    vi.spyOn(authModule, "auth").mockResolvedValueOnce(convertexOnly);
    const valDenied = await requireValvomaticApiPermission("canRead");
    expect(valDenied.ok).toBe(false);
    if (!valDenied.ok) expect(valDenied.status).toBe(403);

    const valvomaticOnly = {
      user: {
        id: "u-val",
        role: "Operator",
        isActive: true,
        permissions: [
          { module: Module.VALVOMATIC, canRead: true, canCreate: true, canUpdate: false, canDelete: false },
        ],
      },
    } as any;

    vi.spyOn(authModule, "auth").mockResolvedValueOnce(valvomaticOnly);
    expect((await requireValvomaticApiPermission("canWrite")).ok).toBe(true);

    vi.spyOn(authModule, "auth").mockResolvedValueOnce(valvomaticOnly);
    const convDenied = await requireConvertexApiPermission("canRead");
    expect(convDenied.ok).toBe(false);
    if (!convDenied.ok) expect(convDenied.status).toBe(403);
  });

  it("prevents DATA_CENTRE roles from accessing floor production APIs", async () => {
    const dataCentreSession = {
      user: {
        id: "u-dc",
        role: "Data Clerk",
        isActive: true,
        permissions: [
          { module: Module.DATA_CENTRE, canRead: true, canCreate: true, canUpdate: true, canDelete: true },
        ],
      },
    } as any;

    for (const guard of [
      requireConvertexApiPermission,
      requireValvomaticApiPermission,
      requireLaminationApiPermission,
      requirePrintingApiPermission,
      requireRecyclingApiPermission,
    ]) {
      vi.spyOn(authModule, "auth").mockResolvedValueOnce(dataCentreSession);
      const res = await guard("canRead");
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.status).toBe(403);
    }
  });

  it("enforces CRUD level granularity (Read-only cannot Create/Update/Delete/Write)", async () => {
    const readOnly = {
      user: {
        id: "u-read",
        role: "Auditor",
        isActive: true,
        permissions: [
          { module: Module.LAMINATION, canRead: true, canCreate: false, canUpdate: false, canDelete: false },
        ],
      },
    } as any;

    vi.spyOn(authModule, "auth").mockResolvedValueOnce(readOnly);
    expect((await requireLaminationApiPermission("canRead")).ok).toBe(true);

    for (const action of ["canCreate", "canUpdate", "canDelete", "canWrite"] as const) {
      vi.spyOn(authModule, "auth").mockResolvedValueOnce(readOnly);
      const denied = await requireLaminationApiPermission(action);
      expect(denied.ok).toBe(false);
      if (!denied.ok) expect(denied.status).toBe(403);
    }
  });

  it("blocks non-SuperAdmin from assigning or modifying SUPERADMIN accounts in UserService", async () => {
    vi.mocked(db.role.findUnique).mockResolvedValue({ name: "SUPERADMIN" } as any);

    await expect(
      UserService.createUser(
        { email: "escalate@flexicom.com", roleId: "role-super" },
        { actorIsSuperAdmin: false }
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      code: "PRIVILEGE_ESCALATION_FORBIDDEN",
    });

    vi.mocked(db.user.findUnique).mockResolvedValue({
      id: "u-super",
      email: "boss@flexicom.com",
      roleId: "role-super",
      role: { name: "Super Admin" },
    } as any);

    await expect(
      UserService.updateUser(
        "u-super",
        { name: "Hacked" },
        { actorIsSuperAdmin: false }
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      code: "PRIVILEGE_ESCALATION_FORBIDDEN",
    });

    await expect(
      UserService.toggleStatus("u-super", false, { actorIsSuperAdmin: false })
    ).rejects.toMatchObject({
      statusCode: 403,
      code: "PRIVILEGE_ESCALATION_FORBIDDEN",
    });

    await expect(
      UserService.deleteUser("u-super", "u-actor", { actorIsSuperAdmin: false })
    ).rejects.toMatchObject({
      statusCode: 403,
      code: "PRIVILEGE_ESCALATION_FORBIDDEN",
    });
  });
});
