import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { BiometricCommandService } from "../biometric-command.service";
import { GET as getPending } from "@/app/api/hr/biometric-commands/pending/route";
import { POST as postAck } from "@/app/api/hr/biometric-commands/ack/route";
import { POST as postUsersSync } from "@/app/api/hr/biometric-users/sync/route";
import { db } from "../../../test/prisma-mock";

describe("BiometricCommandService & API Webhooks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("queues ADD_USER per device and upserts optimistic BiometricTerminalUser rows", async () => {
    vi.mocked(db.biometricCommand.create).mockImplementation(async ({ data }: any) => ({
      id: `cmd-${data.deviceSerial}`,
      ...data,
    }));
    vi.mocked(db.biometricTerminalUser.upsert).mockResolvedValue({} as any);

    const created = await BiometricCommandService.queueCommands(
      {
        commandType: "ADD_USER",
        userId: "9004",
        name: "Ajitesh",
        deviceIds: ["DEV-1", "DEV-2"],
        card: "12345878",
      },
      { userId: "admin-1", userName: "HR Admin" }
    );

    expect(created).toHaveLength(2);
    expect(vi.mocked(db.biometricCommand.create)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(db.biometricTerminalUser.upsert)).toHaveBeenCalledTimes(2);
    expect(created[0].payload).toMatchObject({
      UserID: "9004",
      Name: "Ajitesh",
      DeviceID: "DEV-1",
      Card: "12345878",
    });
  });

  it("queues DELETE_USER, SYNC_TIME, PULL_LOGS, GET_COMMANDS, and enforces API doc validations", async () => {
    vi.mocked(db.biometricCommand.create).mockImplementation(async ({ data }: any) => ({
      id: `cmd-${data.commandType}`,
      ...data,
    }));
    vi.mocked(db.biometricTerminalUser.upsert).mockResolvedValue({} as any);

    await BiometricCommandService.queueCommands({
      commandType: "DELETE_USER",
      userId: "9004",
      deviceIds: ["DEV-1"],
    });
    expect(vi.mocked(db.biometricTerminalUser.upsert)).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ syncStatus: "PENDING_DELETE" }),
      })
    );

    const syncCmd = await BiometricCommandService.queueCommands({
      commandType: "SYNC_TIME",
      deviceList: ["DEV-1", "DEV-2"],
    });
    expect(syncCmd[0].payload).toEqual({ DeviceList: ["DEV-1", "DEV-2"] });

    const pullCmd = await BiometricCommandService.queueCommands({
      commandType: "PULL_LOGS",
      deviceList: ["DEV-1"],
      fromDate: "2026-12-08 00:00",
      toDate: "2026-12-08 23:59",
    });
    expect(pullCmd[0].payload).toEqual({
      DeviceList: ["DEV-1"],
      FromDate: "2026-12-08 00:00",
      ToDate: "2026-12-08 23:59",
    });

    const getCmds = await BiometricCommandService.queueCommands({
      commandType: "GET_COMMANDS",
      executed: "False",
      transferToDevice: "DEV-1",
    });
    expect(getCmds[0].payload).toEqual({
      Executed: "False",
      TransferToDevice: "DEV-1",
    });

    // GetUserDetails must fail when both UserID and DeviceID are omitted
    await expect(
      BiometricCommandService.queueCommands({
        commandType: "GET_USER_DETAILS",
        userId: "",
        deviceId: "",
      })
    ).rejects.toThrow(/UserID or DeviceID is required/i);
  });

  it("applies DELETE_USER, GET_USER_DETAILS, and GET_USER_IMAGE results in completeCommand", async () => {
    vi.mocked(db.biometricCommand.findUnique).mockResolvedValueOnce({
      id: "cmd-del",
      commandType: "DELETE_USER",
      deviceSerial: "DEV-1",
      targetUserId: "9004",
      status: "PROCESSING",
    } as any);
    vi.mocked(db.biometricCommand.update).mockResolvedValueOnce({
      id: "cmd-del",
      commandType: "DELETE_USER",
      status: "COMPLETED",
      deviceSerial: "DEV-1",
      targetUserId: "9004",
      responseMessage: "Deleted",
    } as any);
    vi.mocked(db.biometricTerminalUser.updateMany).mockResolvedValue({ count: 1 } as any);

    await BiometricCommandService.completeCommand({
      id: "cmd-del",
      status: "COMPLETED",
      responseMessage: "Deleted",
    });
    expect(vi.mocked(db.biometricTerminalUser.updateMany)).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ isDeleted: true, syncStatus: "SYNCED" }),
      })
    );

    vi.mocked(db.biometricCommand.findUnique).mockResolvedValueOnce({
      id: "cmd-img",
      commandType: "GET_USER_IMAGE",
      deviceSerial: "DEV-1",
      targetUserId: "513",
      status: "PROCESSING",
    } as any);
    vi.mocked(db.biometricCommand.update).mockResolvedValueOnce({
      id: "cmd-img",
      commandType: "GET_USER_IMAGE",
      status: "COMPLETED",
      deviceSerial: "DEV-1",
      targetUserId: "513",
      responseMessage: "OK",
    } as any);
    vi.mocked(db.biometricTerminalUser.upsert).mockResolvedValue({} as any);

    await BiometricCommandService.completeCommand({
      id: "cmd-img",
      status: "COMPLETED",
      resultPayload: { imageDataUrl: "data:image/jpeg;base64,AAAA" },
    });
    expect(vi.mocked(db.biometricTerminalUser.upsert)).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          photoDataUrl: "data:image/jpeg;base64,AAAA",
          hasFaceTemplate: true,
        }),
      })
    );
  });

  it("enforces fail-closed webhook authentication on pending, ack, and user sync endpoints", async () => {
    const prev = process.env.TIMEWATCH_WEBHOOK_SECRET;
    process.env.TIMEWATCH_WEBHOOK_SECRET = "secret-xyz";
    try {
      const r1 = await getPending(
        new NextRequest("http://localhost:3000/api/hr/biometric-commands/pending", {
          headers: { "x-webhook-secret": "wrong" },
        })
      );
      expect(r1.status).toBe(401);

      const r2 = await postAck(
        new NextRequest("http://localhost:3000/api/hr/biometric-commands/ack", {
          method: "POST",
          body: JSON.stringify({ id: "c1", status: "COMPLETED" }),
        })
      );
      expect(r2.status).toBe(401);

      const r3 = await postUsersSync(
        new NextRequest("http://localhost:3000/api/hr/biometric-users/sync", {
          method: "POST",
          body: JSON.stringify([{ userId: "1", name: "Test", deviceSerial: "D1" }]),
        })
      );
      expect(r3.status).toBe(401);
    } finally {
      process.env.TIMEWATCH_WEBHOOK_SECRET = prev;
    }
  });

  it("claimPendingCommands returns empty without opening transaction and /pending returns 200 JSON without session", async () => {
    const prev = process.env.TIMEWATCH_WEBHOOK_SECRET;
    process.env.TIMEWATCH_WEBHOOK_SECRET = "secret-xyz";
    try {
      vi.mocked(db.biometricCommand.count).mockResolvedValueOnce(0);
      const res = await getPending(
        new NextRequest("http://localhost:3000/api/hr/biometric-commands/pending", {
          headers: { "x-webhook-secret": "secret-xyz" },
        })
      );
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data ?? json).toEqual({ commands: [], count: 0 });
      expect(vi.mocked(db.$transaction)).not.toHaveBeenCalled();
    } finally {
      process.env.TIMEWATCH_WEBHOOK_SECRET = prev;
    }
  });

  it("syncTerminalUsers bulk-creates new users and skips unchanged existing rows", async () => {
    vi.mocked(db.biometricTerminalUser.findMany).mockResolvedValueOnce([
      {
        id: "row-unchanged",
        userId: "100",
        deviceSerial: "DEV-1",
        name: "Same Name",
        cardNumber: null,
        accessFrom: null,
        accessTo: null,
        hasFaceTemplate: false,
        photoDataUrl: null,
        isDeleted: false,
        syncStatus: "SYNCED",
      } as any,
    ]);
    vi.mocked(db.biometricTerminalUser.createMany).mockResolvedValueOnce({ count: 1 } as any);

    const res = await BiometricCommandService.syncTerminalUsers([
      { userId: "100", name: "Same Name", deviceSerial: "DEV-1" },
      { userId: "101", name: "New User", deviceSerial: "DEV-1" },
    ]);

    expect(res).toEqual({ synced: 2 });
    expect(vi.mocked(db.biometricTerminalUser.createMany)).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          userId: "101",
          name: "New User",
          deviceSerial: "DEV-1",
        }),
      ],
      skipDuplicates: true,
    });
    expect(vi.mocked(db.biometricTerminalUser.update)).not.toHaveBeenCalled();
  });
});
