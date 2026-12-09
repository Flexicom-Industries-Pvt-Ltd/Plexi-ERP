import { db } from "@/lib/db";
import { randomUUID } from "crypto";
import { Module, Prisma } from "@/generated/prisma";
import { withTransaction } from "@/lib/transaction";
import { logEvent } from "@/lib/logging";
import { BiometricCommandType } from "@/lib/hr/timewatch-types";
import { z } from "zod";

export const COMMAND_TYPES: readonly BiometricCommandType[] = [
  "ADD_USER",
  "DELETE_USER",
  "GET_USER_DETAILS",
  "GET_USER_IMAGE",
  "SYNC_TIME",
  "PULL_LOGS",
  "GET_COMMANDS",
] as const;

export const QueueBiometricCommandSchema = z.discriminatedUnion("commandType", [
  z.object({
    commandType: z.literal("ADD_USER"),
    userId: z.string().trim().min(1, "UserID is required").max(64),
    name: z.string().trim().min(1, "Name is required").max(120),
    deviceIds: z.array(z.string().trim().min(1)).min(1, "At least one DeviceID is required").max(25),
    accesstimeFrom: z.string().trim().max(32).optional(),
    accesstimeTo: z.string().trim().max(32).optional(),
    card: z.string().trim().max(64).optional(),
    faceTemplate: z.string().max(300_000).optional(),
  }),
  z.object({
    commandType: z.literal("DELETE_USER"),
    userId: z.string().trim().min(1, "UserID is required").max(64),
    deviceIds: z.array(z.string().trim().min(1)).min(1, "At least one DeviceID is required").max(25),
  }),
  z
    .object({
      commandType: z.literal("GET_USER_DETAILS"),
      userId: z.string().trim().max(64).optional(),
      deviceId: z.string().trim().max(64).optional(),
    })
    .refine((d) => Boolean(d.userId || d.deviceId), {
      message: "At least one of UserID or DeviceID is required for GetUserDetails",
    }),
  z.object({
    commandType: z.literal("GET_USER_IMAGE"),
    deviceId: z.string().trim().min(1, "DeviceID is required").max(64),
    userId: z.string().trim().min(1, "UserID is required").max(64),
  }),
  z.object({
    commandType: z.literal("SYNC_TIME"),
    deviceList: z.array(z.string().trim().min(1)).min(1, "At least one device serial is required").max(25),
  }),
  z.object({
    commandType: z.literal("PULL_LOGS"),
    deviceList: z.array(z.string().trim().min(1)).min(1, "At least one device serial is required").max(25),
    fromDate: z.string().trim().min(8, "FromDate is required").max(32),
    toDate: z.string().trim().min(8, "ToDate is required").max(32),
  }),
  z.object({
    commandType: z.literal("GET_COMMANDS"),
    executed: z.enum(["True", "False"]),
    transferToDevice: z.string().trim().max(64).optional(),
  }),
]);

export type QueueBiometricCommandInput = z.infer<typeof QueueBiometricCommandSchema>;

export const AckBiometricCommandSchema = z.object({
  id: z.string().trim().min(1),
  status: z.enum(["COMPLETED", "FAILED"]),
  responseMessage: z.string().max(1000).optional(),
  resultPayload: z.unknown().optional(),
});

export const SyncTerminalUserItemSchema = z.object({
  userId: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  deviceSerial: z.string().trim().min(1).max(64),
  cardNumber: z.string().trim().max(64).nullable().optional(),
  accessFrom: z.string().trim().max(32).nullable().optional(),
  accessTo: z.string().trim().max(32).nullable().optional(),
  hasFaceTemplate: z.boolean().optional(),
  photoDataUrl: z.string().max(500_000).nullable().optional(),
});

export interface CommandActorContext {
  userId?: string | null;
  userName?: string | null;
  ip?: string | null;
}

function buildPayloadAndMeta(input: QueueBiometricCommandInput): Array<{
  commandType: BiometricCommandType;
  deviceSerial: string | null;
  targetUserId: string | null;
  payload: Prisma.InputJsonValue;
}> {
  switch (input.commandType) {
    case "ADD_USER":
      return input.deviceIds.map((devId) => ({
        commandType: "ADD_USER",
        deviceSerial: devId,
        targetUserId: input.userId,
        payload: {
          UserID: input.userId,
          Name: input.name,
          DeviceID: devId,
          ...(input.accesstimeFrom ? { AccesstimeFrom: input.accesstimeFrom } : {}),
          ...(input.accesstimeTo ? { AccesstimeTo: input.accesstimeTo } : {}),
          ...(input.card ? { Card: input.card } : {}),
          ...(input.faceTemplate ? { FaceTemplate: input.faceTemplate } : {}),
        },
      }));
    case "DELETE_USER":
      return input.deviceIds.map((devId) => ({
        commandType: "DELETE_USER",
        deviceSerial: devId,
        targetUserId: input.userId,
        payload: {
          UserID: input.userId,
          DeviceID: devId,
        },
      }));
    case "GET_USER_DETAILS":
      return [
        {
          commandType: "GET_USER_DETAILS",
          deviceSerial: input.deviceId || null,
          targetUserId: input.userId || null,
          payload: {
            UserID: input.userId || "",
            DeviceID: input.deviceId || "",
          },
        },
      ];
    case "GET_USER_IMAGE":
      return [
        {
          commandType: "GET_USER_IMAGE",
          deviceSerial: input.deviceId,
          targetUserId: input.userId,
          payload: {
            DeviceID: input.deviceId,
            UserID: input.userId,
          },
        },
      ];
    case "SYNC_TIME":
      return [
        {
          commandType: "SYNC_TIME",
          deviceSerial: input.deviceList.join(","),
          targetUserId: null,
          payload: {
            DeviceList: input.deviceList,
          },
        },
      ];
    case "PULL_LOGS":
      return [
        {
          commandType: "PULL_LOGS",
          deviceSerial: input.deviceList.join(","),
          targetUserId: null,
          payload: {
            DeviceList: input.deviceList,
            FromDate: input.fromDate,
            ToDate: input.toDate,
          },
        },
      ];
    case "GET_COMMANDS":
      return [
        {
          commandType: "GET_COMMANDS",
          deviceSerial: input.transferToDevice || null,
          targetUserId: null,
          payload: {
            Executed: input.executed,
            ...(input.transferToDevice ? { TransferToDevice: input.transferToDevice } : {}),
          },
        },
      ];
  }
}

export class BiometricCommandService {
  /**
   * Queues one or more hardware/iDMS operations for execution by the ANKUR worker
   * and updates optimistic terminal user sync state inside a single ACID transaction.
   */
  static async queueCommands(
    rawInput: QueueBiometricCommandInput,
    actor: CommandActorContext = {}
  ) {
    const parsed = QueueBiometricCommandSchema.parse(rawInput);
    const items = buildPayloadAndMeta(parsed);

    const createdCommands = await withTransaction(
      {
        action: `QUEUE_BIOMETRIC_${parsed.commandType}`,
        module: Module.HR,
        entityId:
          "userId" in parsed && parsed.userId
            ? parsed.userId
            : items[0]?.deviceSerial || parsed.commandType,
        newValues: {
          commandType: parsed.commandType,
          count: items.length,
        },
      },
      async (tx, context) => {
        const created = [];
        const actorId = actor.userId || context.userId || null;
        const actorName = actor.userName?.trim() || "HR Admin";

        for (const item of items) {
          const cmd = await tx.biometricCommand.create({
            data: {
              commandType: item.commandType,
              deviceSerial: item.deviceSerial,
              targetUserId: item.targetUserId,
              payload: item.payload,
              status: "PENDING",
              requestedById: actorId,
              requestedByName: actorName,
              requestedIp: actor.ip || null,
            },
          });
          created.push(cmd);

          if (parsed.commandType === "ADD_USER" && item.deviceSerial) {
            await tx.biometricTerminalUser.upsert({
              where: {
                userId_deviceSerial: {
                  userId: parsed.userId,
                  deviceSerial: item.deviceSerial,
                },
              },
              update: {
                name: parsed.name,
                cardNumber: parsed.card ?? undefined,
                accessFrom: parsed.accesstimeFrom ?? undefined,
                accessTo: parsed.accesstimeTo ?? undefined,
                hasFaceTemplate: Boolean(parsed.faceTemplate) ? true : undefined,
                isDeleted: false,
                syncStatus: "PENDING_ADD",
                lastError: null,
              },
              create: {
                userId: parsed.userId,
                name: parsed.name,
                deviceSerial: item.deviceSerial,
                cardNumber: parsed.card || null,
                accessFrom: parsed.accesstimeFrom || null,
                accessTo: parsed.accesstimeTo || null,
                hasFaceTemplate: Boolean(parsed.faceTemplate),
                isDeleted: false,
                syncStatus: "PENDING_ADD",
              },
            });
          } else if (parsed.commandType === "DELETE_USER" && item.deviceSerial) {
            await tx.biometricTerminalUser.upsert({
              where: {
                userId_deviceSerial: {
                  userId: parsed.userId,
                  deviceSerial: item.deviceSerial,
                },
              },
              update: {
                syncStatus: "PENDING_DELETE",
                lastError: null,
              },
              create: {
                userId: parsed.userId,
                name: parsed.userId,
                deviceSerial: item.deviceSerial,
                isDeleted: false,
                syncStatus: "PENDING_DELETE",
              },
            });
          }
        }

        return created;
      }
    );

    void logEvent({
      userId: actor.userId ?? undefined,
      module: "HR",
      severity: "NOTICE",
      action: `BIOMETRIC_COMMAND_QUEUED:${parsed.commandType}`,
      payload: {
        commandIds: createdCommands.map((c) => c.id),
        commandType: parsed.commandType,
        count: createdCommands.length,
      },
    });

    return createdCommands;
  }

  /**
   * Atomically claims pending (or stale stuck >10m) commands for the ANKUR sync worker.
   * Runs directly via `db.$transaction` (no NextAuth session required for webhook auth).
   */
  static async claimPendingCommands(limit = 20) {
    const staleThreshold = new Date(Date.now() - 10 * 60 * 1000);
    const whereClause: Prisma.BiometricCommandWhereInput = {
      OR: [
        { status: "PENDING" },
        {
          status: "PROCESSING",
          updatedAt: { lt: staleThreshold },
          attempts: { lt: 3 },
        },
      ],
    };

    const previewCount = await db.biometricCommand.count({ where: whereClause });
    if (previewCount === 0) return [];

    return db.$transaction(async (tx) => {
      const candidates = await tx.biometricCommand.findMany({
        where: whereClause,
        orderBy: { createdAt: "asc" },
        take: Math.min(Math.max(1, limit), 50),
      });

      if (candidates.length === 0) return [];

      const ids = candidates.map((c) => c.id);
      await tx.biometricCommand.updateMany({
        where: { id: { in: ids } },
        data: {
          status: "PROCESSING",
          attempts: { increment: 1 },
        },
      });

      return candidates.map((cmd) => ({
        ...cmd,
        status: "PROCESSING",
        attempts: (cmd.attempts ?? 0) + 1,
      }));
    });
  }

  /**
   * Records command execution results from ANKUR and updates local BiometricTerminalUser mirror.
   * Runs directly via `db.$transaction` (no NextAuth session required for webhook auth).
   */
  static async completeCommand(rawAck: z.infer<typeof AckBiometricCommandSchema>) {
    const ack = AckBiometricCommandSchema.parse(rawAck);
    const startedAt = Date.now();
    const correlationId = randomUUID();

    const updated = await db.$transaction(async (tx) => {
        const existing = await tx.biometricCommand.findUnique({
          where: { id: ack.id },
        });
        if (!existing) {
          throw new Error(`Biometric command "${ack.id}" was not found.`);
        }

        const cmd = await tx.biometricCommand.update({
          where: { id: existing.id },
          data: {
            status: ack.status,
            responseMessage: ack.responseMessage?.slice(0, 1000) || null,
            resultPayload:
              ack.resultPayload !== undefined
                ? (ack.resultPayload as Prisma.InputJsonValue)
                : undefined,
            executedAt: new Date(),
          },
        });

        const isOk = ack.status === "COMPLETED";

        if (existing.commandType === "ADD_USER" && existing.targetUserId && existing.deviceSerial) {
          await tx.biometricTerminalUser.updateMany({
            where: {
              userId: existing.targetUserId,
              deviceSerial: existing.deviceSerial,
            },
            data: {
              isDeleted: false,
              syncStatus: isOk ? "SYNCED" : "ERROR",
              lastError: isOk ? null : ack.responseMessage || "AddUser failed",
              lastSyncedAt: new Date(),
            },
          });
        } else if (
          existing.commandType === "DELETE_USER" &&
          existing.targetUserId &&
          existing.deviceSerial
        ) {
          await tx.biometricTerminalUser.updateMany({
            where: {
              userId: existing.targetUserId,
              deviceSerial: existing.deviceSerial,
            },
            data: {
              isDeleted: isOk ? true : false,
              syncStatus: isOk ? "SYNCED" : "ERROR",
              lastError: isOk ? null : ack.responseMessage || "DeleteUser failed",
              lastSyncedAt: new Date(),
            },
          });
        } else if (
          existing.commandType === "GET_USER_DETAILS" &&
          isOk &&
          Array.isArray(ack.resultPayload)
        ) {
          for (const rec of ack.resultPayload.slice(0, 500)) {
            if (!rec || typeof rec !== "object") continue;
            const r = rec as Record<string, unknown>;
            const userId = String(r.UserID || r.userId || "").trim();
            const devSerial = String(
              r.DeviceID || r.deviceSerial || existing.deviceSerial || ""
            ).trim();
            if (!userId || !devSerial) continue;
            const name = String(r.Name || r.name || userId).trim();
            await tx.biometricTerminalUser.upsert({
              where: {
                userId_deviceSerial: { userId, deviceSerial: devSerial },
              },
              update: {
                name,
                cardNumber: r.Card ? String(r.Card).trim() : undefined,
                accessFrom: r.AccesstimeFrom ? String(r.AccesstimeFrom) : undefined,
                accessTo:
                  r.AccessTimeTo || r.AccesstimeTo
                    ? String(r.AccessTimeTo || r.AccesstimeTo)
                    : undefined,
                hasFaceTemplate: Boolean(r.FaceTemplate || r.hasFaceTemplate),
                isDeleted: false,
                syncStatus: "SYNCED",
                lastError: null,
                lastSyncedAt: new Date(),
              },
              create: {
                userId,
                name,
                deviceSerial: devSerial,
                cardNumber: r.Card ? String(r.Card).trim() : null,
                accessFrom: r.AccesstimeFrom ? String(r.AccesstimeFrom) : null,
                accessTo:
                  r.AccessTimeTo || r.AccesstimeTo
                    ? String(r.AccessTimeTo || r.AccesstimeTo)
                    : null,
                hasFaceTemplate: Boolean(r.FaceTemplate || r.hasFaceTemplate),
                isDeleted: false,
                syncStatus: "SYNCED",
              },
            });
          }
        } else if (
          existing.commandType === "GET_USER_IMAGE" &&
          isOk &&
          existing.targetUserId &&
          existing.deviceSerial &&
          ack.resultPayload &&
          typeof ack.resultPayload === "object"
        ) {
          const payloadObj = ack.resultPayload as Record<string, unknown>;
          const photoDataUrl =
            typeof payloadObj.imageDataUrl === "string" &&
            payloadObj.imageDataUrl.startsWith("data:image/")
              ? payloadObj.imageDataUrl.slice(0, 500_000)
              : null;
          if (photoDataUrl) {
            await tx.biometricTerminalUser.upsert({
              where: {
                userId_deviceSerial: {
                  userId: existing.targetUserId,
                  deviceSerial: existing.deviceSerial,
                },
              },
              update: {
                photoDataUrl,
                hasFaceTemplate: true,
                syncStatus: "SYNCED",
                lastSyncedAt: new Date(),
              },
              create: {
                userId: existing.targetUserId,
                name: existing.targetUserId,
                deviceSerial: existing.deviceSerial,
                photoDataUrl,
                hasFaceTemplate: true,
                syncStatus: "SYNCED",
              },
            });
          }
        }

        if (typeof (tx as any).auditLog?.create === "function") {
          await (tx as any).auditLog.create({
            data: {
              correlationId,
              action: `COMPLETE_BIOMETRIC_COMMAND_${ack.status}`,
              module: Module.HR,
              entityId: ack.id,
              newValues: {
                status: ack.status,
                responseMessage: ack.responseMessage || null,
              },
              ipAddress: "ankur-sync-worker",
              userAgent: "ankur-sync-worker",
              durationMs: Date.now() - startedAt,
            },
          });
        }

        return cmd;
      }
    );

    void logEvent({
      module: "HR",
      severity: ack.status === "COMPLETED" ? "INFO" : "WARN",
      action: `BIOMETRIC_COMMAND_${ack.status}:${updated.commandType}`,
      payload: {
        id: updated.id,
        commandType: updated.commandType,
        deviceSerial: updated.deviceSerial,
        targetUserId: updated.targetUserId,
        responseMessage: updated.responseMessage,
      },
    });

    return updated;
  }

  /**
   * Batch-syncs enrolled biometric users pushed from ANKUR SQL Server.
   * Uses a single lookup + bulk createMany + differential updates to avoid N+1 latency.
   */
  static async syncTerminalUsers(
    rawUsers: Array<z.infer<typeof SyncTerminalUserItemSchema>>
  ) {
    const dedupMap = new Map<string, z.infer<typeof SyncTerminalUserItemSchema>>();
    for (const u of rawUsers.slice(0, 500)) {
      const parsed = SyncTerminalUserItemSchema.safeParse(u);
      if (!parsed.success) continue;
      const key = `${parsed.data.userId}\u0000${parsed.data.deviceSerial}`;
      dedupMap.set(key, parsed.data);
    }

    const items = Array.from(dedupMap.values());
    if (items.length === 0) return { synced: 0 };

    const deviceSerials = Array.from(new Set(items.map((i) => i.deviceSerial)));
    const userIds = Array.from(new Set(items.map((i) => i.userId)));

    const existingRows = await db.biometricTerminalUser.findMany({
      where: {
        deviceSerial: { in: deviceSerials },
        userId: { in: userIds },
      },
      select: {
        id: true,
        userId: true,
        deviceSerial: true,
        name: true,
        cardNumber: true,
        accessFrom: true,
        accessTo: true,
        hasFaceTemplate: true,
        photoDataUrl: true,
        isDeleted: true,
        syncStatus: true,
      },
    });

    const existingMap = new Map(
      existingRows.map((row) => [`${row.userId}\u0000${row.deviceSerial}`, row])
    );

    const toCreate: Prisma.BiometricTerminalUserCreateManyInput[] = [];
    const toUpdate: Array<{
      id: string;
      data: Prisma.BiometricTerminalUserUpdateInput;
    }> = [];
    const now = new Date();

    for (const item of items) {
      const existing = existingMap.get(`${item.userId}\u0000${item.deviceSerial}`);
      if (!existing) {
        toCreate.push({
          userId: item.userId,
          name: item.name,
          deviceSerial: item.deviceSerial,
          cardNumber: item.cardNumber || null,
          accessFrom: item.accessFrom || null,
          accessTo: item.accessTo || null,
          hasFaceTemplate: Boolean(item.hasFaceTemplate),
          photoDataUrl: item.photoDataUrl || null,
          syncStatus: "SYNCED",
          isDeleted: false,
        });
        continue;
      }

      const nextCard = item.cardNumber !== undefined ? item.cardNumber : existing.cardNumber;
      const nextFrom = item.accessFrom !== undefined ? item.accessFrom : existing.accessFrom;
      const nextTo = item.accessTo !== undefined ? item.accessTo : existing.accessTo;
      const nextFace =
        item.hasFaceTemplate !== undefined ? item.hasFaceTemplate : existing.hasFaceTemplate;
      const nextPhoto = item.photoDataUrl ? item.photoDataUrl : existing.photoDataUrl;

      const changed =
        existing.name !== item.name ||
        existing.cardNumber !== nextCard ||
        existing.accessFrom !== nextFrom ||
        existing.accessTo !== nextTo ||
        existing.hasFaceTemplate !== nextFace ||
        existing.photoDataUrl !== nextPhoto ||
        existing.isDeleted !== false ||
        existing.syncStatus !== "SYNCED";

      if (changed) {
        toUpdate.push({
          id: existing.id,
          data: {
            name: item.name,
            cardNumber: item.cardNumber ?? undefined,
            accessFrom: item.accessFrom ?? undefined,
            accessTo: item.accessTo ?? undefined,
            hasFaceTemplate: item.hasFaceTemplate ?? undefined,
            ...(item.photoDataUrl ? { photoDataUrl: item.photoDataUrl } : {}),
            syncStatus: "SYNCED",
            isDeleted: false,
            lastError: null,
            lastSyncedAt: now,
          },
        });
      }
    }

    if (toCreate.length > 0) {
      await db.biometricTerminalUser.createMany({
        data: toCreate,
        skipDuplicates: true,
      });
    }

    for (let i = 0; i < toUpdate.length; i += 25) {
      const chunk = toUpdate.slice(i, i + 25);
      await Promise.all(
        chunk.map((u) =>
          db.biometricTerminalUser.update({
            where: { id: u.id },
            data: u.data,
          })
        )
      );
    }

    return { synced: items.length };
  }

  static async listTerminalUsers(filters: {
    q?: string;
    deviceSerial?: string;
    includeDeleted?: boolean;
    limit?: number;
  }) {
    const where: Prisma.BiometricTerminalUserWhereInput = {};
    if (!filters.includeDeleted) {
      where.isDeleted = false;
    }
    if (filters.deviceSerial && filters.deviceSerial !== "ALL") {
      where.deviceSerial = filters.deviceSerial.trim();
    }
    if (filters.q?.trim()) {
      const q = filters.q.trim();
      where.OR = [
        { userId: { contains: q, mode: "insensitive" } },
        { name: { contains: q, mode: "insensitive" } },
        { cardNumber: { contains: q, mode: "insensitive" } },
      ];
    }

    const [users, total] = await Promise.all([
      db.biometricTerminalUser.findMany({
        where,
        orderBy: [{ updatedAt: "desc" }],
        take: Math.min(Math.max(1, filters.limit || 200), 500),
      }),
      db.biometricTerminalUser.count({ where }),
    ]);

    return { users, total };
  }

  static async listCommands(filters: {
    status?: string;
    commandType?: string;
    limit?: number;
  }) {
    const where: Prisma.BiometricCommandWhereInput = {};
    if (filters.status && filters.status !== "ALL") {
      where.status = filters.status.trim().toUpperCase();
    }
    if (filters.commandType && filters.commandType !== "ALL") {
      where.commandType = filters.commandType.trim().toUpperCase();
    }

    const commands = await db.biometricCommand.findMany({
      where,
      orderBy: [{ createdAt: "desc" }],
      take: Math.min(Math.max(1, filters.limit || 50), 200),
    });

    return { commands };
  }
}
