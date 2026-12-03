import { beforeEach, describe, expect, it, vi } from "vitest";

const { findFirstMock } = vi.hoisted(() => ({
  findFirstMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    user: {
      findFirst: findFirstMock,
    },
  },
}));

import {
  AUTH_USER_CACHE_TTL_MS,
  getCachedAuthUser,
  invalidateAuthUserCache,
} from "../auth-user-cache";

describe("auth-user-cache", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateAuthUserCache();
  });

  it("caches user RBAC lookups within TTL and shares single-flight concurrent calls", async () => {
    findFirstMock.mockResolvedValue({
      id: "u1",
      name: "Admin",
      email: "admin@flexicom.test",
      image: null,
      isActive: true,
      roleId: "r1",
      role: {
        id: "r1",
        name: "SUPERADMIN",
        canUploadPhoto: true,
        canCapturePhoto: true,
        canUnlockTimeSlots: true,
        permissions: [{ module: "ALL", canRead: true, canCreate: true, canUpdate: true, canDelete: true }],
      },
    });

    const [a, b, c] = await Promise.all([
      getCachedAuthUser({ id: "u1" }),
      getCachedAuthUser({ id: "u1" }),
      getCachedAuthUser({ id: "u1" }),
    ]);

    expect(findFirstMock).toHaveBeenCalledTimes(1);
    expect(a?.role?.name).toBe("SUPERADMIN");
    expect(b?.id).toBe("u1");
    expect(c?.email).toBe("admin@flexicom.test");

    // Email lookup also hits warm cache populated by id lookup
    const byEmail = await getCachedAuthUser({ email: "ADMIN@FLEXICOM.TEST" });
    expect(byEmail?.id).toBe("u1");
    expect(findFirstMock).toHaveBeenCalledTimes(1);
  });

  it("evicts user immediately on invalidateAuthUserCache and expires after TTL", async () => {
    const baseNow = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(baseNow);

    findFirstMock.mockResolvedValue({
      id: "u2",
      name: "Operator",
      email: "op@flexicom.test",
      image: null,
      isActive: true,
      roleId: "r2",
      role: {
        id: "r2",
        name: "LOOM_OP",
        canUploadPhoto: false,
        canCapturePhoto: true,
        canUnlockTimeSlots: false,
        permissions: [],
      },
    });

    await getCachedAuthUser({ id: "u2" });
    expect(findFirstMock).toHaveBeenCalledTimes(1);

    invalidateAuthUserCache("u2");
    await getCachedAuthUser({ id: "u2" });
    expect(findFirstMock).toHaveBeenCalledTimes(2);

    nowSpy.mockReturnValue(baseNow + AUTH_USER_CACHE_TTL_MS + 5);
    await getCachedAuthUser({ id: "u2" });
    expect(findFirstMock).toHaveBeenCalledTimes(3);

    nowSpy.mockRestore();
  });

  it("fails closed and does not cache transient DB errors", async () => {
    findFirstMock.mockRejectedValueOnce(new Error("Neon timeout"));
    const failed = await getCachedAuthUser({ id: "u3" });
    expect(failed).toBeNull();

    findFirstMock.mockResolvedValueOnce({
      id: "u3",
      name: "Recovered",
      email: null,
      image: null,
      isActive: true,
      roleId: "r3",
      role: null,
    });
    const recovered = await getCachedAuthUser({ id: "u3" });
    expect(recovered?.name).toBe("Recovered");
    expect(findFirstMock).toHaveBeenCalledTimes(2);
  });
});
